'use strict';
// Wave-6 pre-registration: prior-COMPLETED-period (4h-bucket/Day/ISO-Week/
// Month) high-low range context for premium/discount conditioning.
// docs/superpowers/plans/2026-07-05-phase1-wave6-range-context.md
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { buildRangeLookup } = require('../ranges.js');
const emaTrend = require('../strategies/ema_trend.js');
const fvgFill = require('../strategies/fvg_fill.js');
const liqSweep = require('../strategies/liq_sweep.js');
const obRetest = require('../strategies/ob_retest.js');
const donchian = require('../strategies/donchian.js');
const { runAsset } = require('../../backtest_truth.js');

const DAY = 86400;

// ═══════════════════════════════════════════════════════════════════════
// buildRangeLookup(bars)
// ═══════════════════════════════════════════════════════════════════════
// Hand fixture (five bars, high/low chosen so D/W/M never coincide):
//   A: Mon 2026-01-05 10:00 UTC  h=200 l=180  (early Jan, its own ISO week)
//   B: Thu 2026-01-29 10:00 UTC  h=110 l=90
//   C: Fri 2026-01-30 10:00 UTC  h=120 l=95   (B,C share an ISO week: Jan26-Feb1)
//   -- weekend gap: Sat 1/31, Sun 2/1 have no bars --
//   D: Mon 2026-02-02 10:00 UTC  h=130 l=100  (new ISO week AND new month)
//   E: Tue 2026-02-03 10:00 UTC  h=140 l=105  (D,E share an ISO week)
// Expected per-period maps (hand-computed, see test bodies for the walk-back
// arithmetic that resolves each assertion):
//   day:   Jan5->{200,180}  Jan29->{110,90}  Jan30->{120,95}  Feb2->{130,100}  Feb3->{140,105}
//   week:  Jan5->{200,180}  Jan26->{120,90} (B+C merged)      Feb2->{140,100} (D+E merged)
//   month: Jan1->{200,90}  (A+B+C merged)   Feb1->{140,100} (D+E merged)
function buildFixtureBars() {
  const mk = (y, m, d, h, hi, lo) =>
    ({ time: Date.UTC(y, m, d, h, 0) / 1000, open: lo, high: hi, low: lo, close: hi });
  return [
    mk(2026, 0, 5, 10, 200, 180),   // A: Mon Jan 5
    mk(2026, 0, 29, 10, 110, 90),   // B: Thu Jan 29
    mk(2026, 0, 30, 10, 120, 95),   // C: Fri Jan 30
    mk(2026, 1, 2, 10, 130, 100),   // D: Mon Feb 2
    mk(2026, 1, 3, 10, 140, 105),   // E: Tue Feb 3
  ];
}

test('buildRangeLookup: D returns the previous completed day (no gap)', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query on Tue Feb 3 (bar E's own day) -> prior day is Mon Feb 2 (bar D), no gap.
  const t = Date.UTC(2026, 1, 3, 12, 0) / 1000;
  assert.deepStrictEqual(lk(t).D, { high: 130, low: 100 });
});

test('buildRangeLookup: D walks back across the weekend gap to Friday', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query on Mon Feb 2 (bar D's own day): Sun Feb1 and Sat Jan31 have no
  // bars, so D must walk back to Fri Jan 30 (bar C).
  const t = Date.UTC(2026, 1, 2, 12, 0) / 1000;
  assert.deepStrictEqual(lk(t).D, { high: 120, low: 95 });
});

test('buildRangeLookup: the in-progress day never contributes to D, even later the same calendar day', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query LATER on Fri Jan 30 (same day as bar C, but a later hour than
  // C's own 10:00 bar) -> must still resolve to the previous COMPLETED day
  // (Thu Jan 29, bar B), never to bar C's own in-progress day.
  const t = Date.UTC(2026, 0, 30, 20, 0) / 1000;
  assert.deepStrictEqual(lk(t).D, { high: 110, low: 90 });
});

test('buildRangeLookup: W resolves the prior ISO week - a Monday bar gets last week\'s range', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query on Mon Feb 2 (bar D, a fresh ISO week start) -> W must be the
  // PRIOR week (Jan26-Feb1), i.e. Thu(B)+Fri(C) merged - distinct from D's
  // own value ({120,95}, Friday alone) and from M's value below.
  const t = Date.UTC(2026, 1, 2, 10, 0) / 1000;
  assert.deepStrictEqual(lk(t).W, { high: 120, low: 90 });
});

