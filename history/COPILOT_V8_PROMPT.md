# PatternScout v8 — 1m Entry Precision + Data Pipeline Fix

## What the v7 results actually showed

Before building v8, understand why v7 failed where it did:

### 1. Prop 1m data was nearly useless (main failure)
- TwelveData free tier returned ~2,133 bars per forex asset = **35 trading hours**
- EURUSD got 5 trades with PF 5.497 — this is pure luck, not signal
- Alpaca IEX returned 0 bars for ES/NQ (endpoint requires different auth)
- 10 of 13 assets showed "no M1 data"
- **Minimum needed: 21,600 bars (60 trading days × 6.5 RTH hours × 60 min/hr)**

### 2. Crypto 1m was worse than M5 (4 of 5 assets regressed)
- WIF: M5 PF 1.54 → 1m PF 1.088 (-29%)
- SOL: M5 PF 1.195 → 1m PF 1.137
- ETH: M5 PF 1.261 → 1m PF 1.138
- JUP: M5 PF 1.538 → 1m PF 1.441
- Root cause: scaling M5 displacement thresholds up 1.5× for crypto 1m
  assumes the same OB structure exists on 1m. It doesn't.
  On 1m, a displacement that creates a clean FVG is typically the **5th candle**
  of a sequence — it needs multi-bar context that the M5 candle already provides.

### 3. The real ICT approach for 1m was never implemented
ICT methodology uses a **multi-timeframe entry model**, NOT 1m-independent scanning:
- M5/M15: identify the Order Block and FVG zone
- 1m: wait for price to **return to that zone** and show a 1m reversal signal
- This is called the "entry model" — it's a refinement of the M5 signal, not a separate scan

The v7 engine was treating 1m as a standalone scanner. That is wrong.

---

## CRITICAL INSTRUCTION

Do NOT modify `engine_v4.js`, `engine_v5.js`, `engine_v6.js`, or `engine_v7.js`.

Create `engine_v8.js` implementing the correct 2-TF architecture:
- **M5/M15**: identifies the zone (OB, FVG, premium/discount) — uses v6 logic
- **1m**: detects the entry trigger WITHIN that zone — new logic

Create `fetch_data_v2.py` with reliable free data sources for prop 1m.

The backtest report becomes a 5-way: v4 / v5 / v6 / v7 / v8.

---

## Part 1 — `engine_v8.js`: 2-Timeframe Architecture

### Core concept: Zone → Entry

```
Step 1 (M5 scan): Find an active OB or FVG zone using v6 logic
                   → Record zone price range (high, low, mid)
                   → Record direction (BUY or SELL)
                   → Grade must be A or A+

Step 2 (1m scan): Within the M5 zone, watch for a 1m trigger
                   → Price must be INSIDE the zone (within 0.5× ATR1m of zone mid)
                   → A 1m reversal pattern must confirm direction
                   → Entry = confirmed 1m trigger price
                   → SL = M5 OB/FVG low (for BUY) + small 1m ATR buffer
                   → TP1/TP2/TP3 = same M5-derived levels

This tightens entry vs M5 close entry by 30-50% of the zone range,
improving RR while keeping the structural edge of the M5 zone.
```

### Zone state object

```javascript
// Represents an active M5/M15 zone waiting for 1m entry
const ActiveZone = {
  dir:         'BUY',    // or 'SELL'
  zoneHigh:    0,        // M5 OB/FVG top
  zoneLow:     0,        // M5 OB/FVG bottom
  zoneMid:     0,        // midpoint — target for 1m entry
  m5Entry:     0,        // what M5 would have entered at
  m5SL:        0,        // M5 stop loss
  m5TP1:       0,        // M5 TP1 (1R)
  m5TP3:       0,        // M5 TP3 (2R)
  grade:       'A',
  pattern:     '',
  createdBar:  0,        // M5 bar index when zone was identified
  expiresAfter: 12,      // invalidate zone if no 1m entry after 12 M5 bars (1 hour)
  active:      true,
};
```

### M5 zone detection (uses v6 logic, slightly adapted)

```javascript
function detectM5Zones(m5Candles, assetClass, minGrade, swings, zones, asset) {
  // This is essentially scanV6() but returns zone objects instead of entry signals
  // Runs every M5 bar, updates the active zone list
  // Returns array of ActiveZone objects
  
  const activeZones = [];
  // ... use v6 OB/FVG/ChoCH detection logic ...
  // For each valid A/A+ signal found by v6 logic:
  //   create an ActiveZone with the OB/FVG boundaries
  //   add to activeZones list
  // Return activeZones
}
```

