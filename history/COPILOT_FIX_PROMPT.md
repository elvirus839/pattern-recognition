# PatternScout v6 — Fix Brief for Copilot Agent

## CRITICAL INSTRUCTION — Read First

**Do NOT modify `engine_v4.js` or `engine_v5.js`.**

Create a new file **`engine_v6.js`** containing the fixed engine.
The backtest must run all three versions — v4, v5, and v6 — on identical real data
and produce a **3-way comparison report** (`PatternScout-RealData-Report-v6.html`).

Version history:
- `engine_v4.js` — original baseline (no ICT filters, additive scoring, broad sessions)
- `engine_v5.js` — 10 improvements applied but 5 bugs present (DO NOT TOUCH)
- `engine_v6.js` — v5 with all 5 bugs fixed (CREATE THIS)

The report shows v4 → v5 → v6 columns side-by-side so the progression of each
version is measurable and clearly visible.

---

## Context

PatternScout is an ICT + candlestick pattern trading signal engine with two codebases:

1. **JavaScript** (`engine_v6.js`, `backtest_real.js`, `fetch_data.py`) — Chrome extension + backtest
2. **MQL5** (`Signals_v6.mqh`) — MetaTrader 5 EA

A real-data backtest on 13 assets (60–90 days M5 OHLCV, Binance + Yahoo Finance) revealed
5 specific bugs in v5. v6 fixes all 5.

---

## Real Data Backtest Results (v4 vs v5)

### What worked in v5 ✅
- **WIFUSDT**: PF 0.784 → 1.644 (+110%), WR 45.2% → 59.8%
- **GBPJPY**: PF 0.823 → 1.185 (+44%), WR 46.7% → 54.2%, DD 40.9% → 6.3%
- **Crypto avg**: PF 0.92 → 1.35 across all 5 crypto assets
- **DD reduction everywhere**: ES 11.45% → 3.99%, EURUSD 35.39% → 13.66%

### What failed in v5 ❌ (v6 must fix)
- **ES**: PF 1.329 → 0.611, only **16 trades** in 3 months (signal starvation)
- **EURUSD**: PF 0.969 → 0.661, only **47 trades** in 3 months
- **NQ**: too few trades, unreliable metrics
- **Prop avg PF dropped**: 1.09 → 1.03
- **ES SL rate went UP**: 40% → 56% (filters selecting worse trades)

---

## Bug #1 — HTF Bias uses wrong data (CRITICAL)

**File**: `engine_v6.js` → replace `getHTFBias()` entirely

**Problem**: v5 runs `calcEMA(slice, 60)` on M5 candles as an H4 proxy.
On M5, 60 bars = 5 hours. On real H4, 60 bars = 10 days.
The proxy flips bull/bear constantly in ranging markets, blocking ~95% of signals.
This single bug explains why ES got 16 trades in 3 months.

**Fix — aggregate real H4 bars from M5 data**:
```javascript
function getHTFBias(candles, idx, h1Candles = []) {
  // Prefer real H1 data (provided by fetch_data.py) — aggregate 4×H1 = H4
  const src = h1Candles.length >= 50 ? h1Candles : null;

  if (src) {
    const h4 = [];
    for (let i = 0; i <= src.length - 4; i += 4) {
      const s = src.slice(i, i + 4);
      h4.push({ open: s[0].open, high: Math.max(...s.map(c=>c.high)),
                low: Math.min(...s.map(c=>c.low)), close: s[s.length-1].close });
    }
    if (h4.length < 10) return 'range';
    const cl = h4.map(c=>c.close);
    const e20 = calcEMA(cl, Math.min(20, cl.length));
    const e50 = calcEMA(cl, Math.min(50, cl.length));
    const last = cl[cl.length-1];
    if (e20 > e50 * 1.0005 && last > e20) return 'bull';
    if (e20 < e50 * 0.9995 && last < e20) return 'bear';
    return 'range';
  }

  // Fallback: build H4 from M5 (48 bars = 4 hours)
  const H4 = 48;
  const h4 = [];
  for (let i = Math.max(0, idx - H4*80); i <= idx - H4; i += H4) {
    const s = candles.slice(i, i + H4);
    if (s.length < 20) continue;
    h4.push({ open: s[0].open, high: Math.max(...s.map(c=>c.high)),
              low: Math.min(...s.map(c=>c.low)), close: s[s.length-1].close });
  }
  if (h4.length < 10) return 'range';
  const cl = h4.map(c=>c.close);
  const e20 = calcEMA(cl, Math.min(20, cl.length));
  const e50 = calcEMA(cl, Math.min(50, cl.length));
  const last = cl[cl.length-1];
  if (e20 > e50 * 1.0005 && last > e20) return 'bull';
  if (e20 < e50 * 0.9995 && last < e20) return 'bear';
  return 'range';
}
```

