# PatternScout v9 — Targeted Tuning (Fix in Place)

## Critical Instruction

Do NOT create a new engine version. Fix `engine_v9.js` directly.
The architecture is correct. Five specific parameter bugs are causing the failures.
After each fix, re-run `node backtest_real.js` and verify the fix before moving on.

---

## What the v9 report actually showed

### Prop assets: 0 signals despite regime bars being classified correctly

GBPJPY showed 32.2% trending bars, 35.4% ranging bars — but produced 0 v9 signals.
Most common gate failure: `regime`.

This reveals that bars ARE correctly classified as trending/ranging, but the
`directions` array in `scanV9()` is generating zero candidates. Specifically:

The current direction logic:
```javascript
if (regime === 'trending') {
  if (htfBias === 'bull' && swings.isDiscount(c.close)) directions.push('BUY');
  if (htfBias === 'bear' && swings.isPremium(c.close))  directions.push('SELL');
}
```

When `htfBias === 'range'`, neither condition triggers → zero directions → zero signals.
The `checkAllConditions()` function is never even called, so "regime" shows as the
reported gate failure even though regime passed — it's actually the direction
generation that's empty.

This happens constantly because the H4 bias proxy (EMA on M5 candles) returns
'range' frequently for forex majors that are slow-moving between sessions.

### Crypto: wrong ADX thresholds + too-short volume profile window

WIFUSDT: 58.1% of bars classified as 'transition'. For a coin that moved
+300% and -70% in the data window, ADX > 25 should fire constantly.
The 20/25 thresholds are calibrated for slow-moving forex. Crypto needs 15/20.

BTCUSD: SL rate jumped from 47% (v6) to 84% (v9). This means the `atValue`
condition is firing at the WRONG levels. The volume profile lookback is 96 M5 bars
= 8 hours. BTC's POC on an 8-hour window is nearly meaningless — it's just
wherever the last consolidation happened. Need 24 hours minimum (288 M5 bars).

XAGUSD/XAUUSD: gate failure = `killZone`. Kill zones should not apply to metals
during overnight hours — metals trade 23 hours/day and have legitimate setups
in the London pre-market. The current kill zone window for metals is too restrictive.

---

## Fix 1 — Direction generation when HTF bias is 'range'

**File**: `engine_v9.js` → `scanV9()` direction logic

**Change**:
```javascript
// REPLACE the existing direction generation block with:

if (regime === 'trending') {
  if (htfBias === 'bull' || htfBias === 'range') {
    // Allow BUY if in discount, regardless of whether HTF is range
    // When HTF is range, local structure determines direction
    if (swings.isDiscount(c.close) && structure !== 'downtrend') directions.push('BUY');
  }
  if (htfBias === 'bear' || htfBias === 'range') {
    if (swings.isPremium(c.close) && structure !== 'uptrend') directions.push('SELL');
  }
} else if (regime === 'ranging' && profile) {
  // Range mode: always generate both directions, conditions will filter
  if (c.close <= profile.val + atr * 0.5) directions.push('BUY');
  if (c.close >= profile.vah - atr * 0.5) directions.push('SELL');
}
```

**Also update Condition 1 (HTF bias) in `checkAllConditions()`**:
```javascript
// REPLACE:
conds.htfBias = (dir === 'BUY'  && htfBias === 'bull') ||
                (dir === 'SELL' && htfBias === 'bear') ||
                (assetType === 'crypto' && htfBias !== (dir==='BUY'?'bear':'bull'));

// WITH:
conds.htfBias = (() => {
  if (assetType === 'crypto') {
    // Crypto: block only directly opposite bias
    return htfBias !== (dir === 'BUY' ? 'bear' : 'bull');
  }
  if (regime === 'ranging') {
    // In range mode: HTF bias doesn't matter — we're fading extremes
    return true;
  }
  // Trending mode: allow aligned OR range HTF bias
  return htfBias === (dir === 'BUY' ? 'bull' : 'bear') || htfBias === 'range';
})();
```

**Verify**: After this fix, run `node backtest_real.js` for GBPJPY only.
Trade count should rise from 0 to at least 20+.

---

## Fix 2 — Per-asset ADX thresholds

**File**: `engine_v9.js` → `classifyRegime()`

**Change**: Add an asset parameter and use asset-specific ADX thresholds:

