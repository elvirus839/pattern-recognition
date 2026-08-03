# PatternScout v7 — 1-Minute Timeframe Support

## Why this version exists

Most prop firm traders operate on 1-minute charts. ICT methodology was designed on 1m.
The current v6 engine was calibrated on M5 data. Running v6 on 1m causes two problems:

1. **Threshold mismatch**: ATR on 1m ≈ ATR_M5 / √5 ≈ 45% smaller per bar.
   The displacement threshold `body > 0.65–1.2 × ATR` was tuned for M5 candle dynamics.
   On 1m, prop thresholds become too strict (signal starvation) and crypto thresholds
   need to go higher (1m crypto is more explosive bar-by-bar).

2. **HTF hierarchy shifts**: On M5 we aggregate to H4 for bias. On 1m the correct
   hierarchy is: 1m entry → M15 structure → H1 bias. The aggregation factor changes
   from 48×M5=H4 to 60×1m=H1.

Do NOT modify `engine_v4.js`, `engine_v5.js`, or `engine_v6.js`.
Create `engine_v7.js` — copy of v6 with 1m-specific calibrations.
Add v7 as a fourth column in the backtest report.

---

## Part 1 — engine_v7.js changes

### 1a. Timeframe-aware displacement thresholds

Replace `getDisplacementThreshold(assetType, asset)` with a version that accepts
the timeframe and scales thresholds accordingly:

```javascript
function getDisplacementThreshold(assetType, asset, timeframe = 'M5') {
  // Base thresholds (M5 calibrated — from v6)
  const base = (() => {
    if (assetType === 'crypto')                                      return { body: 1.2,  range: 1.4  };
    if (['ES','NQ','DAX','UK100'].includes(asset))                   return { body: 0.75, range: 0.95 };
    if (['GBPJPY','GBPAUD','EURJPY','CADJPY'].includes(asset))      return { body: 0.85, range: 1.05 };
    if (['EURUSD','USDJPY','USDCHF','USDCAD','AUDUSD','GBPUSD','NZDUSD'].includes(asset))
                                                                      return { body: 0.65, range: 0.85 };
    return { body: 0.85, range: 1.05 }; // metals
  })();

  if (timeframe === 'M1') {
    // On 1m: ATR is ~45% smaller per bar than M5
    // Prop assets: lower absolute threshold (more bars available, less range per bar)
    // Crypto: HIGHER threshold (1m crypto candles spike harder in ratio terms)
    if (assetType === 'crypto') {
      return { body: base.body * 1.5,  range: base.range * 1.4 };  // stricter on crypto 1m
    } else {
      return { body: base.body * 0.75, range: base.range * 0.78 }; // easier on prop 1m
    }
  }

  if (timeframe === 'M15') {
    return { body: base.body * 1.15, range: base.range * 1.15 }; // slightly stricter on M15
  }

  return base; // M5 default
}
```

Add `timeframe` parameter to `scanV7()`:
```javascript
function scanV7(candles, assetClass, minGrade, swings, zones, asset = '', h1Candles = [], timeframe = 'M5')
```

Pass `timeframe` through to all detection functions:
- `isBullOB_v7(candles, idx, atr, assetType, asset, timeframe)`
- `isBearOB_v7(...)`
- `isBullFVG_v7(...)`
- `isBearFVG_v7(...)`
- `isDisplacementCandle(c, atr, assetType, asset, timeframe)`

### 1b. Timeframe-aware HTF aggregation

On 1m, aggregate to H1 instead of H4 (60×1m = H1, not 48×1m):

