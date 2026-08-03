# PatternScout v9 — Hybrid Volume Profile + Regime Filter System

## What this version is and why

Every version v4–v8 used ICT pattern detection (Order Blocks, FVGs) as the core signal.
The real-data backtests showed the ICT *structure* (session timing, HTF bias, premium/discount)
consistently added edge, but the *pattern detection* layer was noisy and over-fitted.

v9 replaces the pattern detection with two empirically grounded concepts:
1. **Volume Profile** — where did actual volume trade? Price returns to these levels.
2. **Market Regime** — is the market trending, ranging, or transitioning? 
   Different regimes need completely different approaches. Trading the wrong model
   in the wrong regime is the primary cause of losing streaks.

The session structure, HTF bias, and premium/discount filters are kept unchanged
because the backtest data proved they are the highest-leverage filters in the system.

---

## CRITICAL: Do NOT modify any existing engine files

- `engine_v4.js` through `engine_v8.js` → READ ONLY
- Create `engine_v9.js` as a completely new file (not a copy of v8)
- Add v9 as the fifth column in `backtest_real.js`
- Report: `PatternScout-RealData-Report-v9.html`

---

## Core Architecture

### What stays from previous versions

```
✓ Kill zones (session timing) — proven highest-leverage filter
✓ HTF bias (H4 EMA20 vs EMA50) — from v6
✓ Premium/discount gating (SwingTracker) — from v6  
✓ PropTP model (50% @ 1R, 30% @ 1.5R, 20% @ 2R, BE after TP1) — from v5
✓ Asset-specific parameters (per-asset thresholds) — from v6
```

### What is replaced

```
✗ Order Block detection (last candle before displacement)
  → replaced by: Volume Profile POC/VAL/VAH zones

✗ FVG detection (gap requiring displacement candle)
  → replaced by: Clean imbalance (any gap > 0.5×ATR, no displacement rule)

✗ Confluence scoring (A/A+/B/C/D point system)
  → replaced by: 5 binary conditions — ALL must pass or no trade

✗ ChoCH detection
  → replaced by: Wyckoff spring/upthrust at range extremes
```

### What is added

```
+ ADX regime classifier (trending / ranging / transition)
+ Wyckoff phase detection (accumulation / markup / distribution / markdown)
+ Volume Profile calculation from OHLCV data (no external data needed)
+ Ranging mode: mean reversion to POC instead of trend-following
+ Transition mode: no trade (explicit sit-on-hands state)
```

---

## Part 1 — engine_v9.js

### 1a. Volume Profile (calculated from raw OHLCV)

Since tick data is not available, use price distribution across candle ranges
as a proxy for volume at price. This is the "time at price" approximation
used by most retail volume profile tools.

```javascript
/**
 * calculateVolumeProfile()
 * Builds a volume-at-price histogram from OHLCV candles.
 * Returns POC, VAH, VAL for the given lookback period.
 *
 * Method: distribute each candle's volume linearly across its high-low range
 * using N_BINS buckets. Sum across all candles. Find the highest-volume bucket (POC).
 * VAH = upper edge of the 70% volume area above POC.
 * VAL = lower edge of the 70% volume area below POC.
 */
function calculateVolumeProfile(candles, lookback = 100, nBins = 100) {
  if (candles.length < lookback) return null;
  const slice = candles.slice(-lookback);

  const low  = Math.min(...slice.map(c => c.low));
  const high = Math.max(...slice.map(c => c.high));
  if (high <= low) return null;

  const binSize = (high - low) / nBins;
  const bins = new Array(nBins).fill(0);

  for (const c of slice) {
    const vol     = c.volume || 1000;
    const cLow    = Math.max(c.low, low);
    const cHigh   = Math.min(c.high, high);
    const binFrom = Math.floor((cLow  - low) / binSize);
    const binTo   = Math.ceil((cHigh  - low) / binSize);
    const spread  = Math.max(binTo - binFrom, 1);
    const volPerBin = vol / spread;
    for (let b = binFrom; b < binTo && b < nBins; b++) {
      bins[b] += volPerBin;
    }
  }

  // POC = bin with highest volume
  const pocBin  = bins.indexOf(Math.max(...bins));
  const pocPrice = low + (pocBin + 0.5) * binSize;

  // Value Area = bins containing 70% of total volume, expanding outward from POC
  const totalVol = bins.reduce((s, v) => s + v, 0);
  const targetVol = totalVol * 0.70;
  let   vaVol = bins[pocBin];
  let   vaLow = pocBin, vaHigh = pocBin;

  while (vaVol < targetVol) {
    const extendUp   = vaHigh + 1 < nBins   ? bins[vaHigh + 1] : -1;
    const extendDown = vaLow  - 1 >= 0       ? bins[vaLow  - 1] : -1;
    if (extendUp <= 0 && extendDown <= 0) break;
    if (extendUp >= extendDown) { vaHigh++; vaVol += bins[vaHigh]; }
    else                         { vaLow--;  vaVol += bins[vaLow];  }
  }

  return {
    poc:   pocPrice,
    vah:   low + (vaHigh + 1) * binSize,  // Value Area High
    val:   low + vaLow * binSize,          // Value Area Low
    high:  high,
    low:   low,
    bins,
    binSize,
    profileLow: low,
  };
}
```