Update `scanV6()` signature:
```javascript
function scanV6(candles, assetClass, minGrade, swings, zones, asset = '', h1Candles = [])
```
Pass `h1Candles` wherever `getHTFBias()` is called.

**MQL5 `Signals_v6.mqh`**:
```mql5
string GetHTFBias_v6(string sym, ENUM_TIMEFRAMES tf) {
  ENUM_TIMEFRAMES htf = (tf <= PERIOD_M15) ? PERIOD_H4 : PERIOD_D1;
  double e20 = GetEMA_v5(sym, htf, 20, 1);
  double e50 = GetEMA_v5(sym, htf, 50, 1);
  double close = iClose(sym, htf, 1);
  if (e20 > e50 * 1.0005 && close > e20) return "bull";
  if (e20 < e50 * 0.9995 && close < e20) return "bear";
  return "range";
}
```

---

## Bug #2 — Displacement threshold too strict for indices and tight-spread forex

**File**: `engine_v6.js` → new `getDisplacementThreshold()`, updated `isDisplacementCandle()`

**Problem**: `body > atr * 1.2` was tuned for crypto. On ES M5, avg body/ATR ≈ 0.35.
Only 3× normal candles qualify — 2–3 per day — then filtered by 4 other filters → near zero.

**Fix — asset-specific thresholds**:
```javascript
function getDisplacementThreshold(assetType, asset) {
  if (assetType === 'crypto')                                      return { body: 1.2,  range: 1.4  };
  if (['ES','NQ','DAX','UK100'].includes(asset))                   return { body: 0.75, range: 0.95 };
  if (['GBPJPY','GBPAUD','EURJPY','CADJPY'].includes(asset))      return { body: 0.85, range: 1.05 };
  if (['EURUSD','USDJPY','USDCHF','USDCAD','AUDUSD','GBPUSD','NZDUSD'].includes(asset))
                                                                    return { body: 0.65, range: 0.85 };
  return { body: 0.85, range: 1.05 }; // metals default
}

function isDisplacementCandle(c, atr, assetType, asset) {
  const t = getDisplacementThreshold(assetType, asset);
  return Math.abs(c.close - c.open) > atr * t.body
      && (c.high - c.low) > atr * t.range;
}
```

Pass `assetType` and `asset` through: `isBullOB_v6`, `isBearOB_v6`, `isBullFVG_v6`,
`isBearFVG_v6`, and `scanV6()`.

**MQL5**: Add `GetDisplacementThreshold(const MarketProfile &prof)` returning struct
`{double body; double range;}` based on `prof.assetClass`. Use in `IsBullOB_v6()` etc.

---

## Bug #3 — Volume filter rejects valid prop signals

**File**: `engine_v6.js` → `isBullOB_v6()` and `isBearOB_v6()`

**Problem**: Yahoo Finance tick volume for forex/indices is API tick counts, not institutional
volume. The filter falsely blocks ~30% of valid OBs on EURUSD, ES, NQ.

**Fix — volume filter only for crypto**:
```javascript
function isBullOB_v6(candles, idx, atr, assetType, asset) {
  if (idx < 3) return null;
  const c0=candles[idx], c1=candles[idx-1], c2=candles[idx-2];
  if (c1.close >= c1.open) return null;
  if (!isDisplacementCandle(c0, atr, assetType, asset)) return null;
  const hasFVG = c0.low > c2.high && (c0.low - c2.high) > atr * 0.06;
  if (!hasFVG) return null;
  // Volume check ONLY for crypto (Binance volume is real)
  if (assetType === 'crypto') {
    if (!isHighVolume(candles, idx-1, 1.1)) return null;
    if (!isHighVolume(candles, idx,   1.2)) return null;
  }
  return {
    type: 'BullOB', dir: 'BUY',
    high: Math.max(c1.open, c1.close), low: Math.min(c1.open, c1.close),
    limitEntry: (Math.max(c1.open,c1.close) + Math.min(c1.open,c1.close)) / 2
  };
}
// Mirror in isBearOB_v6()
```

**MQL5**: Wrap `IsHighVol_v5()` calls in `IsBullOB_v6()` with a crypto-class guard.

---

## Bug #4 — Kill zone windows too narrow; indices RTH not covered

**File**: `engine_v6.js` → replace `KILL_ZONES` and `isInKillZone()`