```javascript
function getHTFBias(candles, idx, h1Candles = [], timeframe = 'M5') {
  // For 1m data: use H1 as the bias timeframe (60 bars = 1 hour)
  const AGGREGATE_BARS = timeframe === 'M1' ? 60 : timeframe === 'M15' ? 16 : 48;
  const TARGET_LABEL   = timeframe === 'M1' ? 'H1' : timeframe === 'M15' ? 'H4' : 'H4';

  // If real H1 data provided and we're on 1m — use H1 closes directly (no aggregation needed)
  if (timeframe === 'M1' && h1Candles.length >= 50) {
    const cl   = h1Candles.slice(-80).map(c => c.close);
    const ema20 = calcEMA(cl, Math.min(20, cl.length));
    const ema50 = calcEMA(cl, Math.min(50, cl.length));
    const last  = cl[cl.length - 1];
    if (ema20 > ema50 * 1.0005 && last > ema20) return 'bull';
    if (ema20 < ema50 * 0.9995 && last < ema20) return 'bear';
    return 'range';
  }

  // Fallback: aggregate M1 → H1 or M5 → H4
  const htf = [];
  for (let i = Math.max(0, idx - AGGREGATE_BARS * 80); i <= idx - AGGREGATE_BARS; i += AGGREGATE_BARS) {
    const s = candles.slice(i, i + AGGREGATE_BARS);
    if (s.length < Math.floor(AGGREGATE_BARS * 0.5)) continue;
    htf.push({
      open:  s[0].open,
      high:  Math.max(...s.map(c => c.high)),
      low:   Math.min(...s.map(c => c.low)),
      close: s[s.length - 1].close,
    });
  }
  if (htf.length < 10) return 'range';

  const cl    = htf.map(c => c.close);
  const ema20 = calcEMA(cl, Math.min(20, cl.length));
  const ema50 = calcEMA(cl, Math.min(50, cl.length));
  const last  = cl[cl.length - 1];
  if (ema20 > ema50 * 1.0005 && last > ema20) return 'bull';
  if (ema20 < ema50 * 0.9995 && last < ema20) return 'bear';
  return 'range';
}
```

### 1c. 1m kill zones — tighter ICT windows

On 1m, you can see the *exact* delivery of price within a session. The kill zones
should be tighter to capture only the highest-probability opening minutes:

```javascript
const KILL_ZONES_V7 = {
  // 1m-specific: first 20 minutes of each session is the highest-probability window
  // followed by a secondary window 30–60 min in once structure is established
  indices_1m: [
    { name: 'NY Open Impulse',    start: 13.5,  end: 14.17 }, // 9:30–10:10am ET (first 40 min)
    { name: 'NY Mid-Morning',     start: 14.5,  end: 15.5  }, // 10:30–11:30am ET
    { name: 'NY Afternoon Open',  start: 17.5,  end: 18.5  }, // 1:30–2:30pm ET
  ],
  metals_1m: [
    { name: 'London Open Impulse',start: 6.5,   end: 7.5   }, // 6:30–7:30am UTC
    { name: 'London Mid',         start: 8.5,   end: 10.0  }, // 8:30–10am UTC
    { name: 'NY Open Impulse',    start: 13.5,  end: 14.5  }, // NY open
  ],
  forex_1m: [
    { name: 'Asia Sweep',         start: 0,     end: 1.5   }, // liquidity sweep window
    { name: 'London Open',        start: 6.5,   end: 8.0   }, // tightest — first 90 min
    { name: 'London Mid',         start: 8.5,   end: 10.0  },
    { name: 'NY Open',            start: 13.5,  end: 14.5  },
    { name: 'NY Mid',             start: 15.5,  end: 17.0  }, // after lunch
  ],
  // M5 kill zones (unchanged from v6)
  indices_M5: [
    { start: 13.5, end: 16   },
    { start: 17.5, end: 20   },
  ],
  metals_M5: [
    { start: 6.5,  end: 10.5 },
    { start: 13.5, end: 16.5 },
    { start: 17,   end: 19   },
  ],
  forex_M5: [
    { start: 0,    end: 3    },
    { start: 6.5,  end: 10.5 },
    { start: 12,   end: 15.5 },
    { start: 16.5, end: 19   },
  ],
  block: [{ start: 15.5, end: 16.5 }], // NY Lunch hard block
};

function isInKillZone_v7(c, assetType, asset, timeframe = 'M5') {
  if (assetType === 'crypto') return true;
  const h = c.hour !== undefined ? c.hour : 12;
  const m = c.minute !== undefined ? c.minute : 0;
  const t = h + m / 60;

  // Hard block
  for (const b of KILL_ZONES_V7.block) {
    if (t >= b.start && t < b.end) return false;
  }

  const cat = getAssetCategory(asset);
  const suffix = timeframe === 'M1' ? '_1m' : '_M5';
  const key = cat + suffix;
  const kzSet = KILL_ZONES_V7[key] || KILL_ZONES_V7['forex_M5'];

  return kzSet.some(kz => t >= kz.start && t < kz.end);
}
```

