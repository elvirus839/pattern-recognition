const test = require('node:test');
const assert = require('node:assert');
const { basicMetrics, splitMetrics, equityDD, bootstrapPF, mulberry32 } = require('../metrics2.js');

const mk = (netR, dir = 'BUY', exitTime = 0, regime = 'range') =>
  ({ dir, netR, exitTime, outcome: netR > 0 ? 'tp3' : 'sl', regime });

test('basicMetrics computes PF and WR', () => {
  const trades = [mk(1), mk(1), mk(1), mk(-1), mk(-1)];
  const m = basicMetrics(trades);
  assert.ok(Math.abs(m.pf - 1.5) < 1e-9);
  assert.ok(Math.abs(m.wr - 0.6) < 1e-9);
  assert.strictEqual(m.trades, 5);
});

test('basicMetrics returns null under 5 trades', () => {
  assert.strictEqual(basicMetrics([mk(1), mk(1)]), null);
});

test('splitMetrics separates directions and regimes', () => {
  const trades = [
    mk(1,'BUY',0,'trend_up'), mk(1,'BUY',1,'trend_up'), mk(-1,'BUY',2,'trend_up'),
    mk(1,'BUY',3,'trend_up'), mk(1,'BUY',4,'trend_up'),
    mk(-1,'SELL',5,'range'), mk(-1,'SELL',6,'range'), mk(1,'SELL',7,'range'),
    mk(-1,'SELL',8,'range'), mk(-1,'SELL',9,'range'),
  ];
  const s = splitMetrics(trades);
  assert.strictEqual(s.long.trades, 5);
  assert.strictEqual(s.short.trades, 5);
  assert.ok(s.long.pf > 1 && s.short.pf < 1);
  assert.ok(s.byRegime.trend_up.pf > 1 && s.byRegime.range.pf < 1);
});

test('equityDD orders by exitTime before compounding', () => {
  // out of order input: big loss happens FIRST in time
  const trades = [mk(4,'BUY',100), mk(-1,'BUY',50), mk(-1,'BUY',60)];
  const { maxDDPct } = equityDD(trades, 0.01);
  // ordered: -1%, -1% (dd ~1.99%), then +4% -> maxDD ≈ 1.99%
  assert.ok(maxDDPct > 0.019 && maxDDPct < 0.021, `got ${maxDDPct}`);
});

test('mulberry32 is deterministic', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 5; i++) assert.strictEqual(a(), b());
});

test('bootstrapPF returns a CI containing the point PF for a clear edge', () => {
  const trades = [];
  for (let i = 0; i < 60; i++) trades.push(mk(i % 3 === 0 ? -1 : 1, 'BUY', i));
  const { lo, hi, median } = bootstrapPF(trades, 500, 42);
  assert.ok(lo > 1, `lo ${lo} should exceed 1 for a 2:1 win pattern`);
  assert.ok(lo <= median && median <= hi);
});
