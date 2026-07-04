'use strict';
// Wave-5 ICT primitives: liq_sweep, ob_retest, fvg_fill (+ shared kz gate).
// Each fixture is hand-built so the exact bar that must/must-not fire is
// unambiguous; entry/sl are asserted numerically against a local atr14
// replica (byte-identical arithmetic to the strategies' own atr14 helper),
// not hardcoded magic numbers, so the assertions stay meaningful if a
// fixture's shape ever changes.
const test = require('node:test');
const assert = require('node:assert');
const liqSweep = require('../strategies/liq_sweep.js');
const obRetest = require('../strategies/ob_retest.js');
const fvgFill = require('../strategies/fvg_fill.js');
const { getEngine } = require('../engines.js');

const META = { type: 'prop', minGrade: 'A' };
const ASSET = 'TESTASSET';
const T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000;
const BAR = 3600; // H1-shaped bars; the math is TF-agnostic

function bar(o, h, l, c, hour = 0, minute = 0) {
  return { open: o, high: h, low: l, close: c, volume: 1000, hour, minute, dow: 2 };
}
function baseline(n, o, h, l, c) { return Array.from({ length: n }, () => bar(o, h, l, c)); }
function stamp(bars) { bars.forEach((b, k) => { b.time = T0 + k * BAR; }); return bars; }

// Identical arithmetic to each strategy module's internal atr14(bars, i) -
// used only to compute the EXPECTED sl in assertions, never imported from
// production code (keeps the test independent of an implementation detail
// changing shape, while still pinning the exact numeric contract: stop =
// 2 * this value, always).
function atr14(bars, i) {
  let s = 0;
  for (let k = i - 13; k <= i; k++) {
    const tr = Math.max(bars[k].high - bars[k].low,
      Math.abs(bars[k].high - bars[k - 1].close),
      Math.abs(bars[k].low - bars[k - 1].close));
    s += tr;
  }
  return s / 14;
}

// ═══════════════════════════════════════════════════════════════════════
// liq_sweep
// ═══════════════════════════════════════════════════════════════════════

// Baseline flat (TR=1.0 every bar: open=close=100.2, high=100.7, low=99.7).
// A single pivot LOW dip at bar 75 (low=99.0, strict min of its ±10
// neighborhood since everything else sits at 99.7). Confirmed at bar 85
// (75+pivot<=85<=i), well within look=50 of the signal bar. Signal bar 95
// sweeps below the pivot low (low=98.5 < 99.0) and reclaims back above it
// (close=99.5 > 99.0) -> BUY.
function buildLiqSweepBuy() {
  const bars = baseline(97, 100.2, 100.7, 99.7, 100.2); // index 96 = i+1, present but unread
  bars[75] = bar(100.2, 100.7, 99.0, 100.2);
  bars[95] = bar(100.0, 100.2, 98.5, 99.5);
  return stamp(bars);
}

test('liq_sweep: hand-built sweep-and-reclaim fixture fires BUY with correct entry/sl/bar', () => {
  const bars = buildLiqSweepBuy();
  const i = 95;
  const w = bars.slice(0, i + 2);
  const sig = liqSweep.create({}).scan(w, META, ASSET, {});
  assert.ok(sig, 'expected a signal');
  assert.strictEqual(sig.length, 1);
  const s = sig[0];
  assert.strictEqual(s.dir, 'BUY');
  assert.strictEqual(s.entry, 99.5, 'entry must be the signal bar close');
  const expectedAtr = atr14(w, i);
  assert.strictEqual(s.sl, 99.5 - 2 * expectedAtr, 'sl must be close - 2*ATR14');
  assert.strictEqual(s.bar, i);
  assert.strictEqual(s.isLimit, false);
  assert.deepStrictEqual(s.patterns, ['liq_sweep']);
});

test('liq_sweep: SELL mirror on a pivot-high sweep-and-reject', () => {
  const bars = baseline(97, 100.2, 100.7, 99.7, 100.2);
  bars[75] = bar(100.2, 101.4, 99.7, 100.2); // pivot high spike
  bars[95] = bar(100.2, 101.6, 99.8, 100.0); // sweeps above, closes back below
  stamp(bars);
  const i = 95;
  const w = bars.slice(0, i + 2);
  const sig = liqSweep.create({}).scan(w, META, ASSET, {});
  assert.ok(sig);
  assert.strictEqual(sig[0].dir, 'SELL');
  assert.strictEqual(sig[0].entry, 100.0);
  assert.strictEqual(sig[0].sl, 100.0 + 2 * atr14(w, i));
});