### 1d. Minimum bars between signals on 1m

On M5 we use a 6-bar cooldown between signals (= 30 minutes).
On 1m, 6 bars = 6 minutes — too frequent. Use 15 bars minimum (= 15 minutes):

```javascript
// In scanV7 / the rolling scan loop in backtest_real.js:
const MIN_SIGNAL_GAP = timeframe === 'M1' ? 15 : 6; // bars between signals
```

---

## Part 2 — fetch_data.py changes (new data sources for 1m prop data)

Yahoo Finance only provides 7 days of 1m data — not enough for backtesting.
Add these free sources:

### 2a. Alpaca (free, no auth for market data, US equities 1m up to 5 years)

```python
def fetch_alpaca_1m(symbol, symbol_out, days=90):
    """
    Download 1m bars from Alpaca Data API (free, no auth needed for IEX data).
    Best for: SPY (ES proxy), QQQ (NQ proxy), GLD (Gold proxy), SLV (Silver proxy)
    Docs: https://docs.alpaca.markets/reference/stockbars
    """
    import requests
    from datetime import datetime, timedelta, timezone

    end   = datetime.now(timezone.utc)
    start = end - timedelta(days=days)

    url = "https://data.alpaca.markets/v2/stocks/bars"
    headers = {"accept": "application/json"}  # no auth for free IEX data
    params = {
        "symbols": symbol,
        "timeframe": "1Min",
        "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end":   end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "limit": 10000,
        "feed": "iex",  # free feed, no auth
        "sort": "asc",
    }

    candles = []
    next_token = None
    while True:
        if next_token:
            params["page_token"] = next_token
        try:
            r = requests.get(url, headers=headers, params=params, timeout=15)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            print(f"  Alpaca error for {symbol}: {e}"); break

        bars = data.get("bars", {}).get(symbol, [])
        for b in bars:
            t = int(pd.to_datetime(b["t"]).timestamp())
            candles.append({"time":t,"open":b["o"],"high":b["h"],"low":b["l"],"close":b["c"],"volume":b["v"]})
        next_token = data.get("next_page_token")
        if not next_token or not bars:
            break
        time.sleep(0.2)

    if candles:
        df = pd.DataFrame(candles)
        df["datetime"] = pd.to_datetime(df["time"], unit="s", utc=True)
        path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
        df.to_csv(path, index=False)
        print(f"  ✓ {symbol_out} 1m (Alpaca): {len(df)} bars → {path}")
    else:
        print(f"  ⚠ No Alpaca 1m data for {symbol}")
```

### 2b. TwelveData (free tier: 800 req/day, 1 month of 1m forex)

```python
TWELVEDATA_KEY = os.environ.get("TWELVEDATA_KEY", "")  # free at twelvedata.com

def fetch_twelvedata_1m(symbol, symbol_out, outputsize=5000):
    """
    Download 1m bars from TwelveData (free tier: 800 requests/day).
    Best for: EUR/USD, GBP/JPY, USD/JPY, GBP/USD, XAU/USD
    Get free key at: https://twelvedata.com (no credit card)
    """
    if not TWELVEDATA_KEY:
        print(f"  ⚠ TWELVEDATA_KEY not set — skipping {symbol_out}")
        print(f"    Get free key at twelvedata.com, then: export TWELVEDATA_KEY=your_key")
        return
    import requests
    url = "https://api.twelvedata.com/time_series"
    params = {
        "symbol":     symbol,
        "interval":   "1min",
        "outputsize": outputsize,
        "apikey":     TWELVEDATA_KEY,
        "format":     "JSON",
    }
    try:
        r = requests.get(url, params=params, timeout=20)
        data = r.json()
        if data.get("status") == "error":
            print(f"  ✗ TwelveData error: {data.get('message')}"); return
        values = data.get("values", [])
        if not values: return
        candles = []
        for v in reversed(values):  # TwelveData returns newest first
            t = int(pd.to_datetime(v["datetime"]).timestamp())
            candles.append({"time":t,"open":float(v["open"]),"high":float(v["high"]),
                             "low":float(v["low"]),"close":float(v["close"]),"volume":float(v.get("volume",0))})
        df = pd.DataFrame(candles)
        path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
        df.to_csv(path, index=False)
        print(f"  ✓ {symbol_out} 1m (TwelveData): {len(df)} bars → {path}")
        time.sleep(0.5)  # rate limit: 8 req/min on free tier
    except Exception as e:
        print(f"  ✗ TwelveData error for {symbol}: {e}")
```