### 1b. ADX Regime Classifier

```javascript
/**
 * classifyRegime()
 * Returns 'trending', 'ranging', or 'transition'.
 * 
 * trending:    ADX > 25 AND clear swing structure (HH+HL or LL+LH)
 * ranging:     ADX < 20 AND price oscillating within a band
 * transition:  ADX 20–25 OR mixed structure — NO TRADE
 */
function calculateADX(candles, period, idx) {
  if (idx < period * 2) return 20; // default to neutral if insufficient data
  const slice = candles.slice(idx - period * 2, idx + 1);

  let plusDM  = 0, minusDM = 0, trSum = 0;
  const trs = [], pdms = [], ndms = [];

  for (let i = 1; i < slice.length; i++) {
    const c = slice[i], p = slice[i-1];
    const upMove   = c.high - p.high;
    const downMove = p.low  - c.low;
    const tr = Math.max(c.high - c.low,
                        Math.abs(c.high - p.close),
                        Math.abs(c.low  - p.close));
    trs.push(tr);
    pdms.push(upMove > downMove && upMove > 0 ? upMove : 0);
    ndms.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  // Smoothed over period
  const smooth = (arr) => {
    let s = arr.slice(0, period).reduce((a, b) => a + b, 0);
    const out = [s];
    for (let i = period; i < arr.length; i++) {
      s = s - s / period + arr[i];
      out.push(s);
    }
    return out;
  };

  const sTR  = smooth(trs);
  const sPDM = smooth(pdms);
  const sNDM = smooth(ndms);

  const dxArr = [];
  for (let i = 0; i < sTR.length; i++) {
    if (sTR[i] === 0) { dxArr.push(0); continue; }
    const pdi  = (sPDM[i] / sTR[i]) * 100;
    const ndi  = (sNDM[i] / sTR[i]) * 100;
    const diff = Math.abs(pdi - ndi);
    const sum  = pdi + ndi;
    dxArr.push(sum === 0 ? 0 : (diff / sum) * 100);
  }

  // ADX = smoothed DX
  const adx = dxArr.slice(-period).reduce((a, b) => a + b, 0) / period;
  return adx;
}

function detectSwingStructure(candles, idx, lookback = 20) {
  const slice = candles.slice(Math.max(0, idx - lookback), idx + 1);
  if (slice.length < 4) return 'neutral';

  // Find last 3 swing highs and lows
  const swingHighs = [], swingLows = [];
  for (let i = 2; i < slice.length - 1; i++) {
    if (slice[i].high > slice[i-1].high && slice[i].high > slice[i+1]?.high)
      swingHighs.push(slice[i].high);
    if (slice[i].low < slice[i-1].low && slice[i].low < slice[i+1]?.low)
      swingLows.push(slice[i].low);
  }

  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const hhhl = swingHighs[swingHighs.length-1] > swingHighs[swingHighs.length-2] &&
                 swingLows[swingLows.length-1]   > swingLows[swingLows.length-2];
    const llhl = swingHighs[swingHighs.length-1] < swingHighs[swingHighs.length-2] &&
                 swingLows[swingLows.length-1]   < swingLows[swingLows.length-2];
    if (hhhl) return 'uptrend';
    if (llhl) return 'downtrend';
  }
  return 'mixed';
}

function classifyRegime(candles, idx, lookback = 30) {
  const adx       = calculateADX(candles, 14, idx);
  const structure = detectSwingStructure(candles, idx, lookback);

  if (adx > 25 && (structure === 'uptrend' || structure === 'downtrend'))
    return { regime: 'trending',    adx, structure };
  if (adx < 20)
    return { regime: 'ranging',     adx, structure };
  return   { regime: 'transition',  adx, structure };
}
```

