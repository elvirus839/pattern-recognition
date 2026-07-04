'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../strategies/ema_trend.js');

// Flat closes at 100 with a single +5 jump at the signal bar (index n-2):
// all-equal EMAs before the jump make fPrev == sPrev, and the jump pulls
// EMA(fast) above EMA(slow) on the signal bar — a cross exactly where
// scan() looks for it. `wideTail` controls the ATR contrast volexp sees:
//   wideTail=true  -> last 16 bars have wide range (2.0 half-range), quiet
//                     0.05 history => signal-bar ATR percentile ~1.0 (pass)
//   wideTail=false -> quiet tail, WIDE history => signal-bar ATR percentile
//                     near 0 (block). Uniform vol would rank 1.0 (ties count
//                     as <=), which is why the block case needs wide history.
function mkBars(n, { wideTail }) {
  const bars = [];
  for (let i = 0; i < n; i++) {
    const isTail = i >= n - 16;
    const px = i === n - 2 ? 105 : 100;
    const half = (wideTail === isTail) ? 2.0 : 0.05;
    bars.push({ time: 1000 + i * 3600, open: px, high: px + half, low: px - half,
      close: px, volume: 1, hour: 0, minute: 0, dow: 2 });
  }
  return bars;
}

test('volexp blocks narrow-tail cross, passes wide-tail cross', () => {
  const gated = create({ fast: 5, slow: 12, stopatr: 2, gate: 'volexp', volwin: 100, volpct: 0.6 });
  const open = create({ fast: 5, slow: 12, stopatr: 2 });
  const narrow = mkBars(300, { wideTail: false });
  const wide = mkBars(300, { wideTail: true });
  const ctx = { regime: 'unknown', atr: 1 };
  // sanity: ungated strategy fires on both
  assert.ok(open.scan(narrow, {}, 'X', ctx), 'ungated must fire (narrow)');
  assert.ok(open.scan(wide, {}, 'X', ctx), 'ungated must fire (wide)');
  assert.strictEqual(gated.scan(narrow, {}, 'X', ctx), null, 'volexp must block narrow tail');
  assert.ok(gated.scan(wide, {}, 'X', ctx), 'volexp must pass wide tail');
});

test('volexp param validation is loud', () => {
  assert.throws(() => create({ gate: 'volexp', volwin: 0 }), /volwin/);
  assert.throws(() => create({ gate: 'volexp', volpct: '' }), /volpct/);
});

test('volexp needs volwin+14 bars of history', () => {
  const gated = create({ fast: 5, slow: 10, stopatr: 2, gate: 'volexp', volwin: 100 });
  const bars = mkBars(60, { wideTail: true }); // enough for 5/10 cross, not for volwin
  assert.strictEqual(gated.scan(bars, {}, 'X', { regime: 'unknown', atr: 1 }), null);
});