### 2c. Binance 1m (crypto — already works, just change interval)

```python
# Change existing fetch_crypto calls:
fetch_crypto("SOLUSDT", "SOLUSDT", interval="1m", days=90)  # was "5m"
fetch_crypto("ETHUSDT", "ETHUSDT", interval="1m", days=90)
fetch_crypto("BTCUSDT", "BTCUSD",  interval="1m", days=90)
fetch_crypto("WIFUSDT", "WIFUSDT", interval="1m", days=90)
fetch_crypto("JUPUSDT", "JUPUSDT", interval="1m", days=90)
```

### 2d. Updated ASSETS list in fetch_data.py

```python
ASSETS_1M = [
  # Crypto (Binance 1m — 90 days, ~129,600 bars each)
  ("SOLUSDT",  "SOLUSDT",  "binance_1m"),
  ("ETHUSDT",  "ETHUSDT",  "binance_1m"),
  ("BTCUSDT",  "BTCUSD",   "binance_1m"),
  ("WIFUSDT",  "WIFUSDT",  "binance_1m"),
  ("JUPUSDT",  "JUPUSDT",  "binance_1m"),

  # Indices via Alpaca (SPY/QQQ as ES/NQ proxies, free IEX feed)
  ("SPY",  "ES",  "alpaca_1m"),
  ("QQQ",  "NQ",  "alpaca_1m"),

  # Forex + Metals via TwelveData (requires free API key)
  ("EUR/USD",  "EURUSD",  "twelvedata_1m"),
  ("GBP/JPY",  "GBPJPY",  "twelvedata_1m"),
  ("GBP/USD",  "GBPUSD",  "twelvedata_1m"),
  ("USD/JPY",  "USDJPY",  "twelvedata_1m"),
  ("XAU/USD",  "XAUUSD",  "twelvedata_1m"),
  ("XAG/USD",  "XAGUSD",  "twelvedata_1m"),
]
```

---

## Part 3 — backtest_real.js changes

### 3a. Load 1m data alongside M5

```javascript
function loadAssetData(asset) {
  return {
    m5: loadCSVSafe(path.join(DATA_DIR, `${asset}_M5.csv`)),
    m1: loadCSVSafe(path.join(DATA_DIR, `${asset}_M1.csv`)),
    h1: loadCSVSafe(path.join(DATA_DIR, `${asset}_H1.csv`)),
  };
}
```

### 3b. Run v7 on 1m data if available, otherwise skip

```javascript
// In runAsset():
const sw7 = new SwingTrackerV7(), zo7 = new ZoneTrackerV7();
const trades7 = []; let last7 = -20;
const m1 = data.m1; // 1m candles
const MIN_GAP_1M = 15; // 15 bars = 15 minutes between signals

if (m1.length >= 500) {
  for (let i = 200; i < m1.length - 2; i++) {
    if (i - last7 < MIN_GAP_1M) continue;
    const w = m1.slice(0, i + 1);
    const sigs = scanV7(w, assetType, minGrade, sw7, zo7, asset, data.h1, 'M1');
    if (sigs.length && sigs[0].bar === w.length - 2) {
      trades7.push({ ...sigs[0], ...simulateTrade(sigs[0], m1, i), time: m1[i].time });
      last7 = i;
    }
  }
}
```

### 3c. Trade simulator: shorter timeout on 1m

On 1m, a 72-bar timeout = 72 minutes. That's reasonable but adjust:
```javascript
const MAX_BARS_HOLD_1M = 120; // 120 × 1m = 2 hours max hold
// Use this when simulating v7 1m trades
```

### 3d. 4-way report: v4 (M5) vs v5 (M5) vs v6 (M5) vs v7 (1m)

