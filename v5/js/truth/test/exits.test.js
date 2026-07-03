const test = require('node:test');
const assert = require('node:assert');
const { simulateExits } = require('../exits.js');

const B = (o,h,l,c,t) => ({ open:o, high:h, low:l, close:c, time:t });
// BUY entry 100, sl 99 (risk 1), tp1 101, tp2 101.5, tp3 102
const T = { dir:'BUY', entry:100, sl:99, tp1:101, tp2:101.5, tp3:102 };

test('straight loss: -1R', () => {
  const bars = [B(100,100.2,98.9,99,0)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'sl');
  assert.ok(Math.abs(r.grossR - (-1)) < 1e-9);
});

test('full ladder: 0.5*1R + 0.3*1.5R + 0.2*2R = 1.35R', () => {
  const bars = [B(100,100.5,99.9,100.4,0), B(100.4,102.1,100.3,102,300)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'tp3');
  assert.ok(Math.abs(r.grossR - 1.35) < 1e-9, `got ${r.grossR}`);
});

test('tp1 then BE stop-out: +0.5R', () => {
  const bars = [B(100,101.2,99.9,101,0), B(101,101.2,99.95,100,300)];
  // bar0 hits tp1 AND retraces through entry (low 99.9 < 100) -> conservative same-bar BE booking
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'be_exit');
  assert.strictEqual(r.ambiguity, 1);
  assert.ok(Math.abs(r.grossR - 0.5) < 1e-9);
});

test('tp1 clean, BE stop next bar: +0.5R, no ambiguity', () => {
  const bars = [B(100,101.2,100.05,101,0), B(101,101.3,99.9,100,300)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'be_exit');
  assert.strictEqual(r.ambiguity, 0);
  assert.ok(Math.abs(r.grossR - 0.5) < 1e-9);
});

test('timeout marks remaining to close', () => {
  // never reaches tp1 or sl; closes at 100.4 => 0.4R on full size
  const bars = [B(100,100.5,99.8,100.4,0), B(100.4,100.6,100.1,100.4,300)];
  const r = simulateExits(T, bars, 0, { maxBars: 2 });
  assert.strictEqual(r.outcome, 'timeout');
  assert.ok(Math.abs(r.grossR - 0.4) < 1e-9);
});

test('end of data before maxBars elapses marks remaining to close as eod', () => {
  // only 2 bars available but maxBars 10 -> data ran out -> 'eod'
  const bars = [B(100,100.5,99.8,100.2,0), B(100.2,100.6,99.9,100.3,300)];
  const r = simulateExits(T, bars, 0, { maxBars: 10 });
  assert.strictEqual(r.outcome, 'eod');
  // full position marked to last close: (100.3-100)/1 = 0.3R
  assert.ok(Math.abs(r.grossR - 0.3) < 1e-9, `got ${r.grossR}`);
});

test('tp1 then timeout marks remaining 50% to close', () => {
  // bar0: clean tp1 (low above entry). bar1: drifts, closes 100.6
  const bars = [B(100,101.2,100.05,101,0), B(101,101.2,100.4,100.6,300)];
  const r = simulateExits(T, bars, 0, { maxBars: 2 });
  assert.strictEqual(r.outcome, 'tp1_timeout');
  // 0.5*1R + 0.5*0.6R = 0.8R
  assert.ok(Math.abs(r.grossR - 0.8) < 1e-9, `got ${r.grossR}`);
});

test('SELL mirror: full ladder 1.35R', () => {
  const S = { dir:'SELL', entry:100, sl:101, tp1:99, tp2:98.5, tp3:98 };
  const bars = [B(100,100.1,99.6,99.7,0), B(99.7,99.8,97.9,98,300)];
  const r = simulateExits(S, bars, 0);
  assert.strictEqual(r.outcome, 'tp3');
  assert.ok(Math.abs(r.grossR - 1.35) < 1e-9);
});

test('R computed from actual prices, not hardcoded (wide tp1)', () => {
  const W = { dir:'BUY', entry:100, sl:99, tp1:101.8, tp2:102, tp3:102.2 };
  const bars = [B(100,101.9,100.05,101.8,0), B(101.8,101.9,99.9,100,300)];
  const r = simulateExits(W, bars, 0);
  // 0.5 * 1.8R banked, remainder BE => 0.9R (legacy would credit 0.5R)
  assert.ok(Math.abs(r.grossR - 0.9) < 1e-9, `got ${r.grossR}`);
});