### 1c. Wyckoff Phase Detector

```javascript
/**
 * detectWyckoff()
 * Simplified Wyckoff phase detection using price range and volume.
 *
 * Accumulation:  price in lower quarter of 100-bar range + declining volume
 * Distribution:  price in upper quarter of 100-bar range + declining volume
 * Markup:        price above 100-bar midpoint + rising + trending structure
 * Markdown:      price below 100-bar midpoint + falling + trending structure
 * Undefined:     everything else
 */
function detectWyckoff(candles, idx, lookback = 100) {
  if (idx < lookback) return { phase: 'undefined', confidence: 0 };

  const slice  = candles.slice(idx - lookback, idx + 1);
  const highs  = slice.map(c => c.high);
  const lows   = slice.map(c => c.low);
  const rangeH = Math.max(...highs);
  const rangeL = Math.min(...lows);
  const range  = rangeH - rangeL;
  if (range === 0) return { phase: 'undefined', confidence: 0 };

  const current   = candles[idx].close;
  const position  = (current - rangeL) / range; // 0=bottom, 1=top
  const midpoint  = 0.5;

  // Volume trend: compare last 20 bars vs 20 bars before that
  const vol20  = slice.slice(-20).reduce((s,c)=>s+(c.volume||1000),0)/20;
  const vol40  = slice.slice(-40,-20).reduce((s,c)=>s+(c.volume||1000),0)/20;
  const volRising  = vol20 > vol40 * 1.1;
  const volFalling = vol20 < vol40 * 0.9;

  // Price direction (last 10 bars)
  const rising  = candles[idx].close > candles[Math.max(0,idx-10)].close;
  const falling = candles[idx].close < candles[Math.max(0,idx-10)].close;

  // Structure check
  const structure = detectSwingStructure(candles, idx, 30);

  // Wyckoff phases
  if (position < 0.25 && volFalling && !falling)
    return { phase: 'accumulation', confidence: 80,
             note: 'Price at lows, volume drying up — potential spring setup' };

  if (position > 0.75 && volFalling && !rising)
    return { phase: 'distribution', confidence: 80,
             note: 'Price at highs, volume drying up — potential upthrust setup' };

  if (position > midpoint && rising && structure === 'uptrend')
    return { phase: 'markup', confidence: 75,
             note: 'Bullish markup phase — trend following preferred' };

  if (position < midpoint && falling && structure === 'downtrend')
    return { phase: 'markdown', confidence: 75,
             note: 'Bearish markdown phase — trend following preferred' };

  return { phase: 'undefined', confidence: 40, note: 'No clear Wyckoff structure' };
}
```

### 1d. Clean Imbalance Detection (replaces FVG)

```javascript
/**
 * detectImbalance()
 * A price gap where no trading occurred.
 * Simpler than FVG — no displacement requirement.
 * Just: is there a gap > 0.5×ATR between candle[i+2].high and candle[i].low?
 */
function detectImbalances(candles, idx, atr) {
  const imbalances = [];
  const lookback   = Math.min(20, idx);

  for (let i = idx - lookback; i <= idx - 2; i++) {
    if (i < 0) continue;
    const c0 = candles[i], c2 = candles[i+2];

    // Bullish imbalance (gap up)
    if (c0.low > c2.high && (c0.low - c2.high) > atr * 0.5) {
      imbalances.push({
        dir:    'BUY',
        high:   c0.low,
        low:    c2.high,
        mid:    (c0.low + c2.high) / 2,
        age:    idx - i,
        filled: false
      });
    }

    // Bearish imbalance (gap down)
    if (c2.low > c0.high && (c2.low - c0.high) > atr * 0.5) {
      imbalances.push({
        dir:    'SELL',
        high:   c2.low,
        low:    c0.high,
        mid:    (c2.low + c0.high) / 2,
        age:    idx - i,
        filled: false
      });
    }
  }

  // Mark filled imbalances (price has traded through mid)
  for (const imb of imbalances) {
    const recentLow  = Math.min(...candles.slice(imb.age > 0 ? idx-imb.age : 0, idx+1).map(c=>c.low));
    const recentHigh = Math.max(...candles.slice(imb.age > 0 ? idx-imb.age : 0, idx+1).map(c=>c.high));
    if (imb.dir === 'BUY'  && recentLow  <= imb.mid) imb.filled = true;
    if (imb.dir === 'SELL' && recentHigh >= imb.mid) imb.filled = true;
  }

  return imbalances.filter(imb => !imb.filled);
}
```

