'use strict';

const test = require('node:test');
const assert = require('node:assert');
const emaTrend = require('../strategies/ema_trend.js');
const donchian = require('../strategies/donchian.js');
const { getEngine } = require('../engines.js');

const META = { type: 'prop', minGrade: 'A' };
const ASSET = 'TESTASSET';
const T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000;
const BAR = 300;

function makeCandles(prices) {
  return prices.map((p, k) => ({
    time: T0 + k * BAR, open: p, high: p + 0.1, low: p - 0.1, close: p, volume: 1000,
  }));
}

// Flat plateau (so both EMAs sit exactly on the flat price with no warmup
// transient), then a monotonic ramp - crosses fast-over-slow exactly once.
function buildRampSeries(flatLen, rampLen, step, flatPrice = 100) {
  const flat = Array(flatLen).fill(flatPrice);
  const ramp = [];
  for (let k = 1; k <= rampLen; k++) ramp.push(flatPrice + k * step);
  return flat.concat(ramp);
}

function scanAcross(strat, candles, startI, ctx) {
  const fires = [];
  for (let i = startI; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2); // w.length - 2 === i
    const sigs = strat.scan(w, META, ASSET, ctx);
    if (sigs && sigs.length) fires.push({ i, dir: sigs[0].dir, bar: sigs[0].bar });
  }
  return fires;
}

// ─── (a) ema_trend: fires BUY exactly on the cross bar, not before/after ────
test('ema_trend fires BUY exactly on the cross bar of a constructed cross', () => {
  const strat = emaTrend.create({ fast: 20, slow: 50, stopatr: 2 });
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const ctx = { regime: 'unknown', atr: 1 };
  const fires = scanAcross(strat, candles, 70, ctx);
  assert.strictEqual(fires.length, 1, 'ema_trend should cross exactly once across a clean monotonic ramp');
  assert.strictEqual(fires[0].dir, 'BUY');
  assert.strictEqual(fires[0].bar, fires[0].i, 'signal bar must equal the scan-call signal index');
});

// ─── (b) SELL mirror ─────────────────────────────────────────────────────────
test('ema_trend fires SELL exactly once on a constructed downward cross', () => {
  const strat = emaTrend.create({ fast: 20, slow: 50, stopatr: 2 });
  const candles = makeCandles(buildRampSeries(120, 80, -0.5));
  const ctx = { regime: 'unknown', atr: 1 };
  const fires = scanAcross(strat, candles, 70, ctx);
  assert.strictEqual(fires.length, 1, 'ema_trend should cross exactly once across a clean monotonic decline');
  assert.strictEqual(fires[0].dir, 'SELL');
});

// ─── (c) gate=trend suppresses when ctx.regime doesn't match ────────────────
test('ema_trend gate=trend suppresses the BUY cross when ctx.regime is "range"', () => {
  const strat = emaTrend.create({ fast: 20, slow: 50, stopatr: 2, gate: 'trend' });
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const fires = scanAcross(strat, candles, 70, { regime: 'range', atr: 1 });
  assert.strictEqual(fires.length, 0, 'gate=trend must suppress the signal when regime is range, not trend_up');
});

test('ema_trend gate=trend allows the BUY cross when ctx.regime is "trend_up"', () => {
  const strat = emaTrend.create({ fast: 20, slow: 50, stopatr: 2, gate: 'trend' });
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const fires = scanAcross(strat, candles, 70, { regime: 'trend_up', atr: 1 });
  assert.strictEqual(fires.length, 1, 'gate=trend must allow the signal through when regime matches');
});

// ─── (d) donchian: fires once per breakout run, not every bar ───────────────
test('donchian fires on the breakout bar only once per run direction', () => {
  const strat = donchian.create({ period: 20, stopatr: 2 });
  const flat = Array(60).fill(100);
  const ramp = [];
  for (let k = 1; k <= 15; k++) ramp.push(100 + k * 5);
  const candles = makeCandles(flat.concat(ramp));
  const ctx = { regime: 'unknown', atr: 1 };
  const fires = scanAcross(strat, candles, 40, ctx);
  assert.strictEqual(fires.length, 1, 'donchian must fire exactly once across a sustained breakout run');
  assert.strictEqual(fires[0].dir, 'BUY');
});