**Problem**: Single kill zone set misses the full indices RTH session (13:30–20:00 UTC).
NY Lunch block (15:00–17:00 UTC) is too wide, cutting the valuable 14:30–15:30 window.

**Fix — per-category kill zones**:
```javascript
const KILL_ZONES_V6 = {
  indices: [
    { start: 13.5, end: 16   },  // NY Open (9:30–12:00pm ET)
    { start: 17.5, end: 20   },  // NY Afternoon (1:30–4pm ET)
  ],
  metals: [
    { start: 6.5,  end: 10.5 },  // London Open
    { start: 13.5, end: 16.5 },  // NY Open
    { start: 17,   end: 19   },  // NY Afternoon
  ],
  forex: [
    { start: 0,    end: 3    },  // Asia KZ
    { start: 6.5,  end: 10.5 },  // London Open
    { start: 12,   end: 15.5 },  // NY AM
    { start: 16.5, end: 19   },  // NY Afternoon (post-lunch)
  ],
  block: [{ start: 15.5, end: 16.5 }],  // NY Lunch hard block (tightened)
};

function getAssetCategory(asset) {
  if (['ES','NQ','DAX','UK100'].includes(asset))                  return 'indices';
  if (['XAUUSD','XAGUSD'].includes(asset))                        return 'metals';
  if (['SOLUSDT','ETHUSDT','BTCUSD','WIFUSDT','JUPUSDT'].includes(asset)) return 'crypto';
  return 'forex';
}

function isInKillZone_v6(c, assetType, asset) {
  if (assetType === 'crypto') return true;
  const h = c.hour !== undefined ? c.hour : 12;
  const t = h + (c.minute || 0) / 60;
  for (const b of KILL_ZONES_V6.block) { if (t >= b.start && t < b.end) return false; }
  const cat = getAssetCategory(asset);
  const kzSet = KILL_ZONES_V6[cat] || KILL_ZONES_V6.forex;
  return kzSet.some(kz => t >= kz.start && t < kz.end);
}
```

Replace all calls to `isInKillZone(c, assetType)` with `isInKillZone_v6(c, assetType, asset)`.

**MQL5**: Add per-class kill zone sets in `IsInKillZone_v6()` using `prof.assetClass` to
select `CLASS_PROP_INDICES`, `CLASS_PROP_METALS`, or forex/cross windows.

---

## Bug #5 — fetch_data.py: add H1 data download

**File**: `fetch_data.py`

Add `fetch_yahoo_h1()` function and call it for all prop assets after M5 fetch:
```python
def fetch_yahoo_h1(ticker, symbol_out, period="1y"):
    try:
        import yfinance as yf
    except ImportError: return
    print(f"  Fetching {symbol_out} (H1, {period})...")
    try:
        df = yf.download(ticker, period=period, interval="1h",
                         auto_adjust=True, progress=False, threads=False)
        if df.empty: return
        df = df.reset_index()
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = [c[0].lower() for c in df.columns]
        else:
            df.columns = [c.lower() for c in df.columns]
        dt_col = next(c for c in df.columns if 'date' in c)
        df['time'] = pd.to_datetime(df[dt_col], utc=True).astype('int64') // 10**9
        df[['time','open','high','low','close','volume']].dropna() \
          .to_csv(os.path.join(OUT_DIR, f"{symbol_out}_H1.csv"), index=False)
        print(f"  ✓ {symbol_out} H1 saved")
    except Exception as e: print(f"  ✗ H1 error: {e}")

# In the main ASSETS loop, after Yahoo M5 fetch, add:
# if src == "yahoo" and daily_ticker:
#     fetch_yahoo_h1(daily_ticker, name, period="1y")
```

---

## Changes to `backtest_real.js`

### Import v6 (alongside existing v4 and v5 imports):
```javascript
const { scanV6, SwingTracker: SwingTrackerV6, ZoneTracker: ZoneTrackerV6 } = require('./engine_v6');
```

### Load H1 data:
```javascript
function loadAssetData(asset) {
  const m5 = loadCSVSafe(path.join(DATA_DIR, `${asset}_M5.csv`));
  const h1 = loadCSVSafe(path.join(DATA_DIR, `${asset}_H1.csv`));
  return { m5, h1 };
}
function loadCSVSafe(fp) { return fs.existsSync(fp) ? loadCSV(fp) : []; }
```