```javascript
// REPLACE classifyRegime() with:
function classifyRegime(candles, idx, lookback = 30, asset = '') {
  const adx       = calculateADX(candles, 14, idx);
  const structure = detectSwingStructure(candles, idx, lookback);

  // Asset-specific ADX thresholds
  // Crypto: lower thresholds (fast-moving, consolidates within trends)
  // Indices: standard thresholds
  // Forex/Metals: slightly lower (slower velocity)
  const thresholds = (() => {
    const cryptoAssets = ['SOLUSDT','ETHUSDT','BTCUSD','WIFUSDT','JUPUSDT'];
    const indexAssets  = ['ES','NQ','DAX','UK100'];
    if (cryptoAssets.includes(asset)) return { trending: 18, ranging: 13 };
    if (indexAssets.includes(asset))  return { trending: 25, ranging: 18 };
    return { trending: 20, ranging: 15 }; // forex, metals
  })();

  if (adx > thresholds.trending && (structure === 'uptrend' || structure === 'downtrend'))
    return { regime: 'trending',   adx, structure };
  if (adx < thresholds.ranging)
    return { regime: 'ranging',    adx, structure };
  return   { regime: 'transition', adx, structure };
}
```

Update all calls to `classifyRegime()` in `scanV9()` to pass the `asset` parameter:
```javascript
const { regime, adx, structure } = classifyRegime(candles, idx, 30, asset);
```

**Verify**: WIFUSDT transition% should drop from 58% to under 35%.

---

## Fix 3 — Per-asset volume profile lookback

**File**: `engine_v9.js` → `scanV9()` where `calculateVolumeProfile()` is called

**Change**:
```javascript
// REPLACE the single profile calculation with asset-aware lookback:

const vpLookback = (() => {
  const cryptoAssets = ['SOLUSDT','ETHUSDT','BTCUSD','WIFUSDT','JUPUSDT'];
  const indexAssets  = ['ES','NQ'];
  if (cryptoAssets.includes(asset)) return 288;  // 24 hours of M5 = full session profile
  if (indexAssets.includes(asset))  return 78;   // 6.5 RTH hours = one full trading day
  return 120;  // ~10 hours for forex/metals (London + NY sessions)
})();

const profile = calculateVolumeProfile(candles, vpLookback, 150);
```

**Also widen the atValue tolerance by asset type**:
```javascript
// In checkAllConditions(), replace the atValue block with:

if (profile) {
  // Tolerance: crypto needs wider range because crypto POC is less precise
  const tol = assetType === 'crypto' ? 1.2 : 0.6;
  const nearPOC  = Math.abs(currentPrice - profile.poc) <= atr * tol;
  const nearVAL  = dir === 'BUY'  && Math.abs(currentPrice - profile.val) <= atr * (tol + 0.3);
  const nearVAH  = dir === 'SELL' && Math.abs(currentPrice - profile.vah) <= atr * (tol + 0.3);
  const inDisc   = dir === 'BUY'  && currentPrice < profile.val + atr * 0.5;
  const inPrem   = dir === 'SELL' && currentPrice > profile.vah - atr * 0.5;
  conds.atValue  = nearPOC || nearVAL || nearVAH || inDisc || inPrem;
} else {
  conds.atValue = (dir === 'BUY'  && swings.isDiscount(currentPrice)) ||
                  (dir === 'SELL' && swings.isPremium(currentPrice));
}
```

**Verify**: BTCUSD SL% should drop from 84% toward 50–55%.

---

## Fix 4 — Kill zone: metals and crypto exemptions

**File**: `engine_v9.js` → `isInKillZone_v6()` call in `scanV9()`

Currently `isInKillZone_v6(c, assetClass, asset)` is being called for all assets.
Metals (XAUUSD, XAGUSD) are trading 23 hours/day and have valid setups during
pre-London hours. The current metals kill zone blocks too much.

**Change** — add explicit exemptions before the kill zone check in `scanV9()`:

```javascript
// REPLACE:
if (assetClass !== 'crypto' && !inKillZone) return signals;

// WITH:
const skipKillZone = assetClass === 'crypto';  // crypto never filtered by session
if (!skipKillZone && !inKillZone) return signals;
```

**And update the metals kill zone windows in `KILL_ZONES_V6`** (or wherever the
metals kill zone is defined in `engine_v9.js`):

```javascript
// For metals, expand the valid windows:
metals: [
  { start: 5,    end: 10.5 },  // Pre-London + London (5am–10:30am UTC)
  { start: 12,   end: 17   },  // NY session (12pm–5pm UTC)
  { start: 18.5, end: 21   },  // NY afternoon close (6:30pm–9pm UTC)
],
```

**Verify**: XAUUSD and XAGUSD should start generating signals.
Gate failure for XAUUSD should shift from `killZone` to `atValue` or `htfBias`.