### 1m entry trigger detection

```javascript
// Patterns that confirm entry on 1m WITHIN a zone
function detect1mEntryTrigger(c1m, c1m_prev, atr1m, dir) {
  // These are SIMPLER patterns — on 1m we want confirmation, not structure
  const body    = Math.abs(c1m.close - c1m.open);
  const isBull  = c1m.close > c1m.open;
  const isBear  = c1m.close < c1m.open;

  if (dir === 'BUY') {
    // Bullish engulf on 1m (previous 1m bar bearish, current bullish, body engulfs)
    if (c1m_prev.close < c1m_prev.open && isBull &&
        c1m.close > c1m_prev.open && body > atr1m * 0.4)
      return { name: '1m Bull Engulf', confidence: 85 };

    // Hammer on 1m
    const lwick = Math.min(c1m.open, c1m.close) - c1m.low;
    if (lwick >= body * 1.8 && (c1m.high - Math.max(c1m.open, c1m.close)) < body * 0.4)
      return { name: '1m Hammer', confidence: 75 };

    // Strong bull close (Marubozu-style): body > 75% of range
    const range = c1m.high - c1m.low;
    if (isBull && range > 0 && body / range > 0.75 && body > atr1m * 0.5)
      return { name: '1m Bull Push', confidence: 70 };
  }

  if (dir === 'SELL') {
    // Bear engulf on 1m
    if (c1m_prev.close > c1m_prev.open && isBear &&
        c1m.close < c1m_prev.open && body > atr1m * 0.4)
      return { name: '1m Bear Engulf', confidence: 85 };

    // Shooting star
    const uwick = c1m.high - Math.max(c1m.open, c1m.close);
    if (uwick >= body * 1.8 && (Math.min(c1m.open, c1m.close) - c1m.low) < body * 0.4)
      return { name: '1m Shooting Star', confidence: 75 };

    // Strong bear close
    const range2 = c1m.high - c1m.low;
    if (isBear && range2 > 0 && body / range2 > 0.75 && body > atr1m * 0.5)
      return { name: '1m Bear Push', confidence: 70 };
  }

  return null; // no trigger
}
```

### Main `scanV8()` function

```javascript
function scanV8(m5Candles, m1Candles, assetClass, minGrade, swings, zones, asset, h1Candles = []) {
  const signals = [];

  // ── Step 1: Detect M5 zones (run v6 logic on M5) ─────────────────────────
  const m5Zones = detectM5Zones(m5Candles, assetClass, minGrade, swings, zones, asset);
  if (!m5Zones.length || !m1Candles.length) return signals;

  // ── Step 2: For each active zone, check if 1m price has entered the zone ─
  for (const zone of m5Zones) {
    if (!zone.active) continue;

    // Get the most recent 1m bars that fall AFTER the zone was created
    // (zone.createdBar maps to an M5 timestamp; find corresponding 1m bars)
    const zoneCreatedTime = m5Candles[zone.createdBar].time;
    const relevantM1 = m1Candles.filter(c => c.time >= zoneCreatedTime);

    if (relevantM1.length < 3) continue;

    for (let i = 1; i < relevantM1.length; i++) {
      const c  = relevantM1[i];
      const cp = relevantM1[i - 1];

      // Is 1m price inside the zone?
      const inZone = zone.dir === 'BUY'
        ? (c.low <= zone.zoneHigh && c.low >= zone.zoneLow - (zone.zoneHigh - zone.zoneLow) * 0.3)
        : (c.high >= zone.zoneLow && c.high <= zone.zoneHigh + (zone.zoneHigh - zone.zoneLow) * 0.3);

      if (!inZone) continue;

      // ATR on 1m
      const atr1m = m1Candles.slice(Math.max(0, m1Candles.indexOf(c) - 14), m1Candles.indexOf(c) + 1)
                    .reduce((s, x) => s + (x.high - x.low), 0) / 14 || (zone.zoneHigh - zone.zoneLow);

      // Check for 1m trigger pattern
      const trigger = detect1mEntryTrigger(c, cp, atr1m, zone.dir);
      if (!trigger) continue;

      // Entry: 1m close (tighter than M5 close)
      const entry = c.close;

      // SL: M5-derived (don't use 1m SL — it's too tight and gets stopped)
      const sl = zone.m5SL;
      const risk = Math.abs(entry - sl);
      if (risk <= 0 || risk / entry > 0.15) continue;

      // TPs: same M5 targets (RR improves because entry is better)
      signals.push({
        dir: zone.dir,
        entry, sl, risk,
        tp1: zone.dir === 'BUY' ? entry + risk     : entry - risk,
        tp2: zone.dir === 'BUY' ? entry + risk*1.5 : entry - risk*1.5,
        tp3: zone.dir === 'BUY' ? entry + risk*2   : entry - risk*2,
        grade: zone.grade,
        score: trigger.confidence,
        patterns: [zone.pattern, trigger.name],
        bar: i,
        is1mEntry: true,
        zonePattern: zone.pattern,
        triggerPattern: trigger.name,
        m5ZoneMid: zone.zoneMid,
        version: 'v8'
      });

      zone.active = false; // consume zone — one entry per zone
      break;
    }
  }

  return signals;
}

module.exports = { scanV8 };
```

