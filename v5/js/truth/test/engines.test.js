'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { getEngine, parseBracket } = require('../engines.js');
const { loadAsset } = require('../load.js');
const { ASSETS } = require('../assets.js');
const v9Legacy = require('../../engine_v9.js');
const v6f = require('../../engine_v6f.js');

const FROZEN = path.join(__dirname, '..', '..', '..', 'data_pipeline', 'data');

// Minimal M5-shaped flat window: no patterns should fire on constant OHLC,
// but the point of this smoke test is just "does not throw", not "fires".
function makeFlatCandles(count, T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000, barSec = 300) {
  const candles = [];
  for (let i = 0; i < count; i++) {
    const time = T0 + i * barSec;
    const d = new Date(time * 1000);
    candles.push({
      time, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1000,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow: d.getUTCDay(),
    });
  }
  return candles;
}

const META = { type: 'prop', minGrade: 'A' };

test('getEngine("v6f") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v6f');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine("v4") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v4');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine("v5") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v5');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine throws a clear error for unknown engine names', () => {
  assert.throws(() => getEngine('nope'), /unknown engine/);
  assert.throws(() => getEngine('strategy:foo'), /unknown engine/);
});

// Integration-lite determinism check, reusing the frozen-data + timeout
// pattern from truth_integration.test.js: two fresh engine states scanning
// growing windows over the same frozen XAGUSD data must produce an
// identical signal sequence.
test('determinism: v4 produces an identical signal sequence over the frozen XAGUSD window across two fresh states',
  { timeout: 120000 }, () => {
    const { m5 } = loadAsset(FROZEN, 'XAGUSD');
    assert.ok(m5 && m5.length > 200, 'frozen XAGUSD M5 data must be present');
    const meta = ASSETS.XAGUSD;

    const collect = () => {
      const eng = getEngine('v4');
      const st = eng.createState('XAGUSD', meta);
      const out = [];
      let last = -20;
      for (let i = 80; i < m5.length - 2; i++) {
        if (i - last < 6) continue;
        const w = m5.slice(0, i + 1);
        const sigs = eng.scan(st, w, meta, 'XAGUSD', []);
        if (sigs && sigs.length && sigs[0].bar === w.length - 2) {
          out.push({ i, dir: sigs[0].dir, entry: sigs[0].entry, sl: sigs[0].sl, grade: sigs[0].grade });
          last = i;
        }
      }
      return out;
    };

    const r1 = collect();
    const r2 = collect();
    assert.ok(r1.length > 0, 'v4 should generate at least one signal over the frozen XAGUSD window');
    assert.deepStrictEqual(r1, r2);
  });

// ─── v9f: closed-bar volume-profile fixture (Task 2) ─────────────────────────
// Builds a synthetic 152-bar M5 window, hand-tuned so that engine_v9's
// scanV9 actually reaches a filled signal (bar 150 = idx = candles.length-2,
// the signal bar): asset category 'forex' (uncategorized symbol name),
// meta.type 'prop' (kill-zone gating active, hour pinned inside a forex kill
// zone), low-ADX flat tail -> regime 'ranging', a Wyckoff accumulation setup
// (declining into a low-volume base) satisfies the imbalance gate (v9's own
// detectImbalances always reports everything filled - a known quirk, not in
// scope here - so wyckoffConfirm is the only route through that gate), and a
// two-level volume shelf tuned so the range-reversion risk/reward lands
// in-range. Bar index 151 (= idx + 1, the still-forming/next bar present in
// the window only for downstream fill simulation, never meant to inform the
// signal at idx) carries an extreme high/volume spike.
function makeV9LookaheadFixture() {
  const T0 = Date.UTC(2026, 0, 5, 8, 0) / 1000; // Monday 08:00 UTC (forex kill zone)
  const BAR = 300;
  const AMP = 0.3;
  const N = 152;

  const priceFn = i => {
    if (i < 50) return 130;
    if (i < 111) { const t = (i - 50) / (111 - 50); return 130 - t * (130 - 100.5); }
    if (i < 122) return 100.5;
    return 99.8;
  };
  const volFn = i => {
    if (i >= 131 && i <= 150) return 1000;
    if (i >= 122 && i <= 130) return 1000;
    if (i >= 111 && i <= 121) return 5000;
    if (i < 50) return 200;
    return 500;
  };

  const candles = [];
  for (let i = 0; i < N; i++) {
    const time = T0 + i * BAR;
    const price = priceFn(i);
    candles.push({
      time, open: price, high: price + AMP, low: price - AMP, close: price,
      volume: volFn(i), hour: 8, minute: 0, dow: new Date(time * 1000).getUTCDay(),
    });
  }
  // Bar idx+1 (151): the still-forming/next bar. Only calculateVolumeProfile's
  // buggy `candles.slice(-lookback)` (legacy) can see it; every other v9
  // indicator is correctly bounded at idx=150 and cannot. Give it an extreme
  // high/volume spike, far outside the rest of the window's price range.
  candles[N - 1] = { ...candles[N - 1], open: 200, high: 205, low: 195, close: 200, volume: 5_000_000 };
  return candles;
}