test('liq_sweep: near-miss (sweeps the pivot low but does NOT close back above it) does not fire', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 98.7); // low sweeps below 99.0, close stays below too
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({}).scan(w, META, ASSET, {});
  assert.strictEqual(sig, null);
});

test('liq_sweep: param validation is loud (non-positive/garbage pivot/look)', () => {
  assert.throws(() => liqSweep.create({ pivot: 0 }), /pivot must be > 0/);
  assert.throws(() => liqSweep.create({ pivot: -3 }), /pivot must be > 0/);
  assert.throws(() => liqSweep.create({ pivot: '' }), /pivot must be > 0/, 'empty string coalesces to 0 via Number()');
  assert.throws(() => liqSweep.create({ look: 'abc' }), /look must be > 0/);
  assert.doesNotThrow(() => liqSweep.create());
  assert.doesNotThrow(() => liqSweep.create({}));
});

// ─── kz gate (tested here; covers both London and NY windows + the 13:30
// minute boundary, per the task brief) ───────────────────────────────────
test('liq_sweep: gate=kz blocks the BUY fixture when the signal bar is outside all sessions', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 99.5, 3, 0); // 03:00 UTC - outside London/NY
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  assert.strictEqual(sig, null);
});

test('liq_sweep: gate=kz allows the BUY fixture inside the London window (08:00 UTC)', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 99.5, 8, 0);
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  assert.ok(sig, 'London 08:00 must be allowed through');
  assert.strictEqual(sig[0].dir, 'BUY');
});

test('liq_sweep: gate=kz allows the BUY fixture inside the NY window (15:00 UTC)', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 99.5, 15, 0);
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  assert.ok(sig, 'NY 15:00 must be allowed through');
});

test('liq_sweep: gate=kz minute boundary - 13:30 UTC is INSIDE the NY window (inclusive)', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 99.5, 13, 30);
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  assert.ok(sig, '13:30 must be inclusive');
});

test('liq_sweep: gate=kz minute boundary - 13:29 UTC is OUTSIDE the NY window', () => {
  const bars = buildLiqSweepBuy();
  bars[95] = bar(100.0, 100.2, 98.5, 99.5, 13, 29);
  const w = bars.slice(0, 97);
  const sig = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  assert.strictEqual(sig, null, '13:29 must be blocked - one minute before the inclusive 13:30 open');
});

// ─── no-lookahead: the trailing bar at index i+1 (present in every window
// per the harness's slicing convention - w = m5.slice(start, i_abs+1), see
// backtest_truth.js ~line 88-89) must never affect the result. "Truncated
// vs present": since a strategy always computes i = w.length-2 from the
// window's OWN length, we cannot literally omit index i+1 without shifting
// what the module treats as the signal bar - so this test instead mutates
// the trailing bar in place (same w.length, same signal bar i) to extreme,
// gate-flipping, garbage values (as if that bar's real content were
// unknown/truncated) and asserts the result is byte-identical. That is the
// only way to probe "does not read index i+1" while holding the signal bar
// fixed. ────────────────────────────────────────────────────────────────
test('liq_sweep: scan never reads the bar beyond the signal bar (index i+1)', () => {
  const bars = buildLiqSweepBuy();
  const w = bars.slice(0, 97); // i = 95, w[96] is the one bar beyond i ("present")
  // "truncated": w[96]'s real content replaced with extreme/garbage values,
  // as if that bar's true data were unknown - including a kz-window hour
  // (08:00, London) that would flip the gate outcome IF the gate check
  // (wrongly) inspected w[i+1] instead of the signal bar w[i].
  const truncated = w.map((b, k) => (k === 96
    ? { ...b, open: 1e9, high: 1e9, low: -1e9, close: -1e9, hour: 8, minute: 0 }
    : b));

  // (a) ungated: pivot/ATR computation must be unaffected by w[96]'s content.
  const ungatedPresent = liqSweep.create({}).scan(w, META, ASSET, {});
  const ungatedTruncated = liqSweep.create({}).scan(truncated, META, ASSET, {});
  assert.ok(ungatedPresent, 'sanity: the fixture must fire ungated');
  assert.deepStrictEqual(ungatedPresent, ungatedTruncated,
    'pivot/ATR result must be identical regardless of the bar beyond i');

  // (b) gated: the signal bar (95) has hour=0 (outside all kz windows), so
  // gate=kz must block in BOTH cases - even though w[96]'s mutated hour=8
  // WOULD pass the gate if it were (wrongly) read instead of w[95].
  const gatedPresent = liqSweep.create({ gate: 'kz' }).scan(w, META, ASSET, {});
  const gatedTruncated = liqSweep.create({ gate: 'kz' }).scan(truncated, META, ASSET, {});
  assert.strictEqual(gatedPresent, null, 'sanity: signal bar hour=0 is outside every kz window');
  assert.strictEqual(gatedTruncated, null,
    'gate=kz must key off the signal bar, not the bar beyond it - must stay blocked');
});