---

## Part 2 — `fetch_data_v2.py`: reliable free 1m prop data

The v7 failure was primarily a data problem. These sources provide sufficient 1m bars:

### Source 1: yfinance 1m — use chunking to get 60 days

Yahoo Finance limits 1m to 7-day windows, but you can loop and stitch:

```python
def fetch_yahoo_1m_chunked(ticker, symbol_out, total_days=60):
    """
    Yahoo Finance 1m: max 7-day window per call.
    Loop backwards in 6-day chunks to get up to 60 days total.
    """
    import yfinance as yf
    import pandas as pd
    from datetime import datetime, timedelta, timezone

    print(f"  Fetching {symbol_out} 1m from Yahoo (chunked, {total_days}d)...")
    all_dfs = []
    end   = datetime.now(timezone.utc)

    for chunk in range(0, total_days, 6):
        chunk_end   = end - timedelta(days=chunk)
        chunk_start = chunk_end - timedelta(days=6)
        try:
            df = yf.download(
                ticker,
                start=chunk_start.strftime("%Y-%m-%d"),
                end=chunk_end.strftime("%Y-%m-%d"),
                interval="1m",
                auto_adjust=True,
                progress=False,
                threads=False
            )
            if not df.empty:
                all_dfs.append(df)
        except Exception as e:
            print(f"    chunk error: {e}")
        import time; time.sleep(0.8)  # be polite

    if not all_dfs:
        print(f"  ⚠ No data for {symbol_out}"); return

    combined = pd.concat(all_dfs).drop_duplicates().sort_index()
    combined = combined.reset_index()

    # Normalise columns
    if isinstance(combined.columns, pd.MultiIndex):
        combined.columns = [c[0].lower() for c in combined.columns]
    else:
        combined.columns = [c.lower() for c in combined.columns]

    dt_col = next(c for c in combined.columns if 'date' in c or 'datetime' in c)
    combined['time'] = pd.to_datetime(combined[dt_col], utc=True).astype('int64') // 10**9

    out = combined[['time','open','high','low','close','volume']].dropna()
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    out.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} 1m: {len(out):,} bars → {path}")
```

This gets ~21,000+ bars for forex (60 days × ~7 hours/day × 60 min = ~25,200 bars).
For indices, 60 days × 6.5 RTH hours × 60 min = ~23,400 bars.

### Source 2: Polygon.io free tier (2 years 1m, no credit card)

```python
POLYGON_KEY = os.environ.get("POLYGON_KEY", "")  # free at polygon.io

def fetch_polygon_1m(ticker, symbol_out, days=180):
    """
    Polygon.io free tier: unlimited 1m data, 2yr history.
    Free API key at polygon.io — no credit card needed.
    """
    if not POLYGON_KEY:
        print(f"  ⚠ POLYGON_KEY not set. Get free key at polygon.io")
        print(f"    export POLYGON_KEY=your_key && python fetch_data_v2.py")
        return

    import requests
    from datetime import datetime, timedelta, timezone

    end_dt   = datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=days)

    url = f"https://api.polygon.io/v2/aggs/ticker/{ticker}/range/1/minute/{start_dt.strftime('%Y-%m-%d')}/{end_dt.strftime('%Y-%m-%d')}"
    params = {
        "adjusted": "true",
        "sort": "asc",
        "limit": 50000,
        "apiKey": POLYGON_KEY
    }

    all_bars = []
    while url:
        try:
            r = requests.get(url, params=params, timeout=20)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            print(f"  ✗ Polygon error: {e}"); break

        results = data.get("results", [])
        for b in results:
            all_bars.append({
                "time":   b["t"] // 1000,
                "open":   b["o"],
                "high":   b["h"],
                "low":    b["l"],
                "close":  b["c"],
                "volume": b["v"]
            })

        next_url = data.get("next_url")
        if next_url:
            url    = next_url
            params = {"apiKey": POLYGON_KEY}  # key only for paginated
        else:
            break
        time.sleep(0.12)

    if all_bars:
        import pandas as pd
        df = pd.DataFrame(all_bars)
        path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
        df.to_csv(path, index=False)
        print(f"  ✓ {symbol_out} 1m (Polygon): {len(df):,} bars → {path}")
    else:
        print(f"  ⚠ No Polygon data for {symbol_out}")
```