### 1e. The 5 Binary Conditions

```javascript
/**
 * checkAllConditions()
 * Returns { pass: bool, conditions: {...}, failedAt: string }
 * ALL 5 must be true for a trade signal to fire.
 * No partial credit. No scoring.
 */
function checkAllConditions({
  dir,           // 'BUY' or 'SELL'
  htfBias,       // 'bull', 'bear', 'range'
  inKillZone,    // bool
  regime,        // 'trending', 'ranging', 'transition'
  structure,     // 'uptrend', 'downtrend', 'mixed'
  profile,       // Volume Profile object { poc, vah, val }
  imbalances,    // array of unfilled imbalances
  currentPrice,  // current close
  atr,           // current ATR
  swings,        // SwingTracker (premium/discount)
  assetType,     // 'prop' or 'crypto'
  wyckoff,       // Wyckoff phase object
}) {
  const conds = {};

  // ── Condition 1: HTF Bias ─────────────────────────────────────────────────
  conds.htfBias = (dir === 'BUY'  && htfBias === 'bull') ||
                  (dir === 'SELL' && htfBias === 'bear') ||
                  (assetType === 'crypto' && htfBias !== (dir==='BUY'?'bear':'bull'));
  // Crypto: allow range bias, but reject directly opposite

  // ── Condition 2: Kill Zone ────────────────────────────────────────────────
  conds.killZone = inKillZone;

  // ── Condition 3: Regime ───────────────────────────────────────────────────
  // Trending: need ADX+structure alignment
  // Ranging:  allow but flip to mean reversion mode (handled in scanV9)
  // Transition: always block
  conds.regime = regime !== 'transition';
  // Note: regime='ranging' is allowed but will trigger rangeMode in scanV9

  // ── Condition 4: Price at Value (Volume Profile) ──────────────────────────
  // For trending: price near POC or VAL (BUY) / VAH (SELL)
  // For ranging: price near VAL (BUY) or VAH (SELL)
  if (profile) {
    const nearPOC = Math.abs(currentPrice - profile.poc) <= atr * 0.6;
    const nearVAL = dir === 'BUY'  && Math.abs(currentPrice - profile.val) <= atr * 0.8;
    const nearVAH = dir === 'SELL' && Math.abs(currentPrice - profile.vah) <= atr * 0.8;
    const belowVAL = dir === 'BUY'  && currentPrice < profile.val + atr * 0.3;  // price in discount
    const aboveVAH = dir === 'SELL' && currentPrice > profile.vah - atr * 0.3;  // price in premium
    conds.atValue = nearPOC || nearVAL || nearVAH || belowVAL || aboveVAH;
  } else {
    // No profile: fall back to premium/discount gate from v6
    conds.atValue = (dir === 'BUY'  && swings.isDiscount(currentPrice)) ||
                    (dir === 'SELL' && swings.isPremium(currentPrice));
  }

  // ── Condition 5: Imbalance Present ───────────────────────────────────────
  // An unfilled price gap within 1×ATR of current price
  const nearImbalance = imbalances.some(imb =>
    imb.dir === dir && Math.abs(currentPrice - imb.mid) <= atr * 1.0
  );
  // Also allow: Wyckoff spring (accumulation, BUY) or upthrust (distribution, SELL)
  const wyckoffConfirm =
    (dir === 'BUY'  && wyckoff.phase === 'accumulation') ||
    (dir === 'SELL' && wyckoff.phase === 'distribution');
  conds.imbalance = nearImbalance || wyckoffConfirm;

  // ── All pass? ─────────────────────────────────────────────────────────────
  const failed = Object.entries(conds).find(([k,v]) => !v);
  return {
    pass:       !failed,
    conditions: conds,
    failedAt:   failed ? failed[0] : null,
    regimeMode: regime === 'ranging' ? 'rangeReversion' : 'trendFollowing',
  };
}
```

### 1f. Main `scanV9()` function