---

## Fix 5 — Range reversion TP model: POC distance check

**File**: `engine_v9.js` → range reversion entry block in `scanV9()`

ETHUSDT showed PF 8.497 with WR 27.7% — this is the range reversion mode creating
wildly asymmetric RR. The problem: when SL = VAL ± 0.5×ATR and TP = POC,
if POC is far away, you get enormous wins (5–10R) on 27% of trades and small
losses (1R) on 73%. This is mathematically profitable but psychologically
untradeble and statistically unreliable on small samples.

Cap the range reversion RR to a maximum of 3:1. If POC is further than 3×risk away,
don't take the trade:

```javascript
// In the range reversion entry block, add a RR cap:

if (check.regimeMode === 'rangeReversion' && profile) {
  entry = c.close;
  sl    = dir === 'BUY'
    ? profile.val - atr * 0.5
    : profile.vah + atr * 0.5;

  const risk = Math.abs(entry - sl);

  // POC distance check — cap at 3:1 RR to avoid lottery-ticket trades
  const pocDist = Math.abs(entry - profile.poc);
  const rr      = risk > 0 ? pocDist / risk : 0;
  if (rr > 3.0 || rr < 0.8) continue; // skip if RR is absurd or too tight

  tp1 = profile.poc;
  tp2 = profile.poc;
  tp3 = dir === 'BUY'
    ? profile.poc + (profile.poc - entry) * 0.15
    : profile.poc - (entry - profile.poc) * 0.15;
}
```

**Verify**: ETHUSDT WR should rise above 40% and PF should normalize to 1.2–1.8 range.

---

## After all 5 fixes: run full backtest and check these targets

```
node backtest_real.js
```

### Minimum signal counts (before judging PF)
- GBPJPY:   ≥ 25 signals
- XAUUSD:   ≥ 20 signals
- WIFUSDT:  ≥ 80 signals
- BTCUSD:   ≥ 80 signals
- SOLUSDT:  ≥ 50 signals

### Performance targets after tuning
| Asset     | Target PF | Target WR | Target MaxDD | Note                             |
|-----------|-----------|-----------|--------------|----------------------------------|
| GBPJPY    | ≥ 1.3     | ≥ 52%     | ≤ 8%         | Should now generate signals      |
| XAUUSD    | ≥ 1.2     | ≥ 50%     | ≤ 8%         | Kill zone fix should unlock this |
| NQ        | ≥ 1.3     | ≥ 55%     | ≤ 4%         | Already working, maintain it     |
| SOLUSDT   | ≥ 1.3     | ≥ 50%     | ≤ 20%        | ADX fix should help              |
| WIFUSDT   | ≥ 1.4     | ≥ 50%     | ≤ 15%        | Range mode should work on WIF    |
| BTCUSD    | ≥ 1.2     | ≥ 50%     | ≤ 25%        | Wider VP lookback should fix SL  |
| ETHUSDT   | ≥ 1.3     | ≥ 42%     | ≤ 20%        | RR cap normalises the stats      |

### The demo scorecard needs ≥ 1 prop and ≥ 1 crypto above score 40
The current scorecard shows "No assets cleared the demo threshold."
After these fixes, if GBPJPY reaches PF ≥ 1.3, MaxDD ≤ 8%, ~25 monthly trades,
it will score ~55 and qualify as a CONSIDER candidate.

---

## What NOT to change

- The 5-condition binary architecture — this is correct
- The volume profile algorithm (calculateVolumeProfile) — the math is right
- The Wyckoff phase detector — it's working (100% Wyckoff-confirmed where signals fire)
- The PropTP model (50/30/20) — it's correct for trending mode
- The kill zone windows for forex (London + NY) — these are correct

---

## Quick diagnostic after each fix

Add a `--debug ASSET` flag to backtest_real.js that prints per-bar gate results
for the last 20 signal candidates for one asset. This makes it easy to see
which gate is failing without re-running the full 13-asset suite:

```javascript
// In backtest_real.js, at the top:
const DEBUG_ASSET = process.argv.find(a => a.startsWith('--debug='))?.split('=')[1];

// In runAsset(), when running v9, if asset === DEBUG_ASSET:
if (sigs.length === 0 && DEBUG_ASSET && asset === DEBUG_ASSET) {
  // Print the last rejected signal's conditions
  console.log(`[DEBUG ${asset}] bar ${i}: regime=${regime} htfBias=${htfBias} inKZ=${inKillZone}`);
}
```

Usage: `node backtest_real.js --debug=GBPJPY`