**Best Polygon tickers for prop assets:**
- ES/S&P: `SPY` (ETF, free tier)
- NQ/Nasdaq: `QQQ`
- Gold: `GLD` or `IAU`
- Silver: `SLV`
- Forex: Not available on free Polygon — use Yahoo chunked

### Source 3: OANDA API (forex 1m, free account, no deposit needed)

```python
OANDA_TOKEN = os.environ.get("OANDA_TOKEN", "")  # free at oanda.com

def fetch_oanda_1m(instrument, symbol_out, count=5000):
    """
    OANDA v20 REST API — free practice account gives real historical forex 1m.
    Create free account at oanda.com, get API token from settings.
    Instrument format: 'EUR_USD', 'GBP_JPY', 'XAU_USD'
    """
    if not OANDA_TOKEN:
        print(f"  ⚠ OANDA_TOKEN not set.")
        print(f"    Create free OANDA account → My Account → Manage API Access")
        print(f"    export OANDA_TOKEN=your_token && python fetch_data_v2.py")
        return

    import requests
    url = f"https://api-fxtrade.oanda.com/v3/instruments/{instrument}/candles"
    headers = {"Authorization": f"Bearer {OANDA_TOKEN}"}
    params = {
        "granularity": "M1",
        "count": count,
        "price": "M"  # midpoint candles
    }

    try:
        r = requests.get(url, headers=headers, params=params, timeout=20)
        r.raise_for_status()
        candles = r.json().get("candles", [])
    except Exception as e:
        print(f"  ✗ OANDA error for {instrument}: {e}"); return

    bars = []
    for c in candles:
        if not c.get("complete"): continue
        t  = int(pd.to_datetime(c["time"]).timestamp())
        mid = c["mid"]
        bars.append({
            "time": t, "open": float(mid["o"]), "high": float(mid["h"]),
            "low": float(mid["l"]), "close": float(mid["c"]), "volume": c.get("volume", 0)
        })

    if bars:
        import pandas as pd
        df = pd.DataFrame(bars)
        path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
        df.to_csv(path, index=False)
        print(f"  ✓ {symbol_out} 1m (OANDA): {len(df):,} bars → {path}")
```

OANDA supports: EUR_USD, GBP_JPY, GBP_USD, USD_JPY, XAU_USD, XAG_USD, AUD_USD, USD_CAD, USD_CHF.
This covers ALL forex and metals in one free source with proper spread included.

### Updated ASSETS list for `fetch_data_v2.py`

```python
# Priority order: OANDA for forex/metals, Polygon for indices, Binance for crypto
# Yahoo chunked as fallback where OANDA/Polygon keys not set

ASSETS_V2 = [
    # Crypto (Binance, no key, 90d × 1m)
    ("SOLUSDT",  "SOLUSDT",  "binance_1m"),
    ("ETHUSDT",  "ETHUSDT",  "binance_1m"),
    ("BTCUSDT",  "BTCUSD",   "binance_1m"),
    ("WIFUSDT",  "WIFUSDT",  "binance_1m"),
    ("JUPUSDT",  "JUPUSDT",  "binance_1m"),

    # Indices (Polygon free key OR Yahoo chunked fallback)
    ("SPY",  "ES",  "polygon_or_yahoo_1m"),
    ("QQQ",  "NQ",  "polygon_or_yahoo_1m"),

    # Forex + Metals (OANDA free practice OR Yahoo chunked fallback)
    ("EUR_USD", "EURUSD", "oanda_or_yahoo_1m"),
    ("GBP_JPY", "GBPJPY", "oanda_or_yahoo_1m"),
    ("GBP_USD", "GBPUSD", "oanda_or_yahoo_1m"),
    ("USD_JPY", "USDJPY", "oanda_or_yahoo_1m"),
    ("XAU_USD", "XAUUSD", "oanda_or_yahoo_1m"),
    ("XAG_USD", "XAGUSD", "oanda_or_yahoo_1m"),
]
```