```javascript
function scanV9(candles, assetClass, minGrade, swings, zones, asset, h1Candles = []) {
  const signals = [];
  if (candles.length < 120) return signals;

  const idx    = candles.length - 2; // last closed bar
  const c      = candles[idx];
  const atr    = calcATR(candles, 14, idx);
  if (atr <= 0) return signals;

  // ── Structural analysis ───────────────────────────────────────────────────
  swings.update(candles, idx);

  const { regime, adx, structure } = classifyRegime(candles, idx, 30);
  if (regime === 'transition') return signals; // explicit no-trade zone

  const htfBias     = getHTFBias(candles, idx, h1Candles);         // from v6
  const inKillZone  = isInKillZone_v6(c, assetClass, asset);       // from v6
  if (assetClass !== 'crypto' && !inKillZone) return signals;

  const profile     = calculateVolumeProfile(candles, 96, 120);    // ~2 trading days of M5
  const imbalances  = detectImbalances(candles, idx, atr);
  const wyckoff     = detectWyckoff(candles, idx, 100);

  // ── Determine trade direction ─────────────────────────────────────────────
  // In trending regime: direction = HTF bias
  // In ranging regime: fade the extreme (buy VAL, sell VAH)
  const directions = [];

  if (regime === 'trending') {
    if (htfBias === 'bull' && swings.isDiscount(c.close)) directions.push('BUY');
    if (htfBias === 'bear' && swings.isPremium(c.close))  directions.push('SELL');
  } else if (regime === 'ranging' && profile) {
    // Range mean reversion — fade extremes
    if (c.close <= profile.val + atr * 0.3) directions.push('BUY');   // at/below VAL
    if (c.close >= profile.vah - atr * 0.3) directions.push('SELL');  // at/above VAH
  }

  for (const dir of directions) {
    const check = checkAllConditions({
      dir, htfBias, inKillZone, regime, structure, profile,
      imbalances, currentPrice: c.close, atr, swings,
      assetType: assetClass, wyckoff
    });

    if (!check.pass) continue;

    // ── Entry / SL construction ───────────────────────────────────────────
    let entry, sl;

    if (check.regimeMode === 'rangeReversion') {
      // Range mode: enter at VAL/VAH, SL beyond range extreme
      entry = c.close;
      sl    = dir === 'BUY'
        ? profile.val - atr * 0.5   // SL below Value Area Low
        : profile.vah + atr * 0.5;  // SL above Value Area High
    } else {
      // Trend mode: enter at close, SL at swing low/high
      entry = c.close;
      const slRaw = dir === 'BUY'
        ? Math.min(...candles.slice(Math.max(0, idx-3), idx+1).map(c=>c.low)) - atr * 0.1
        : Math.max(...candles.slice(Math.max(0, idx-3), idx+1).map(c=>c.high)) + atr * 0.1;
      sl = slRaw;
    }

    const risk = Math.abs(entry - sl);
    if (risk <= 0 || risk / entry > 0.15) continue;

    // ── TPs ───────────────────────────────────────────────────────────────
    let tp1, tp2, tp3;
    if (check.regimeMode === 'rangeReversion') {
      // Range mode: single target = POC (full close, no partials)
      tp1 = profile.poc;
      tp2 = profile.poc;
      tp3 = dir === 'BUY'
        ? profile.poc + (profile.poc - entry) * 0.2  // slight extension beyond POC
        : profile.poc - (entry - profile.poc) * 0.2;
    } else {
      // Trend mode: PropTP model (1R, 1.5R, 2R)
      tp1 = dir === 'BUY' ? entry + risk     : entry - risk;
      tp2 = dir === 'BUY' ? entry + risk*1.5 : entry - risk*1.5;
      tp3 = dir === 'BUY' ? entry + risk*2   : entry - risk*2;
    }

    signals.push({
      dir, entry, sl, tp1, tp2, tp3, risk,
      grade:      'A',  // v9 has no grading — all signals passed 5 conditions
      score:      100,
      patterns:   [`RegimeMode:${check.regimeMode}`, `Wyckoff:${wyckoff.phase}`, `ADX:${adx.toFixed(0)}`],
      bar:        idx,
      regime,
      adx,
      wyckoffPhase:  wyckoff.phase,
      htfBias,
      conditions:    check.conditions,
      regimeMode:    check.regimeMode,
      profilePOC:    profile?.poc,
      version:       'v9'
    });
    break; // one signal per scan
  }

  return signals;
}

module.exports = { scanV9, calculateVolumeProfile, classifyRegime, detectWyckoff,
                   detectImbalances, checkAllConditions, calculateADX };
```

---