test('buildRangeLookup: M resolves the prior calendar month', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query in February (bars D/E) -> M must be January's full range
  // (A+B+C merged: {200,90}) - distinct from both D and W above, proving
  // all three period types are computed independently.
  const t = Date.UTC(2026, 1, 3, 10, 0) / 1000;
  assert.deepStrictEqual(lk(t).M, { high: 200, low: 90 });
});

test('buildRangeLookup: returns null for H4/D/W/M before any completed period exists', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  // Query at the very first bar (A) - nothing precedes it.
  const t = Date.UTC(2026, 0, 5, 10, 0) / 1000;
  const r = lk(t);
  assert.strictEqual(r.H4, null);
  assert.strictEqual(r.D, null);
  assert.strictEqual(r.W, null);
  assert.strictEqual(r.M, null);
});

// H4 (spec amendment): prior completed UTC 4-hour bucket, same bucket
// convention as truth/load.js's resampleBars (bucket = floor(time/14400)).
// M15-granularity fixture spanning three 4h buckets:
//   bucket 1 [00:00,04:00): 16 M15 bars, high max 110, low min 90
//   bucket 2 [04:00,08:00): 16 M15 bars with EXTREME highs/lows (200/50)
//     that would corrupt any assertion below if the in-progress bucket
//     ever leaked into its own lookups
//   bucket 3 [08:00,12:00): 2 M15 bars
test('buildRangeLookup: H4 - middle bucket\'s bars see the first bucket\'s range; the in-progress bucket never leaks', () => {
  const B0 = Date.UTC(2026, 5, 29, 0, 0) / 1000; // Monday 00:00 UTC, 4h-aligned
  const M15 = 900;
  const bars = [];
  for (let k = 0; k < 16; k++) {           // bucket 1: flat 100, one high spike (110) + one low spike (90)
    bars.push({ time: B0 + k * M15, open: 100, high: k === 5 ? 110 : 100, low: k === 9 ? 90 : 100, close: 100 });
  }
  for (let k = 0; k < 16; k++) {           // bucket 2: extreme values
    bars.push({ time: B0 + 14400 + k * M15, open: 120, high: 200, low: 50, close: 120 });
  }
  bars.push({ time: B0 + 2 * 14400, open: 120, high: 121, low: 119, close: 120 });        // bucket 3
  bars.push({ time: B0 + 2 * 14400 + M15, open: 120, high: 121, low: 119, close: 120 });
  const lk = buildRangeLookup(bars);

  // Every query inside bucket 2 - first bar, mid, and the LAST M15 slot
  // (07:45, after all of bucket 2's own extreme bars chronologically
  // precede it) - must return bucket 1's range, never bucket 2's own
  // in-progress 200/50 extremes.
  for (const off of [0, 8 * M15, 15 * M15]) {
    assert.deepStrictEqual(lk(B0 + 14400 + off).H4, { high: 110, low: 90 },
      `query at bucket-2 offset ${off}s must see bucket 1's completed range`);
  }
  // Bucket 3 sees bucket 2's (now completed) range.
  assert.deepStrictEqual(lk(B0 + 2 * 14400).H4, { high: 200, low: 50 });
  // Inside bucket 1 there is no prior completed bucket at all.
  assert.strictEqual(lk(B0 + 5 * M15).H4, null);
});

test('buildRangeLookup: a single lookup(time) call resolves H4, D, W and M independently in one shot', () => {
  const lk = buildRangeLookup(buildFixtureBars());
  const t = Date.UTC(2026, 1, 2, 10, 0) / 1000; // Mon Feb 2 (bar D)
  const r = lk(t);
  assert.deepStrictEqual(r, {
    H4: null,                    // 5-bucket walk-back (08:00 back to Feb 1
                                 // 12:00) finds no bars - prior bar is Fri
    D: { high: 120, low: 95 },   // Friday alone
    W: { high: 120, low: 90 },   // Thu+Fri merged (prior ISO week)
    M: { high: 200, low: 90 },   // Jan A+B+C merged (prior month)
  });
});

// ═══════════════════════════════════════════════════════════════════════
// ema_trend: range param validation + BUY discount/premium gating
// ═══════════════════════════════════════════════════════════════════════
const META = { type: 'prop', minGrade: 'A' };
const ASSET = 'TESTASSET';
const T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000;
const BAR = 300;

