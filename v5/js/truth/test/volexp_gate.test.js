'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../strategies/ema_trend.js');

// Build a series that forces an EMA cross at the last closed bar with
// controllable recent range (ATR). `wideTail` controls whether the
// final 14+ bars have wide TR (volexp should pass) or the same narrow TR
// as history (volexp should block).
function mkBars(n, { wideTail }) {
  const bars = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const tail = i >= n - 16;
    // long slow drift down, then sharp rise at the end to force a BUY cross
    px += i < n - 20 ? -0.01 : 1.2;
    const half = tail && wideTail ? 2.0 : 0.05;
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