## Part 2 — backtest_real.js: add v9 as 5th engine

### 2a. Import v9

```javascript
const { scanV9 } = require('./engine_v9');
// v9 reuses SwingTracker and ZoneTracker from v6
const { SwingTracker: SwingTrackerV9, ZoneTracker: ZoneTrackerV9 } = require('./engine_v6');
```

### 2b. Run v9 in `runAsset()`

```javascript
const sw9 = new SwingTrackerV9(), zo9 = new ZoneTrackerV9();
const trades9 = []; let last9 = -20;

for (let i = MIN_WINDOW; i < m5.length - 2; i++) {
  if (i - last9 < 6) continue;
  const w    = m5.slice(0, i + 1);
  const sigs = scanV9(w, assetType, minGrade, sw9, zo9, asset, h1);
  if (sigs.length && sigs[0].bar === w.length - 2) {
    trades9.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
    last9 = i;
  }
}
```

### 2c. Trade simulator update for range mode

The current simulator uses PropTP (50/30/20). For v9 range mode signals,
the full position closes at TP1 (which = POC). Update `simulateTrade()`:

```javascript
function simulateTrade(signal, candles, startBar) {
  const { dir, entry, sl, tp1, tp2, tp3, risk, regimeMode } = signal;

  // Range mode: 100% close at TP1 (POC), no BE move
  if (regimeMode === 'rangeReversion') {
    for (let i = startBar + 1; i < candles.length; i++) {
      const c = candles[i];
      if ((dir==='BUY'&&c.low<=sl)||(dir==='SELL'&&c.high>=sl))
        return { rMultiple: -1, outcome: 'sl', maxMAE: 1, isWin: false };
      if ((dir==='BUY'&&c.high>=tp1)||(dir==='SELL'&&c.low<=tp1)) {
        const r = Math.abs(tp1 - entry) / risk;
        return { rMultiple: r, outcome: 'poc_exit', maxMAE: 0, isWin: true };
      }
      if (i - startBar > 72) {
        const pnl = dir==='BUY' ? (c.close-entry)/risk : (entry-c.close)/risk;
        return { rMultiple: pnl, outcome: 'timeout', maxMAE: 0, isWin: pnl > 0 };
      }
    }
  }

  // Trend mode: existing PropTP logic (unchanged)
  // ... existing code ...
}
```

---

## Part 3 — Report: 5-Way Comparison + Demo Selection

Report file: `PatternScout-RealData-Report-v9.html`

### 3a. Standard 5-way table (v4/v5/v6/v8/v9)

Note: v7 was a failed experiment (insufficient 1m data). Skip v7 in the final report,
include v8 only if M1 data is available. Always show v9.

### 3b. v9-specific columns

Add to the per-asset table:
- `v9 RegimePct` — % of v9 signals in trend mode vs range mode
- `v9 WyckoffPct` — % with confirmed Wyckoff phase
- `v9 CondFail` — most common failed condition (which gate blocked the most signals)

Format these as a v9 detail section below the main table:

```html
<div class="v9-detail">
  <div class="regime-bar">
    <span>TRENDING</span> <div class="bar" style="width: {trendPct}%"></div> {trendPct}%
    <span>RANGING</span>  <div class="bar" style="width: {rangePct}%"></div> {rangePct}%
    <span>BLOCKED</span>  <div class="bar" style="width: {transPct}%"></div> {transPct}%
  </div>
  Most common gate failure: {mostFailedCondition}
</div>
```

### 3c. Demo Selection Scorecard

**This is the most important section of the report.**

After all 5 engines are compared, add a final section:
`"Demo Account Recommendations"` that automatically scores every asset
and recommends the top candidates.

Scoring rubric (out of 100):