function makeCandles(prices) {
  return prices.map((p, k) => ({
    time: T0 + k * BAR, open: p, high: p + 0.1, low: p - 0.1, close: p, volume: 1000,
  }));
}

function buildRampSeries(flatLen, rampLen, step, flatPrice = 100) {
  const flat = Array(flatLen).fill(flatPrice);
  const ramp = [];
  for (let k = 1; k <= rampLen; k++) ramp.push(flatPrice + k * step);
  return flat.concat(ramp);
}

function scanAcross(strat, candles, startI, ctx) {
  const fires = [];
  for (let i = startI; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2);
    const sigs = strat.scan(w, META, ASSET, ctx);
    if (sigs && sigs.length) fires.push({ i, dir: sigs[0].dir, bar: sigs[0].bar });
  }
  return fires;
}

test('ema_trend.create throws on an unrecognized range value', () => {
  assert.throws(() => emaTrend.create({ range: 'X' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('ema_trend.create throws on range=\'\' (explicitly empty)', () => {
  assert.throws(() => emaTrend.create({ range: '' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('ema_trend.create accepts H4/D/W/M and the unset (default null) case without throwing', () => {
  assert.doesNotThrow(() => emaTrend.create({ range: 'H4' }));
  assert.doesNotThrow(() => emaTrend.create({ range: 'D' }));
  assert.doesNotThrow(() => emaTrend.create({ range: 'W' }));
  assert.doesNotThrow(() => emaTrend.create({ range: 'M' }));
  assert.doesNotThrow(() => emaTrend.create());
  assert.doesNotThrow(() => emaTrend.create({}));
});

test('ema_trend range=D: BUY fires when close is in discount (below prior range midpoint)', () => {
  const ungated = emaTrend.create({ fast: 20, slow: 50, stopatr: 2 });
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const baseline = scanAcross(ungated, candles, 70, { regime: 'unknown', atr: 1, ranges: {} });
  assert.strictEqual(baseline.length, 1, 'sanity: the ungated cross must fire exactly once');
  assert.strictEqual(baseline[0].dir, 'BUY');
  const closeAtFire = candles[baseline[0].i].close;

  const gated = emaTrend.create({ fast: 20, slow: 50, stopatr: 2, range: 'D' });
  const discount = { high: closeAtFire + 20, low: closeAtFire - 1 }; // mid = close+9.5 -> close < mid
  const fires = scanAcross(gated, candles, 70, { regime: 'unknown', atr: 1, ranges: { D: discount } });
  assert.strictEqual(fires.length, 1, 'range=D must let the BUY through when close sits in discount');
  assert.strictEqual(fires[0].dir, 'BUY');
});

test('ema_trend range=D: the SAME BUY cross is suppressed when the prior range is shifted so close is in premium', () => {
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const ungated = emaTrend.create({ fast: 20, slow: 50, stopatr: 2 });
  const baseline = scanAcross(ungated, candles, 70, { regime: 'unknown', atr: 1, ranges: {} });
  const closeAtFire = candles[baseline[0].i].close;

  const gated = emaTrend.create({ fast: 20, slow: 50, stopatr: 2, range: 'D' });
  const premium = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid = close-10.5 -> close > mid
  const fires = scanAcross(gated, candles, 70, { regime: 'unknown', atr: 1, ranges: { D: premium } });
  assert.strictEqual(fires.length, 0, 'range=D must suppress the BUY when close sits in premium');
});

test('ema_trend range=D: no completed prior period (ctx.ranges.D missing) suppresses the signal', () => {
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const gated = emaTrend.create({ fast: 20, slow: 50, stopatr: 2, range: 'D' });
  const fires = scanAcross(gated, candles, 70, { regime: 'unknown', atr: 1, ranges: {} });
  assert.strictEqual(fires.length, 0, 'a missing ctx.ranges.D must suppress, not fire ungated');
});

// ═══════════════════════════════════════════════════════════════════════
// fvg_fill: range param validation + BUY discount/premium + SELL mirror
// ═══════════════════════════════════════════════════════════════════════
function bar(o, h, l, c) { return { open: o, high: h, low: l, close: c, volume: 1000, hour: 0, minute: 0, dow: 2 }; }
function baseline(n, o, h, l, c) { return Array.from({ length: n }, () => bar(o, h, l, c)); }
function stamp(bars) { const T = Date.UTC(2026, 0, 5, 0, 0) / 1000; bars.forEach((b, k) => { b.time = T + k * 3600; }); return bars; }

// Identical to ict_primitives.test.js's buildFvgFillBuy fixture: bull FVG
// anchored at 70, signal bar 90 retraces + reclaims -> BUY, close=102.5.
function buildFvgFillBuy() {
  const bars = baseline(92, 100.2, 100.7, 99.7, 100.2);
  bars[68] = bar(100.2, 100.7, 99.7, 100.2);
  bars[69] = bar(103, 103.5, 102.9, 103);
  bars[70] = bar(103, 103.5, 102.2, 103);
  for (let k = 71; k <= 89; k++) bars[k] = bar(103, 103.5, 102.9, 103);
  bars[90] = bar(103, 103.1, 101.9, 102.5);
  return stamp(bars);
}

// Identical to ict_primitives.test.js's buildFvgFillSell fixture (price
// mirror of buildFvgFillBuy): bear FVG anchored at 70, signal bar 90 -> SELL,
// close=100.7.
function buildFvgFillSell() {
  const bars = baseline(92, 103.0, 103.5, 102.5, 103.0);
  bars[68] = bar(103.0, 103.5, 102.5, 103.0);
  bars[69] = bar(100.2, 100.3, 99.7, 100.2);
  bars[70] = bar(100.2, 101.0, 99.7, 100.2);
  for (let k = 71; k <= 89; k++) bars[k] = bar(100.2, 100.3, 99.7, 100.2);
  bars[90] = bar(100.2, 101.3, 100.1, 100.7);
  return stamp(bars);
}

test('fvg_fill.create throws on an unrecognized range value', () => {
  assert.throws(() => fvgFill.create({ range: 'X' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('fvg_fill.create throws on range=\'\' (explicitly empty)', () => {
  assert.throws(() => fvgFill.create({ range: '' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('fvg_fill.create accepts range=\'H4\' without throwing', () => {
  assert.doesNotThrow(() => fvgFill.create({ range: 'H4' }));
});

test('fvg_fill range=D: BUY fires when close is in discount, suppressed when the same fixture\'s prior range shifts close into premium', () => {
  const bars = buildFvgFillBuy();
  const i = 90;
  const w = bars.slice(0, i + 2);
  const closeAtFire = w[i].close; // 102.5

  const gated = fvgFill.create({ range: 'D' });
  const discount = { high: closeAtFire + 20, low: closeAtFire - 1 }; // mid = close+9.5 -> close < mid
  const sigDiscount = gated.scan(w, META, ASSET, { ranges: { D: discount } });
  assert.ok(sigDiscount, 'BUY must fire when close sits in discount');
  assert.strictEqual(sigDiscount[0].dir, 'BUY');

  const premium = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid = close-10.5 -> close > mid
  const sigPremium = gated.scan(w, META, ASSET, { ranges: { D: premium } });
  assert.strictEqual(sigPremium, null, 'the same BUY must be suppressed once close sits in premium');
});

test('fvg_fill range=D: SELL mirror - fires when close is in premium, suppressed in discount', () => {
  const bars = buildFvgFillSell();
  const i = 90;
  const w = bars.slice(0, i + 2);
  const closeAtFire = w[i].close; // 100.7

  const gated = fvgFill.create({ range: 'D' });
  const premiumForSell = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid < close -> premium
  const sigPremium = gated.scan(w, META, ASSET, { ranges: { D: premiumForSell } });
  assert.ok(sigPremium, 'SELL must fire when close sits in premium');
  assert.strictEqual(sigPremium[0].dir, 'SELL');

  const discountForSell = { high: closeAtFire + 20, low: closeAtFire + 1 }; // mid > close -> discount
  const sigDiscount = gated.scan(w, META, ASSET, { ranges: { D: discountForSell } });
  assert.strictEqual(sigDiscount, null, 'SELL must be suppressed once close sits in discount');
});

test('fvg_fill range=D: no completed prior period (ctx.ranges.D missing) suppresses the signal', () => {
  const bars = buildFvgFillBuy();
  const w = bars.slice(0, 92);
  const gated = fvgFill.create({ range: 'D' });
  assert.strictEqual(gated.scan(w, META, ASSET, { ranges: {} }), null);
});

// ═══════════════════════════════════════════════════════════════════════
// liq_sweep: range param validation + BUY discount/premium gating
// ═══════════════════════════════════════════════════════════════════════
test('liq_sweep.create throws on an unrecognized range value', () => {
  assert.throws(() => liqSweep.create({ range: 'X' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('liq_sweep.create throws on range=\'\' (explicitly empty)', () => {
  assert.throws(() => liqSweep.create({ range: '' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

// liq_sweep fixture: pivot low at bar 75 (low=99.0), signal bar 95 sweeps
// below and reclaims. Mirrors ict_primitives.test.js buildLiqSweepBuy().
function buildLiqSweepBuy() {
  const bars = baseline(97, 100.2, 100.7, 99.7, 100.2);
  bars[75] = bar(100.2, 100.7, 99.0, 100.2);  // pivot low
  bars[95] = bar(100.0, 100.2, 98.5, 99.5);   // signal bar: sweeps below & reclaims
  return stamp(bars);
}

test('liq_sweep range=D: BUY fires when close is in discount, suppressed when in premium', () => {
  const bars = buildLiqSweepBuy();
  const i = 95; // signal bar index (from the fixture)
  const w = bars.slice(0, i + 2);
  const closeAtFire = w[i].close; // 99.5

  const gated = liqSweep.create({ pivot: 10, look: 50, range: 'D' });
  const discount = { high: closeAtFire + 20, low: closeAtFire - 1 }; // mid = close+9.5 -> close < mid
  const sigDiscount = gated.scan(w, META, ASSET, { ranges: { D: discount } });
  assert.ok(sigDiscount, 'liq_sweep BUY must fire when close sits in discount');
  assert.strictEqual(sigDiscount[0].dir, 'BUY');

  const premium = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid = close-10.5 -> close > mid
  const sigPremium = gated.scan(w, META, ASSET, { ranges: { D: premium } });
  assert.strictEqual(sigPremium, null, 'liq_sweep BUY must be suppressed once close sits in premium');
});

// ═══════════════════════════════════════════════════════════════════════
// ob_retest: range param validation + BUY discount/premium gating
// ═══════════════════════════════════════════════════════════════════════
test('ob_retest.create throws on an unrecognized range value', () => {
  assert.throws(() => obRetest.create({ range: 'X' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('ob_retest.create throws on range=\'\' (explicitly empty)', () => {
  assert.throws(() => obRetest.create({ range: '' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

// ob_retest fixture: OB at bar 60, bullish displacement at bar 70, signal bar
// 90 retests and reclaims. Mirrors ict_primitives.test.js buildObRetestBuy().
function buildObRetestBuy() {
  const bars = baseline(92, 100.2, 100.7, 99.7, 100.2);
  bars[60] = bar(100.5, 100.6, 99.9, 100.0); // OB: bearish body
  bars[70] = bar(100.2, 105.3, 100.1, 105.2); // displacement: bullish, |body|=5 >> 1.5*ATR
  for (let k = 71; k <= 89; k++) bars[k] = bar(103, 103.5, 102.5, 103); // above the zone, no touch
  bars[90] = bar(103, 103.2, 100.0, 101.0); // signal: touch + reclaim
  return stamp(bars);
}

test('ob_retest range=D: BUY fires when close is in discount, suppressed when in premium', () => {
  const bars = buildObRetestBuy();
  const i = 90; // signal bar index (from the fixture)
  const w = bars.slice(0, i + 2);
  const closeAtFire = w[i].close; // 101.0

  const gated = obRetest.create({ disp: 1.5, expiry: 60, range: 'D' });
  const discount = { high: closeAtFire + 20, low: closeAtFire - 1 }; // mid = close+9.5 -> close < mid
  const sigDiscount = gated.scan(w, META, ASSET, { ranges: { D: discount } });
  assert.ok(sigDiscount, 'ob_retest BUY must fire when close sits in discount');
  assert.strictEqual(sigDiscount[0].dir, 'BUY');

  const premium = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid = close-10.5 -> close > mid
  const sigPremium = gated.scan(w, META, ASSET, { ranges: { D: premium } });
  assert.strictEqual(sigPremium, null, 'ob_retest BUY must be suppressed once close sits in premium');
});

// ═══════════════════════════════════════════════════════════════════════
// donchian: range param validation + BUY discount/premium gating
// ═══════════════════════════════════════════════════════════════════════
test('donchian.create throws on an unrecognized range value', () => {
  assert.throws(() => donchian.create({ range: 'X' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

test('donchian.create throws on range=\'\' (explicitly empty)', () => {
  assert.throws(() => donchian.create({ range: '' }), /range must be 'H4', 'D', 'W' or 'M'/);
});

// donchian fixture: flat at 100 for 60 bars, then ramp up 15 bars of 5 each.
// Period=20 means prior 20 bars' high=100.1, so the ramp breaks out. Fires on
// bar 75 or so (first bar in ramp that closes above prior 20 high).
function buildDonchianBuy() {
  const prices = [];
  for (let k = 0; k < 60; k++) prices.push(100);
  for (let k = 1; k <= 15; k++) prices.push(100 + k * 5);
  return makeCandles(prices);
}

test('donchian range=D: BUY fires when close is in discount, suppressed when in premium', () => {
  const candles = buildDonchianBuy();
  const ungated = donchian.create({ period: 20, stopatr: 2 }); // no range param

  // Scan ungated version to find where the BUY fires
  let fireIdx = -1;
  let closeAtFire = null;
  for (let i = 35; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2);
    const sigs = ungated.scan(w, META, ASSET, { ranges: {} });
    if (sigs && sigs.length) {
      fireIdx = i;
      closeAtFire = w[i].close;
      break;
    }
  }

  assert.ok(fireIdx >= 0, 'donchian should fire at least once in the ramp');
  const w = candles.slice(0, fireIdx + 2);

  // Now test the gated version with range filter
  const gated = donchian.create({ period: 20, stopatr: 2, range: 'D' });
  const discount = { high: closeAtFire + 20, low: closeAtFire - 1 }; // mid = close+9.5 -> close < mid
  const sigDiscount = gated.scan(w, META, ASSET, { ranges: { D: discount } });
  assert.ok(sigDiscount, 'donchian BUY must fire when close sits in discount');
  assert.strictEqual(sigDiscount[0].dir, 'BUY');

  const premium = { high: closeAtFire - 1, low: closeAtFire - 20 }; // mid = close-10.5 -> close > mid
  const sigPremium = gated.scan(w, META, ASSET, { ranges: { D: premium } });
  assert.strictEqual(sigPremium, null, 'donchian BUY must be suppressed once close sits in premium');
});

// ═══════════════════════════════════════════════════════════════════════
// Harness-level wiring: backtest_truth.js's ctx.ranges actually reaches the
// strategy through runAsset (not just at the strategy-unit level above).
// ═══════════════════════════════════════════════════════════════════════
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rangectx-'));
let seq = 0;

function writeM5Csv(rows) {
  const dir = path.join(tmpRoot, `data${seq++}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'XAGUSD_M5.csv'), 'time,open,high,low,close,volume\n' + rows.join('\n') + '\n');
  return dir;
}

test('runAsset: ctx.ranges is wired through to strategy engines - range=D suppresses a cross the ungated engine fires', { timeout: 30000 }, () => {
  const HT0 = Date.UTC(2026, 5, 29, 0, 0) / 1000; // Monday
  const HBAR = 300;
  const mk = (t, px, half = 0.3) => `${t},${px - half * 0.2},${px + half},${px - half},${px},1000`;
  const rows = [];
  // Day 1 (Mon): 288 bars flat at 100 -> defines a D range with midpoint 100.
  for (let k = 0; k < 288; k++) rows.push(mk(HT0 + k * HBAR, 100));
  // Day 2 (Tue): gap up to 105 (flat plateau to settle the EMAs), then a
  // further ramp up -> a BUY cross whose close NEVER dips back to/below 100
  // (i.e. premium for the entire day relative to Monday's range) -> range=D
  // must suppress it completely, while the ungated engine still fires.
  let idx = 288;
  for (let k = 0; k < 20; k++) { rows.push(mk(HT0 + idx * HBAR, 105)); idx++; }
  for (let k = 1; k <= 20; k++) { rows.push(mk(HT0 + idx * HBAR, 105 + k)); idx++; }
  for (let k = 0; k < 30; k++) { rows.push(mk(HT0 + idx * HBAR, 125)); idx++; } // trailing runway

  const dir = writeM5Csv(rows);
  const opts = { datadir: dir, window: 0, validity: 12, maxbars: 80 };
  const ungated = runAsset('XAGUSD', { ...opts, engine: 'strategy:ema_trend?fast=3&slow=5&stopatr=2' });
  const gated = runAsset('XAGUSD', { ...opts, engine: 'strategy:ema_trend?fast=3&slow=5&stopatr=2&range=D' });

  assert.ok(ungated.trades.length >= 1, 'sanity: the ungated engine must fire at least one trade');
  assert.strictEqual(gated.trades.length, 0,
    'range=D must suppress every trade once ctx.ranges is wired and the whole move sits in premium');
});

test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