// ═══════════════════════════════════════════════════════════════════════
// ob_retest
// ═══════════════════════════════════════════════════════════════════════

// Baseline flat (100.2/100.7/99.7/100.2, TR=1.0). A bearish OB bar at 60
// (close<open). Displacement (bullish, big body >> 1.5*ATR14) at 70, whose
// nearest prior opposite-direction bar is exactly the OB at 60 (bars 61-69
// are flat/doji, i.e. neither bullish nor bearish, so they're skipped by
// the opposite-direction search). Bars 71-89 sit well above the zone
// [99.9, 100.6] so the zone stays unconsumed and unexpired. Signal bar 90
// dips down to touch the zone (low=100.0 <= 100.6) and closes back above it
// (close=101.0 > 100.6) -> BUY, within expiry (90-70=20 <= 60).
function buildObRetestBuy() {
  const bars = baseline(92, 100.2, 100.7, 99.7, 100.2); // index 91 = i+1
  bars[60] = bar(100.5, 100.6, 99.9, 100.0); // OB: bearish body
  bars[70] = bar(100.2, 105.3, 100.1, 105.2); // displacement: bullish, |body|=5 >> 1.5*ATR
  for (let k = 71; k <= 89; k++) bars[k] = bar(103, 103.5, 102.5, 103); // above the zone, no touch
  bars[90] = bar(103, 103.2, 100.0, 101.0); // signal: touch + reclaim
  return stamp(bars);
}

test('ob_retest: hand-built displacement+retest fixture fires BUY with correct entry/sl/bar', () => {
  const bars = buildObRetestBuy();
  const i = 90;
  const w = bars.slice(0, i + 2);
  const sig = obRetest.create({}).scan(w, META, ASSET, {});
  assert.ok(sig, 'expected a signal');
  const s = sig[0];
  assert.strictEqual(s.dir, 'BUY');
  assert.strictEqual(s.entry, 101.0);
  const expectedAtr = atr14(w, i);
  assert.strictEqual(s.sl, 101.0 - 2 * expectedAtr);
  assert.strictEqual(s.bar, i);
  assert.deepStrictEqual(s.patterns, ['ob_retest']);
});

test('ob_retest: near-miss (touches the zone but does NOT close back out) does not fire', () => {
  const bars = buildObRetestBuy();
  bars[90] = bar(103, 103.2, 100.0, 100.3); // touches (low<=100.6) but closes inside/below the zone
  const w = bars.slice(0, 92);
  const sig = obRetest.create({}).scan(w, META, ASSET, {});
  assert.strictEqual(sig, null);
});

test('ob_retest: param validation is loud (non-positive/garbage disp/expiry)', () => {
  assert.throws(() => obRetest.create({ disp: 0 }), /disp must be > 0/);
  assert.throws(() => obRetest.create({ disp: '' }), /disp must be > 0/);
  assert.throws(() => obRetest.create({ expiry: -1 }), /expiry must be > 0/);
  assert.throws(() => obRetest.create({ expiry: 'abc' }), /expiry must be > 0/);
  assert.doesNotThrow(() => obRetest.create());
  assert.doesNotThrow(() => obRetest.create({}));
});

// ═══════════════════════════════════════════════════════════════════════
// fvg_fill
// ═══════════════════════════════════════════════════════════════════════