test('donchian SELL mirror also fires once per breakout run', () => {
  const strat = donchian.create({ period: 20, stopatr: 2 });
  const flat = Array(60).fill(100);
  const ramp = [];
  for (let k = 1; k <= 15; k++) ramp.push(100 - k * 5);
  const candles = makeCandles(flat.concat(ramp));
  const ctx = { regime: 'unknown', atr: 1 };
  const fires = scanAcross(strat, candles, 40, ctx);
  assert.strictEqual(fires.length, 1, 'donchian must fire exactly once across a sustained breakdown run');
  assert.strictEqual(fires[0].dir, 'SELL');
});

// ─── (d.1) donchian gate/state ordering regression ──────────────────────────
// Regression for: lastDir must advance ONLY when a signal is actually
// emitted. Previously lastDir was set before the gate check, so a
// gate-suppressed detection permanently "used up" the breakout run and a
// later bar of the SAME run - once the gate opened - could never fire
// because `dir === lastDir` short-circuited it first.
//
// Fixture: flat(60) + monotonic BUY ramp(15). With period=20, the first bar
// whose close breaks the rolling Donchian high is i=60 (candles[60].close=105
// vs hi=100.1 from the flat lookback); the raw breakout condition (before
// state/gate) continues to hold on every subsequent ramp bar too, since the
// ramp is monotonic and the rolling window lags behind it.
test('donchian gate=trend: a gate-suppressed breakout does not advance lastDir - a later bar of the SAME run still fires once the gate opens', () => {
  const strat = donchian.create({ period: 20, stopatr: 2, gate: 'trend' });
  const flat = Array(60).fill(100);
  const ramp = [];
  for (let k = 1; k <= 15; k++) ramp.push(100 + k * 5);
  const candles = makeCandles(flat.concat(ramp));
  const fires = [];
  for (let i = 40; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2);
    // i===60 is the first breakout bar (verified above) - gate closed only
    // there; every other bar (including the rest of the same run) is open.
    const regime = i === 60 ? 'range' : 'trend_up';
    const sigs = strat.scan(w, META, ASSET, { regime, atr: 1 });
    if (sigs && sigs.length) fires.push({ i, dir: sigs[0].dir });
  }
  assert.strictEqual(fires.length, 1,
    'the gate-suppressed bar (i=60) must not permanently block the run - exactly one fire is expected once the gate opens on a later bar');
  assert.strictEqual(fires[0].dir, 'BUY');
  assert.strictEqual(fires[0].i, 61,
    'the fire must land on the bar immediately after the gate-suppressed one, proving lastDir was left untouched by the suppressed detection at i=60');
});

// Inverse property (must still hold): once a signal FIRES, lastDir blocks
// repeats for the rest of the same run, even with the gate open throughout.
test('donchian gate=trend: once a signal fires, later bars of the SAME run do not re-fire even though the gate stays open', () => {
  const strat = donchian.create({ period: 20, stopatr: 2, gate: 'trend' });
  const flat = Array(60).fill(100);
  const ramp = [];
  for (let k = 1; k <= 15; k++) ramp.push(100 + k * 5);
  const candles = makeCandles(flat.concat(ramp));
  const ctx = { regime: 'trend_up', atr: 1 }; // gate open for the entire run
  const fires = scanAcross(strat, candles, 40, ctx);
  assert.strictEqual(fires.length, 1,
    'must fire exactly once even though every bar of the sustained run passes the open gate');
  assert.strictEqual(fires[0].dir, 'BUY');
  assert.strictEqual(fires[0].i, 60, 'with the gate open throughout, the fire happens on the first breakout bar');
});

// ─── (e) registry: strategy: prefix parses k=v params ───────────────────────
test('getEngine("strategy:ema_trend?fast=20&slow=50") returns a working adapter', () => {
  const eng = getEngine('strategy:ema_trend?fast=20&slow=50');
  const st = eng.createState(ASSET, META);
  const candles = makeCandles(buildRampSeries(120, 80, 0.5));
  const w = candles.slice(0, 152); // arbitrary mid-window, smoke only
  let sigs;
  assert.doesNotThrow(() => {
    sigs = eng.scan(st, w, META, ASSET, [], { regime: 'unknown', atr: 1 });
  });
  assert.ok(sigs === null || sigs === undefined || Array.isArray(sigs));
});