The report must clearly label that v7 is on a different timeframe:

```
Asset | v4 PF (M5) | v5 PF (M5) | v6 PF (M5) | v7 PF (1m) | ...
```

Add a note in the header:
> v7 runs on 1-minute OHLCV data. v4/v5/v6 use M5. Trade counts and
> PF are not directly comparable — 1m generates more signals per session
> and captures intra-candle structure invisible on M5.

---

## Part 4 — Signals_v7.mqh (MetaTrader 5)

Create `Signals_v7.mqh` as a copy of `Signals_v6.mqh` with these changes:

### 4a. Timeframe detection

```mql5
// Add at top of ScanSignals_v7():
bool isM1 = (tf == PERIOD_M1);
bool isM5 = (tf == PERIOD_M5 || tf == PERIOD_M15);

// Displacement thresholds
double dispBodyMult  = isM1 ? 0.55 : 0.75; // for indices on 1m vs M5
// (varies by asset class — use GetDisplacementThreshold_v7(prof, tf))
```

### 4b. GetDisplacementThreshold_v7()

```mql5
struct DispThresh { double body; double range; };

DispThresh GetDisplacementThreshold_v7(const MarketProfile &prof, ENUM_TIMEFRAMES tf) {
  bool m1 = (tf == PERIOD_M1);
  DispThresh t;
  switch(prof.assetClass) {
    case CLASS_CRYPTO_MEGA: case CLASS_CRYPTO_LARGE:
    case CLASS_CRYPTO_MID:  case CLASS_CRYPTO_SMALL: case CLASS_CRYPTO_DEGEN:
      t.body = m1 ? 1.8 : 1.2; t.range = m1 ? 2.0 : 1.4; break;
    case CLASS_PROP_INDICES:
      t.body = m1 ? 0.55 : 0.75; t.range = m1 ? 0.72 : 0.95; break;
    case CLASS_PROP_FOREX_CROSS:
      t.body = m1 ? 0.65 : 0.85; t.range = m1 ? 0.82 : 1.05; break;
    case CLASS_PROP_FOREX_MAJOR:
      t.body = m1 ? 0.50 : 0.65; t.range = m1 ? 0.65 : 0.85; break;
    default: // metals
      t.body = m1 ? 0.65 : 0.85; t.range = m1 ? 0.82 : 1.05;
  }
  return t;
}
```

### 4c. GetHTFBias_v7() — uses M15/H1 on 1m

```mql5
string GetHTFBias_v7(string sym, ENUM_TIMEFRAMES tf) {
  // On 1m: use H1 as bias TF
  // On M5/M15: use H4 as bias TF (same as v6)
  ENUM_TIMEFRAMES htf;
  if (tf == PERIOD_M1)          htf = PERIOD_H1;
  else if (tf <= PERIOD_M15)    htf = PERIOD_H4;
  else                          htf = PERIOD_D1;

  double e20   = GetEMA_v5(sym, htf, 20, 1);
  double e50   = GetEMA_v5(sym, htf, 50, 1);
  double close = iClose(sym, htf, 1);

  if (e20 > e50 * 1.0005 && close > e20) return "bull";
  if (e20 < e50 * 0.9995 && close < e20) return "bear";
  return "range";
}
```

### 4d. Kill zones on 1m in MQL5

```mql5
bool IsInKillZone_v7(const MarketProfile &prof, ENUM_TIMEFRAMES tf) {
  MqlDateTime dt; TimeToStruct(TimeCurrent(), dt);
  double t = dt.hour + dt.min / 60.0;
  bool m1 = (tf == PERIOD_M1);

  // Hard block: NY Lunch
  if (t >= 15.5 && t < 16.5) return false;

  switch(prof.assetClass) {
    case CLASS_PROP_INDICES:
      if (m1) return (t>=13.5&&t<14.17)||(t>=14.5&&t<15.5)||(t>=17.5&&t<18.5);
      else    return (t>=13.5&&t<16.0)  ||(t>=17.5&&t<20.0);

    case CLASS_PROP_METALS:
      if (m1) return (t>=6.5&&t<7.5)||(t>=8.5&&t<10.0)||(t>=13.5&&t<14.5);
      else    return (t>=6.5&&t<10.5)||(t>=13.5&&t<16.5)||(t>=17.0&&t<19.0);

    case CLASS_PROP_FOREX_MAJOR:
    case CLASS_PROP_FOREX_CROSS:
      if (m1) return (t>=0&&t<1.5)||(t>=6.5&&t<8.0)||(t>=8.5&&t<10.0)||(t>=13.5&&t<14.5)||(t>=15.5&&t<17.0);
      else    return (t>=0&&t<3.0) ||(t>=6.5&&t<10.5)||(t>=12.0&&t<15.5)||(t>=16.5&&t<19.0);

    default: return true; // crypto
  }
}
```

