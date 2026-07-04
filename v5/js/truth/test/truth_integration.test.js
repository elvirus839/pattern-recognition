const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { runAsset } = require('../../backtest_truth.js');

const FROZEN = path.join(__dirname, '..', '..', '..', 'data_pipeline', 'data');

test('XAGUSD frozen window produces a coherent result', { timeout: 120000 }, () => {
  const r = runAsset('XAGUSD', { datadir: FROZEN, window: 0, validity: 12, maxbars: 80 });
  assert.ok(r, 'result object');
  assert.ok(r.trades.length + r.unfilled + r.invalidFills > 0, 'signals were generated');
  for (const t of r.trades) {
    assert.ok(['BUY', 'SELL'].includes(t.dir));
    assert.ok(Number.isFinite(t.netR));
    assert.ok(t.exitTime >= t.fillTime);
    assert.ok(t.costR > 0, 'costs are applied');
    assert.ok(typeof t.outcome === 'string');
  }
  // determinism: run twice, identical trade sequence
  const r2 = runAsset('XAGUSD', { datadir: FROZEN, window: 0, validity: 12, maxbars: 80 });
  assert.strictEqual(r.trades.length, r2.trades.length);
  if (r.trades.length) {
    assert.strictEqual(r.trades[0].fillTime, r2.trades[0].fillTime);
    assert.strictEqual(
      r.trades[r.trades.length - 1].netR, r2.trades[r2.trades.length - 1].netR);
  }
});

// ─── H1 legacy-engine guard: warn (don't block) when a legacy engine runs on a non-M5 TF ───
test('runAsset warns once for a legacy engine on H1, but not for strategy engines or default M5',
  { timeout: 120000 }, () => {
    const origWarn = console.warn;
    const calls = [];
    console.warn = (...args) => { calls.push(args.join(' ')); };
    try {
      runAsset('XAGUSD', { datadir: FROZEN, tf: 'H1', engine: 'v6f', window: 0, validity: 12, maxbars: 80 });
      assert.strictEqual(calls.length, 1, 'legacy engine on H1 should warn exactly once');
      assert.match(calls[0], /WARN: legacy engine v6f was calibrated for M5; running on H1 is untested \(no H1 HTF feed\)/);

      calls.length = 0;
      runAsset('XAGUSD', {
        datadir: FROZEN, tf: 'H1', engine: 'strategy:ema_trend', window: 0, validity: 12, maxbars: 80,
      });
      assert.strictEqual(calls.length, 0, 'strategy engines are TF-agnostic and must not warn');

      calls.length = 0;
      runAsset('XAGUSD', { datadir: FROZEN, window: 0, validity: 12, maxbars: 80 });
      assert.strictEqual(calls.length, 0, 'default M5 (no --tf) must not warn');
    } finally {
      console.warn = origWarn;
    }
  });