```javascript
function scoreDemoCandidate(asset, v9metrics, assetMeta) {
  if (!v9metrics || v9metrics.trades < 10) return { score: 0, reason: 'insufficient trades' };

  let score = 0;
  const reasons = [];

  // PF: highest weight (40 points)
  if      (v9metrics.pf >= 2.0) { score += 40; reasons.push('PF ≥ 2.0 ✓✓'); }
  else if (v9metrics.pf >= 1.6) { score += 30; reasons.push('PF ≥ 1.6 ✓'); }
  else if (v9metrics.pf >= 1.3) { score += 18; reasons.push('PF ≥ 1.3'); }
  else if (v9metrics.pf >= 1.1) { score += 8;  reasons.push('PF ≥ 1.1 (marginal)'); }
  else                           { return { score: 0, reason: 'PF < 1.1 — not viable' }; }

  // MaxDD: prop-firm safety (25 points)
  if      (v9metrics.maxDD <= 4)  { score += 25; reasons.push('DD ≤ 4% ✓✓ (prop safe)'); }
  else if (v9metrics.maxDD <= 7)  { score += 18; reasons.push('DD ≤ 7% ✓'); }
  else if (v9metrics.maxDD <= 10) { score += 8;  reasons.push('DD ≤ 10% (borderline)'); }
  else                             { score -= 10; reasons.push('DD > 10% ✗'); }

  // WR: consistency (20 points)
  if      (v9metrics.wr >= 60) { score += 20; reasons.push('WR ≥ 60% ✓✓'); }
  else if (v9metrics.wr >= 55) { score += 14; reasons.push('WR ≥ 55% ✓'); }
  else if (v9metrics.wr >= 50) { score += 8;  reasons.push('WR ≥ 50%'); }
  else                          { score += 0;  reasons.push('WR < 50% (below breakeven)'); }

  // Trade frequency: prop challenge requires activity (10 points)
  // Approximate monthly from total trades and data window
  const monthlyTrades = v9metrics.trades / 3; // ~3 months of data
  if      (monthlyTrades >= 30) { score += 10; reasons.push(`~${monthlyTrades.toFixed(0)}/mo ✓`); }
  else if (monthlyTrades >= 15) { score += 6;  reasons.push(`~${monthlyTrades.toFixed(0)}/mo`); }
  else                           { score += 2;  reasons.push(`~${monthlyTrades.toFixed(0)}/mo (low freq)`); }

  // Sharpe: risk-adjusted return (5 points)
  if (v9metrics.sharpe >= 2)  score += 5;
  else if (v9metrics.sharpe >= 1) score += 3;

  // Penalties
  if (v9metrics.maxConsecLoss >= 8) { score -= 10; reasons.push('MaxCL ≥ 8 ✗'); }
  if (v9metrics.trades < 20)        { score -= 5;  reasons.push('Low sample size'); }

  return {
    score: Math.max(0, score),
    pf:    v9metrics.pf,
    dd:    v9metrics.maxDD,
    wr:    v9metrics.wr,
    trades: v9metrics.trades,
    monthly: monthlyTrades.toFixed(0),
    sharpe:  v9metrics.sharpe,
    reasons,
    recommend: score >= 60 ? 'STRONG BUY' : score >= 40 ? 'CONSIDER' : 'PASS',
  };
}
```

### 3d. Demo Recommendation Table

```html
<!-- Final section of the report -->
<div class="demo-section">
  <h2>Demo Account Candidates</h2>
  <p>Ranked by composite score. Top 3 prop + top 2 crypto recommended.</p>
  <table>
    <thead>
      <tr>
        <th>Rank</th><th>Asset</th><th>Type</th>
        <th>Score /100</th><th>v9 PF</th><th>v9 WR</th>
        <th>v9 MaxDD</th><th>~Monthly Trades</th><th>Sharpe</th>
        <th>Verdict</th><th>Key Reasons</th>
      </tr>
    </thead>
    <tbody>
      <!-- sorted by score descending, prop and crypto separated -->
    </tbody>
  </table>

  <div class="recommendation-box">
    <h3>Recommended Demo Setup</h3>
    <!-- Auto-generated based on scores: -->
    <!-- "Trade [asset1] and [asset2] on prop account. -->
    <!--  Trade [asset3] on crypto account." -->
    <!-- Include: optimal timeframe, session window, -->
    <!--          risk per trade, max daily trades -->
  </div>
</div>
```

---

## Part 4 — `Signals_v9.mqh` (MetaTrader 5)

Create `Signals_v9.mqh` implementing the same 5-condition system for MT5.

Key MQL5 implementations needed:

### Volume Profile in MQL5
```mql5
struct VolumeProfile {
  double poc;  // Point of Control
  double vah;  // Value Area High (70%)
  double val;  // Value Area Low (70%)
  double high, low;
};

VolumeProfile CalculateVolumeProfile(string sym, ENUM_TIMEFRAMES tf,
                                      int lookback=96, int nBins=100) {
  // Copy lookback bars
  double H[], L[], C[]; long V[];
  CopyHigh(sym,tf,1,lookback,H);
  CopyLow(sym,tf,1,lookback,L);
  CopyClose(sym,tf,1,lookback,C);
  CopyTickVolume(sym,tf,1,lookback,V);
  // ... same algorithm as JS version ...
}
```