In the fetch loop, try OANDA/Polygon first; if no API key, fall back to Yahoo chunked:
```python
for entry in ASSETS_V2:
    sym, name, src = entry
    if src == "oanda_or_yahoo_1m":
        if OANDA_TOKEN:
            fetch_oanda_1m(sym, name, count=5000)
        else:
            fetch_yahoo_1m_chunked(sym.replace("_","") + "=X", name, total_days=60)
    elif src == "polygon_or_yahoo_1m":
        if POLYGON_KEY:
            fetch_polygon_1m(sym, name, days=180)
        else:
            fetch_yahoo_1m_chunked(sym, name, total_days=60)
    elif src == "binance_1m":
        fetch_crypto(sym, name, interval="1m", days=90)
```

---

## Part 3 — `backtest_real.js` changes for v8

### 3a. Import v8

```javascript
const { scanV8 } = require('./engine_v8');
```

### 3b. Run v8 using BOTH M5 and M1 candles

```javascript
// v8 requires both timeframes simultaneously
const sw8 = new SwingTrackerV6(), zo8 = new ZoneTrackerV6();
const trades8 = []; let last8 = -20;
const m1 = data.m1;

if (m1.length >= 2000 && m5.length >= 200) {
  for (let i = 100; i < m5.length - 2; i++) {
    if (i - last8 < 6) continue; // cooldown in M5 bars
    const wM5 = m5.slice(0, i + 1);
    // Get M1 candles up to the same timestamp
    const lastM5Time = m5[i].time;
    const wM1 = m1.filter(c => c.time <= lastM5Time);
    const sigs = scanV8(wM5, wM1, assetType, minGrade, sw8, zo8, asset, data.h1);
    if (sigs.length) {
      // Simulate on M1 data (not M5) for better fill accuracy
      const sigBar = m1.indexOf(m1.find(c => c.time === sigs[0].time)) || m1.length - 1;
      const r = simulateTrade(sigs[0], m1, sigBar);
      trades8.push({ ...sigs[0], ...r, time: m5[i].time });
      last8 = i;
    }
  }
}
```

### 3c. Minimum data requirement check

```javascript
// In runAsset(), before running v8:
if (m1.length < 2000) {
  console.log(`  v8 skip ${asset}: insufficient 1m bars (${m1.length} < 2000 needed)`);
  // v8 result will be null
}
```

---

## Part 4 — Report: 5-Way Comparison

Report file: `PatternScout-RealData-Report-v8.html`

Add v8 column alongside v7. Key differences to highlight:

1. **v7 vs v8 comparison note**: v7 scans 1m independently (same as v6 but on 1m).
   v8 uses M5 for structure + 1m for entry trigger. These are fundamentally different.

2. **Data quality indicator**: Show per-asset M1 bar count.
   Highlight in amber if < 5,000 bars (insufficient), red if < 2,000.

3. **v8 header note**:
   > v8 uses a 2-timeframe approach: M5/M15 identifies the OB/FVG zone,
   > 1m detects the entry trigger within that zone. This mirrors the actual ICT
   > trading methodology used by prop firm challenge traders.

---

## Part 5 — `Signals_v8.mqh` (MetaTrader 5)

The MT5 implementation has a natural advantage: it can read multiple timeframes natively.

```mql5
// In PatternScoutEA.mq5, v8 mode:

// Step 1: Scan M5 for zones every M5 bar close
// Step 2: On every 1m tick, check if price entered an active zone
// Step 3: If 1m trigger fires within zone → execute trade

// New EA input:
input bool InpUse1mEntry = true; // Use 1m entry triggers within M5 zones

// In OnTick():
if (InpUse1mEntry && Period() == PERIOD_M5) {
    // This EA runs on M5 chart
    // But uses iClose(sym, PERIOD_M1, 1) for 1m trigger detection
    
    // Detect M5 zones on bar close
    if (isNewM5Bar()) {
        UpdateM5Zones(sym, m5Zones);
    }
    
    // Check 1m trigger on every tick
    for each zone in m5Zones {
        if (PriceInZone(zone) && Check1mTrigger(zone)) {
            ExecuteTrade(zone);
            DeactivateZone(zone);
        }
    }
}
```