test('registry param parsing: strategy: query params actually change behavior (not ignored)', () => {
  const candles = makeCandles(buildRampSeries(20, 10, 2)); // short series
  const ctx = { regime: 'unknown', atr: 1 };

  const engShort = getEngine('strategy:ema_trend?fast=3&slow=5');
  const stShort = engShort.createState(ASSET, META);
  let firedShort = false;
  for (let i = 10; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2);
    const sigs = engShort.scan(stShort, w, META, ASSET, [], ctx);
    if (sigs && sigs.length) firedShort = true;
  }
  assert.strictEqual(firedShort, true, 'fast=3/slow=5 should have enough warmup to cross on a short series');

  const engDefault = getEngine('strategy:ema_trend'); // default fast=20/slow=50
  const stDefault = engDefault.createState(ASSET, META);
  let firedDefault = false;
  for (let i = 10; i < candles.length - 1; i++) {
    const w = candles.slice(0, i + 2);
    const sigs = engDefault.scan(stDefault, w, META, ASSET, [], ctx);
    if (sigs && sigs.length) firedDefault = true;
  }
  assert.strictEqual(firedDefault, false,
    'default fast=20/slow=50 needs far more warmup than this short series provides - proves params were actually parsed, not ignored');
});

// ─── (f) unknown strategy name throws ───────────────────────────────────────
test('getEngine throws a clear error for an unknown strategy module name', () => {
  assert.throws(() => getEngine('strategy:doesnotexist'), /unknown engine/);
});

test('getEngine still throws for unknown non-strategy engine names (no regression)', () => {
  assert.throws(() => getEngine('nope'), /unknown engine/);
});

// ─── (g) numeric param validation: loud failure instead of silent 0/NaN ─────
// An explicit-but-empty or non-numeric param value (e.g. `?stopatr=` or
// `?stopatr=abc`) coalesces past `?? default` (only nullish short-circuits
// `??`) and silently becomes 0/NaN via `Number(...)` - for stopatr that means
// a zero-width stop (every trade instantly stopped). create() must throw
// instead of constructing a silently-broken strategy instance.
test('ema_trend.create throws when stopatr is explicitly empty (coalesces to 0, not caught by ??)', () => {
  assert.throws(() => emaTrend.create({ stopatr: '' }), /stopatr must be > 0/);
});

test('ema_trend.create throws when stopatr is non-numeric garbage', () => {
  assert.throws(() => emaTrend.create({ stopatr: 'abc' }), /stopatr must be > 0/);
});

test('ema_trend.create throws when fast or slow is zero/negative', () => {
  assert.throws(() => emaTrend.create({ fast: 0 }), /fast must be > 0/);
  assert.throws(() => emaTrend.create({ slow: -5 }), /slow must be > 0/);
});

test('ema_trend.create accepts the all-default case (no params) without throwing', () => {
  assert.doesNotThrow(() => emaTrend.create());
  assert.doesNotThrow(() => emaTrend.create({}));
});

test('donchian.create throws when stopatr is explicitly empty (coalesces to 0, not caught by ??)', () => {
  assert.throws(() => donchian.create({ stopatr: '' }), /stopatr must be > 0/);
});

test('donchian.create throws when period is zero/negative or non-numeric', () => {
  assert.throws(() => donchian.create({ period: 0 }), /period must be > 0/);
  assert.throws(() => donchian.create({ period: 'abc' }), /period must be > 0/);
});

test('donchian.create accepts the all-default case (no params) without throwing', () => {
  assert.doesNotThrow(() => donchian.create());
  assert.doesNotThrow(() => donchian.create({}));
});

// ─── (h) end-to-end: the exact truncation-bug shape, via getEngine ──────────
// Mirrors the CLI repro: `--engine=strategy:ema_trend?stopatr=2&gate=trend`
// mis-split on its own '=' used to truncate to `strategy:ema_trend?stopatr`
// (a bare key). getEngine() must now throw at construction time rather than
// silently building an engine whose stopatr defaults to a broken 0.
test('getEngine("strategy:ema_trend?stopatr") (truncation-bug shape) throws instead of silently zeroing stopatr', () => {
  assert.throws(() => getEngine('strategy:ema_trend?stopatr'), /malformed strategy params/);
});