---

## File Structure

```
v5/
  js/
    engine_v4.js          ← READ ONLY
    engine_v5.js          ← READ ONLY
    engine_v6.js          ← READ ONLY
    engine_v7.js          ← CREATE (copy v6 + 1m calibrations)
    backtest_real.js      ← MODIFY (add v7, load M1 data, 4-way report)
  data_pipeline/
    fetch_data.py         ← MODIFY (add Alpaca + TwelveData 1m fetchers)
    data/
      *_M5.csv            ← existing
      *_H1.csv            ← existing
      *_M1.csv            ← NEW after running fetch_data.py
  mql5/
    Signals_v6.mqh        ← READ ONLY
    Signals_v7.mqh        ← CREATE (copy v6 + 1m calibrations)
    PatternScoutEA.mq5    ← add input: InpTimeframe (M1 or M5 selection)
```

---

## Report: 4-Way Comparison

Report file: `PatternScout-RealData-Report-v7.html`

Main table columns:
```
Asset | v4 PF(M5) | v5 PF(M5) | v6 PF(M5) | v7 PF(1m) | v7 Δ vs v6 |
v4 WR | v5 WR | v6 WR | v7 WR |
v4 MaxDD | v5 MaxDD | v6 MaxDD | v7 MaxDD |
v4 Trades(M5) | v5 Trades(M5) | v6 Trades(M5) | v7 Trades(1m)
```

v7 column highlighted in a distinct colour (e.g. purple/indigo) to indicate different TF.
Add a header note: "v7 runs on 1m OHLCV — higher trade count expected vs M5 versions."

---

## Setup instructions for users

Add to README:

```markdown
## Getting 1m data

### Crypto (free, no key)
Already handled by fetch_data.py — Binance 1m, 90 days.

### Indices (free, no key — Alpaca IEX feed)
fetch_data.py handles this automatically via Alpaca's free IEX endpoint.
No API key needed for the IEX feed.

### Forex + Metals (free key required — TwelveData)
1. Go to https://twelvedata.com → Sign up (free, no credit card)
2. Copy your API key
3. Set environment variable:
   - Mac/Linux: export TWELVEDATA_KEY=your_key_here
   - Windows:   set TWELVEDATA_KEY=your_key_here
4. Run: python fetch_data.py

Free tier: 800 requests/day, ~1 month of 1m data per asset.
This is enough for a meaningful 1m backtest.
```

---

## Success Criteria

After running `node backtest_real.js`:

| Asset | v7 PF (1m) | v7 Trades | v7 WR | Note |
|---|---|---|---|---|
| ES | ≥ 1.30 | ≥ 200 | ≥ 52% | ~10× more trades than M5 expected |
| NQ | ≥ 1.25 | ≥ 180 | ≥ 52% | |
| EURUSD | ≥ 1.15 | ≥ 400 | ≥ 50% | |
| GBPJPY | ≥ 1.35 | ≥ 300 | ≥ 56% | |
| XAUUSD | ≥ 1.30 | ≥ 200 | ≥ 54% | |
| SOLUSDT | ≥ 1.40 | ≥ 1500 | ≥ 55% | 90d×1m = ~129k bars |
| WIFUSDT | ≥ 1.55 | ≥ 1200 | ≥ 58% | |
| Prop avg PF | ≥ 1.30 | — | ≥ 52% | |
| Crypto avg PF | ≥ 1.40 | — | ≥ 55% | |

v7 MaxDD on all prop assets must remain below 10% (prop firm challenge safe zone).
The 4-way report must render cleanly with all columns visible.