const V9_META = { type: 'prop', minGrade: 'A' };
const V9_ASSET = 'TESTUSD'; // uncategorized -> getAssetCategoryV9 default 'forex'

test('v9f closed-bar fix: legacy engine_v9 and v9f produce different output on the same lookahead-spiked window', () => {
  const w = makeV9LookaheadFixture();

  const legacySw = new v6f.SwingTracker();
  const legacyZo = new v6f.ZoneTracker();
  const legacySigs = v9Legacy.scanV9(w, V9_META.type, V9_META.minGrade, legacySw, legacyZo, V9_ASSET, []);

  const eng = getEngine('v9f');
  const st = eng.createState(V9_ASSET, V9_META);
  const fixedSigs = eng.scan(st, w, V9_META, V9_ASSET, []);

  // Legacy's volume profile leaks bar idx+1's extreme spike (via
  // `candles.slice(-lookback)` over the full array), which inflates val/vah
  // far past the real range and produces a nonsensical inverted stop (SL on
  // the wrong side of entry) -> the risk/entry sanity check rejects it, so
  // legacy emits no signal at all here. v9f, blind to bar idx+1 by
  // construction, sees the same well-formed setup we tuned and fires.
  assert.notDeepStrictEqual(fixedSigs, legacySigs, 'v9f must differ from legacy engine_v9 on the lookahead-spiked window');
  assert.strictEqual(legacySigs.length, 0, 'legacy engine_v9 should fail its risk sanity check once the future bar corrupts the profile');
  assert.strictEqual(fixedSigs.length, 1, 'v9f should still fire since it never sees bar idx+1');
  assert.strictEqual(fixedSigs[0].dir, 'BUY');
  assert.ok(fixedSigs[0].sl < fixedSigs[0].entry, 'fixed signal must have a sane (below-entry) BUY stop');
});

test('v9f is deterministic: two fresh states scanning the same window produce identical output', () => {
  const w = makeV9LookaheadFixture();
  const eng = getEngine('v9f');

  const st1 = eng.createState(V9_ASSET, V9_META);
  const sigs1 = eng.scan(st1, w, V9_META, V9_ASSET, []);

  const st2 = eng.createState(V9_ASSET, V9_META);
  const sigs2 = eng.scan(st2, w, V9_META, V9_ASSET, []);

  assert.strictEqual(sigs1.length, 1, 'fixture should reliably produce exactly one v9f signal');
  assert.deepStrictEqual(sigs1, sigs2);
});

test('v9f source: the volume-profile call site is anchored at idx (no lookahead)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'engine_v9f.js'), 'utf8');
  assert.match(src, /calculateVolumeProfile\(candles\.slice\(0,\s*idx\s*\+\s*1\),\s*vpLookback,\s*150\)/,
    'engine_v9f.js must call calculateVolumeProfile on a window sliced to idx + 1, not the full candles array');
});

// ─── parseBracket: shared --bracket validation (backtest_truth.js + null_baseline.js) ───
test('parseBracket: a valid comma-separated CLI string parses to three numbers', () => {
  assert.deepStrictEqual(parseBracket('1,1.5,2'), [1, 1.5, 2]);
});

test('parseBracket: an already-split array of three finite numbers passes through unchanged', () => {
  assert.deepStrictEqual(parseBracket([2, 2, 2]), [2, 2, 2]);
});