### ADX (use built-in iADX)
```mql5
double GetADX(string sym, ENUM_TIMEFRAMES tf, int period, int shift=1) {
  int h = iADX(sym, tf, period);
  double buf[1];
  CopyBuffer(h, 0, shift, 1, buf);
  IndicatorRelease(h);
  return buf[0];
}

string ClassifyRegime(string sym, ENUM_TIMEFRAMES tf) {
  double adx = GetADX(sym, tf, 14, 1);
  if (adx > 25) return "trending";
  if (adx < 20) return "ranging";
  return "transition";
}
```

### 5 Conditions in MQL5
```mql5
bool CheckAllConditions_v9(string sym, ENUM_TIMEFRAMES tf,
                            int dir,  // 1=buy, -1=sell
                            const MarketProfile &prof,
                            const VolumeProfile &vp,
                            const SwingTracker_v5 &swings) {
  // 1. HTF bias
  string htf = GetHTFBias_v6(sym, tf);
  if (dir==1 && htf=="bear") return false;
  if (dir==-1 && htf=="bull") return false;

  // 2. Kill zone
  if (!IsInKillZone_v6(prof, tf)) return false;

  // 3. Regime
  string regime = ClassifyRegime(sym, tf);
  if (regime == "transition") return false;

  // 4. Price at value
  double price = iClose(sym, tf, 1);
  double atr   = GetATR_v5(sym, tf, 14, 1);
  bool atValue = MathAbs(price-vp.poc) <= atr*0.6
              || (dir==1  && price <= vp.val + atr*0.8)
              || (dir==-1 && price >= vp.vah - atr*0.8);
  if (!atValue) return false;

  // 5. Imbalance near price (simplified: check for recent FVG within 1×ATR)
  // ... (reuse FVG detection from Signals_v6.mqh) ...

  return true;
}
```

---

## File Structure

```
v5/
  js/
    engine_v4.js    ← READ ONLY
    engine_v5.js    ← READ ONLY
    engine_v6.js    ← READ ONLY
    engine_v7.js    ← READ ONLY
    engine_v8.js    ← READ ONLY
    engine_v9.js    ← CREATE (Volume Profile + Regime + 5 conditions)
    backtest_real.js ← MODIFY (add v9, update report with demo scorecard)
  mql5/
    Signals_v9.mqh  ← CREATE
    PatternScoutEA.mq5 ← MODIFY (add v9 mode input)
```

Data: use existing `*_M5.csv` and `*_H1.csv` files. No new data needed.

---

## Success Criteria

### Minimum signal volume (reliability gate)
- All prop assets: v9 trades ≥ 15 over data window before judging PF
- Crypto: v9 trades ≥ 100

### Performance targets

| Asset | v9 PF Target | v9 MaxDD Target | Notes |
|---|---|---|---|
| GBPJPY | ≥ 1.5 | ≤ 6% | Strongest ICT cross — should benefit from Volume Profile |
| XAUUSD | ≥ 1.4 | ≤ 7% | Was best v6 improvement; Wyckoff + VP should add more |
| NQ | ≥ 1.4 | ≤ 4% | Low DD already in v6; regime filter should maintain |
| EURUSD | ≥ 1.2 | ≤ 12% | Range mode should help — EURUSD ranged for months |
| WIFUSDT | ≥ 1.6 | ≤ 10% | Best crypto across all versions |
| JUPUSDT | ≥ 1.5 | ≤ 10% | |
| Prop avg | ≥ 1.35 | ≤ 7% | Must beat v6 avg (1.16) |
| Crypto avg | ≥ 1.40 | ≤ 12% | Must match or beat v6 avg (1.35) |

### Demo scorecard must auto-select and output
- Top 3 prop assets with score ≥ 40 (or fewer if fewer qualify)
- Top 2 crypto assets with score ≥ 40
- Per-asset demo setup: timeframe, session, risk%, max trades/day
- One paragraph "start here" recommendation for prop firm challenge

### Regime distribution check
For the system to be valid:
- At least 30% of bars must be classified as `trending` per prop asset
- At least 15% must be `ranging` (confirming range mode has opportunities)
- If an asset shows > 70% `transition` — the ADX thresholds need tuning for that asset