// Baseline flat up to bar 68 (the k-2 anchor, high=100.7). Bars 69-70 jump
// straight to the elevated plateau (103/103.5/102.9/103) that bars 71-89
// continue verbatim, EXCEPT bar 70's low is pulled down to 102.2 so that
// bars[68].high(100.7) < bars[70].low(102.2) with gap=1.5 >> mingap*ATR -
// a bull FVG anchored at k=70. Keeping 69/71+ at the exact same plateau
// values (rather than a gradual ramp) avoids the plateau itself minting a
// SECOND, later false-positive gap that would supersede the intended zone
// (verified while building this fixture - see truth/test/_scratch.js
// history in the wave-5 report for the earlier ramp version that failed
// this exact way). Signal bar 90 retraces into the gap (low=101.9 <=
// 102.2) and closes back above it (close=102.5 > 102.2) -> BUY, within
// expiry (90-70=20 <= 60).
function buildFvgFillBuy() {
  const bars = baseline(92, 100.2, 100.7, 99.7, 100.2); // index 91 = i+1
  bars[68] = bar(100.2, 100.7, 99.7, 100.2); // k-2 anchor, high=100.7
  bars[69] = bar(103, 103.5, 102.9, 103); // already at plateau level
  bars[70] = bar(103, 103.5, 102.2, 103); // k anchor, low=102.2 -> gap=1.5
  for (let k = 71; k <= 89; k++) bars[k] = bar(103, 103.5, 102.9, 103); // plateau, no new gaps
  bars[90] = bar(103, 103.1, 101.9, 102.5); // signal: retrace + reclaim
  return stamp(bars);
}

test('fvg_fill: hand-built 3-bar-gap+retrace fixture fires BUY with correct entry/sl/bar', () => {
  const bars = buildFvgFillBuy();
  const i = 90;
  const w = bars.slice(0, i + 2);
  const sig = fvgFill.create({}).scan(w, META, ASSET, {});
  assert.ok(sig, 'expected a signal');
  const s = sig[0];
  assert.strictEqual(s.dir, 'BUY');
  assert.strictEqual(s.entry, 102.5);
  const expectedAtr = atr14(w, i);
  assert.strictEqual(s.sl, 102.5 - 2 * expectedAtr);
  assert.strictEqual(s.bar, i);
  assert.deepStrictEqual(s.patterns, ['fvg_fill']);
});

test('fvg_fill: near-miss (gap size below mingap*ATR14) does not fire', () => {
  const bars = baseline(92, 100.2, 100.7, 99.7, 100.2);
  bars[68] = bar(100.2, 100.7, 99.7, 100.2);
  bars[69] = bar(100.75, 100.85, 100.7, 100.8);
  bars[70] = bar(100.85, 100.9, 100.75, 100.85); // gap = 100.75-100.7 = 0.05, well under 0.25*ATR(~1.0)
  for (let k = 71; k <= 89; k++) bars[k] = bar(103, 103.5, 102.9, 103);
  bars[90] = bar(103, 103.1, 100.5, 102.5);
  stamp(bars);
  const w = bars.slice(0, 92);
  const sig = fvgFill.create({}).scan(w, META, ASSET, {});
  assert.strictEqual(sig, null);
});

test('fvg_fill: param validation is loud (non-positive/garbage mingap/expiry)', () => {
  assert.throws(() => fvgFill.create({ mingap: 0 }), /mingap must be > 0/);
  assert.throws(() => fvgFill.create({ mingap: '' }), /mingap must be > 0/);
  assert.throws(() => fvgFill.create({ expiry: -5 }), /expiry must be > 0/);
  assert.throws(() => fvgFill.create({ expiry: 'abc' }), /expiry must be > 0/);
  assert.doesNotThrow(() => fvgFill.create());
  assert.doesNotThrow(() => fvgFill.create({}));
});

// ═══════════════════════════════════════════════════════════════════════
// registry: strategy:<name> resolves all three new modules (no engines.js
// change needed - the existing generic strategy: loader already covers any
// module matching /^[a-z0-9_]+$/ under truth/strategies/, see engines.js)
// ═══════════════════════════════════════════════════════════════════════
test('getEngine resolves strategy:liq_sweep / strategy:ob_retest / strategy:fvg_fill without throwing', () => {
  for (const name of ['strategy:liq_sweep', 'strategy:ob_retest', 'strategy:fvg_fill']) {
    const eng = getEngine(name);
    const st = eng.createState(ASSET, META);
    const bars = buildLiqSweepBuy();
    const w = bars.slice(0, 97);
    let sigs;
    assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, ASSET, [], {}); }, `${name} must not throw`);
    assert.ok(sigs === null || Array.isArray(sigs));
  }
});