### Run v6 inside `runAsset(asset, m5, h1)`:
```javascript
const sw6 = new SwingTrackerV6(), zo6 = new ZoneTrackerV6();
const trades6 = []; let last6 = -20;
for (let i = MIN_WINDOW; i < m5.length - 2; i++) {
  if (i - last6 < 6) continue;
  const w = m5.slice(0, i+1);
  const sigs = scanV6(w, assetType, minGrade, sw6, zo6, asset, h1);
  if (sigs.length && sigs[0].bar === w.length-2) {
    trades6.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
    last6 = i;
  }
}
// Return v4, v5, v6 all together
return { asset, meta, candles: m5.length, dateRange,
         v4: calcMetrics(trades4), v5: calcMetrics(trades5), v6: calcMetrics(trades6),
         trades4, trades5, trades6 };
```

### Update `main()`:
```javascript
const data = loadAssetData(asset);
if (data.m5.length < 100) continue;
const result = runAsset(asset, data.m5, data.h1);
```

---

## 3-Way Report Requirements

The HTML report `PatternScout-RealData-Report-v6.html` must show:

**Summary cards** (4 at top):
- Prop avg PF: `v4: X → v5: Y → v6: Z`
- Crypto avg PF: `v4: X → v5: Y → v6: Z`
- Best asset v6 PF
- Total v6 trades / total real OHLCV bars

**Main results table** — one row per asset, columns:
`Asset | v4 PF | v5 PF | v6 PF | v4 WR | v5 WR | v6 WR | v4 AvgR | v5 AvgR | v6 AvgR | v4 MaxDD | v5 MaxDD | v6 MaxDD | v4 Sharpe | v5 Sharpe | v6 Sharpe | v4 Trades | v5 Trades | v6 Trades | v4 MaxCL | v5 MaxCL | v6 MaxCL`

Color coding:
- PF column: green ≥ 1.5, yellow ≥ 1.2, orange ≥ 1.0, red < 1.0
- v6 column always has `font-weight: 700` and a `Δ` indicator vs v5

**Outcome distribution table** — 3-way per asset:
`Asset | v4 SL% | v5 SL% | v6 SL% | v4 TP3% | v5 TP3% | v6 TP3% | v4 BE% | v5 BE% | v6 BE% | ...`

**Monthly equity table** — show all 3 equity curves for the first prop asset with data.

**Version legend**:
```html
v4 = dark blue  (baseline)
v5 = amber      (ICT filters, bugs present)
v6 = green      (calibrated, production-ready)
```

---

## File Structure

```
v5/
  js/
    engine_v4.js          ← READ ONLY
    engine_v5.js          ← READ ONLY
    engine_v6.js          ← CREATE (copy v5, apply 5 fixes)
    backtest_real.js      ← MODIFY (add v6, H1 loading, 3-way report)
  data_pipeline/
    fetch_data.py         ← MODIFY (add H1 download)
    data/
      *_M5.csv            ← existing
      *_H1.csv            ← NEW after re-running fetch_data.py
  mql5/
    Signals_v5.mqh        ← READ ONLY
    Signals_v6.mqh        ← CREATE (copy v5 + apply fixes)
    PatternScoutEA.mq5    ← change include to Signals_v6.mqh
```

---

## Implementation Order

1. Create `engine_v6.js` — copy v5, apply Bug #1 first, run backtest, check ES trade count ≥ 40
2. Apply Bug #2 (displacement thresholds), re-run, check prop trade counts
3. Apply Bug #3 (volume filter), Bug #4 (kill zones), re-run
4. Update `fetch_data.py` with H1 fetch (Bug #5), re-download, re-run with H1 data
5. Create `Signals_v6.mqh` mirroring all JS fixes in MQL5
6. Confirm 3-way report generates cleanly with all three versions compared

---

## Success Criteria

| Asset | v6 Target PF | v6 Target Trades | v6 Target WR |
|---|---|---|---|
| ES | ≥ 1.30 | ≥ 40 | ≥ 52% |
| NQ | ≥ 1.20 | ≥ 35 | ≥ 50% |
| EURUSD | ≥ 1.10 | ≥ 80 | ≥ 48% |
| GBPJPY | ≥ 1.30 | ≥ 60 | ≥ 54% |
| XAUUSD | ≥ 1.25 | ≥ 50 | ≥ 52% |
| SOLUSDT | ≥ 1.40 | ≥ 300 | ≥ 55% |
| WIFUSDT | ≥ 1.50 | ≥ 250 | ≥ 57% |
| Prop avg PF | ≥ 1.25 | — | ≥ 51% |
| Crypto avg PF | ≥ 1.40 | — | ≥ 55% |

v6 must beat BOTH v4 and v5 on prop assets in the final 3-way report.
v6 SL% on ES and EURUSD must be lower than v5 (currently 56% and 60%).
v6 MaxDD on all assets must remain lower than v4 (DD reduction from v5 must be preserved).