test('parseBracket: throws a clear error for malformed input, no silent fallback', () => {
  const msg = /invalid --bracket, expected three comma-separated numbers/;
  assert.throws(() => parseBracket('2,2'), msg, 'wrong count (2 values)');
  assert.throws(() => parseBracket('1,2,3,4'), msg, 'wrong count (4 values)');
  assert.throws(() => parseBracket('a,b,c'), msg, 'non-numeric values');
  assert.throws(() => parseBracket('2,2,NaN'), msg, 'a NaN component');
  assert.throws(() => parseBracket([2, 2, NaN]), msg, 'array form with a non-finite component');
});

// ─── strategy: adapter state lifecycle (registry contract: fresh state per createState()) ───
test('strategy: adapter gives fresh state per createState() call - two independent runs on the same engine handle produce identical output', () => {
  const eng = getEngine('strategy:donchian?period=20&stopatr=2');
  const meta = { type: 'prop', minGrade: 'A' };
  const T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000;
  const BAR = 300;
  const flat = Array(60).fill(100);
  const ramp = [];
  for (let k = 1; k <= 15; k++) ramp.push(100 + k * 5);
  const candles = flat.concat(ramp).map((p, k) => ({
    time: T0 + k * BAR, open: p, high: p + 0.1, low: p - 0.1, close: p, volume: 1000,
  }));
  const ctx = { regime: 'unknown', atr: 1 };

  const runOnFreshState = () => {
    const st = eng.createState('TESTASSET', meta);
    const fires = [];
    for (let i = 40; i < candles.length - 1; i++) {
      const w = candles.slice(0, i + 2);
      const sigs = eng.scan(st, w, meta, 'TESTASSET', [], ctx);
      if (sigs && sigs.length) fires.push({ i, dir: sigs[0].dir });
    }
    return fires;
  };

  const run1 = runOnFreshState();
  const run2 = runOnFreshState();
  assert.strictEqual(run1.length, 1, 'the donchian breakout fixture should fire exactly once per independent run');
  assert.deepStrictEqual(run1, run2,
    'two createState() calls on the same engine handle must be fully independent (fresh lastDir each) - ' +
    'if the strategy instance were shared across createState() calls, run2 would inherit run1\'s leftover ' +
    'lastDir and fail to re-fire');
});

// ─── getStrategyEngine: strategy module name validation ────────────────────
test('getStrategyEngine rejects a strategy module name that fails /^[a-z0-9_]+$/', () => {
  const msg = /invalid strategy module name/;
  assert.throws(() => getEngine('strategy:../../etc/passwd'), msg, 'path traversal characters');
  assert.throws(() => getEngine('strategy:Foo'), msg, 'uppercase characters');
  assert.throws(() => getEngine('strategy:foo-bar'), msg, 'hyphen not allowed');
  assert.throws(() => getEngine('strategy:foo bar'), msg, 'space not allowed');
});

// ─── parseStrategyParams (via getEngine): bare-key params must throw ───────
// Regression for the Critical bug chain: the old file-local `arg()` CLI
// helpers truncated any `--engine=` value containing its own '=' at the
// FIRST inner '=' (`'--engine=strategy:ema_trend?stopatr=2&gate=trend'.split('=')[1]`
// === `'strategy:ema_trend?stopatr'`), producing a bare `stopatr` key with no
// value. The old parser silently mapped a bare key to `''`, which then
// flowed through a strategy's `Number(params.stopatr ?? 2)` default-coalesce
// as `Number('') === 0` (`''` is not nullish) - a silent zero-width stop.
// Misconfiguration must be loud: a bare key (no '=' at all) in the params
// string now throws immediately at getEngine() time.
test('getEngine("strategy:ema_trend?stopatr") throws on a bare key with no value (the truncation-bug shape)', () => {
  assert.throws(() => getEngine('strategy:ema_trend?stopatr'), /malformed strategy params/);
});

test('getEngine("strategy:ema_trend") with no query string at all still works (defaults apply, no throw)', () => {
  assert.doesNotThrow(() => getEngine('strategy:ema_trend'));
});

test('getEngine("strategy:donchian?period=20&stopatr") throws on a trailing bare key among valid pairs', () => {
  assert.throws(() => getEngine('strategy:donchian?period=20&stopatr'), /malformed strategy params/);
});