Key MQL5 functions needed:
- `UpdateM5Zones()` — runs v6 OB/FVG detection on M5, stores zones
- `PriceInZone()` — checks if current price is within zone bounds
- `Check1mTrigger()` — checks for engulf/hammer/push on PERIOD_M1
- `DeactivateZone()` — marks zone as consumed after entry

---

## File Structure

```
v5/
  js/
    engine_v4.js   ← READ ONLY
    engine_v5.js   ← READ ONLY
    engine_v6.js   ← READ ONLY
    engine_v7.js   ← READ ONLY
    engine_v8.js   ← CREATE (2-TF architecture: M5 zone + 1m trigger)
    backtest_real.js  ← MODIFY (add v8, dual-TF runner, 5-way report)
  data_pipeline/
    fetch_data.py      ← existing (keep)
    fetch_data_v2.py   ← CREATE (OANDA + Polygon + Yahoo chunked)
    data/
      *_M5.csv   ← existing
      *_H1.csv   ← existing
      *_M1.csv   ← RE-DOWNLOAD with fetch_data_v2.py for proper bar counts
  mql5/
    Signals_v6.mqh  ← READ ONLY
    Signals_v7.mqh  ← READ ONLY
    Signals_v8.mqh  ← CREATE (UpdateM5Zones + Check1mTrigger)
    PatternScoutEA.mq5  ← MODIFY (add InpUse1mEntry, v8 tick logic)
```

---

## Setup instructions (add to README)

```markdown
## Getting quality 1m data for v8

### Fastest path (no keys needed):
python fetch_data_v2.py
# Uses Yahoo Finance chunked (60 days) automatically as fallback

### Better path (forex/metals — OANDA free):
1. Create free OANDA practice account at oanda.com
2. Go to My Account → Manage API Access → Generate token
3. export OANDA_TOKEN=your_token_here
4. python fetch_data_v2.py

### Best path (US indices — Polygon.io free):
1. Register at polygon.io (free, no credit card)
2. Copy API key from dashboard
3. export POLYGON_KEY=your_key_here
4. python fetch_data_v2.py

Expected bar counts after v2 fetch:
- Crypto (Binance):  ~129,600 bars per asset (90d × 1440)  ✅
- Forex (OANDA):     ~21,000 bars per asset (60d × 350 bars/day) ✅
- Forex (Yahoo):     ~25,200 bars per asset (60d × 420 bars/day) ✅
- Indices (Polygon): ~70,000 bars per asset (6mo × 390 bars/day) ✅
- Indices (Yahoo):   ~23,400 bars per asset (60d × 390 bars/day) ✅
```

---

## Success Criteria

After `node backtest_real.js` with v8 data:

**Data requirements (must pass before judging PF):**
- All prop assets: M1 bar count ≥ 5,000 (no "no M1 data" in report)
- Crypto: M1 bar count ≥ 50,000 (already achieved in v7)

**Performance targets:**
| Asset | v8 PF | v8 Trades | v8 WR | Note |
|---|---|---|---|---|
| ES | ≥ 1.40 | ≥ 150 | ≥ 54% | 2-TF should outperform M5-only |
| NQ | ≥ 1.35 | ≥ 130 | ≥ 54% | |
| EURUSD | ≥ 1.20 | ≥ 200 | ≥ 52% | Need 5,000+ bars for reliability |
| GBPJPY | ≥ 1.45 | ≥ 250 | ≥ 58% | Best ICT cross — 1m refines entry |
| XAUUSD | ≥ 1.35 | ≥ 150 | ≥ 55% | |
| SOLUSDT | ≥ 1.35 | ≥ 2000 | ≥ 56% | 1m entry refines M5 crypto OBs |
| WIFUSDT | ≥ 1.55 | ≥ 800 | ≥ 60% | |
| Prop avg PF | ≥ 1.35 | — | ≥ 54% | Must beat v6 (1.16) |
| Crypto avg PF | ≥ 1.35 | — | ≥ 55% | Must match v6 (1.35) |

**Key check**: v8 SL% should be LOWER than v6 across all assets.
The 1m entry trigger fires closer to the zone midpoint, reducing stop distance,
so SL hits should be less frequent (better entry = less noise before the move).

**v8 must beat v6 on prop assets** — this is the whole point of the 1m refinement.
If v8 prop PF < v6 prop PF, the zone detection is not producing enough valid zones
for the 1m trigger to fire against, and the zone expiry window (12 M5 bars = 1 hour)
may need widening to 24 bars (2 hours).
