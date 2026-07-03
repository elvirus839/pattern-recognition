const test = require('node:test');
const assert = require('node:assert');
const { resolveEntryFill } = require('../fills.js');

const B = (o, h, l, c, t) => ({ open: o, high: h, low: l, close: c, time: t });

test('market order fills at next bar open', () => {
  const bars = [B(100, 101, 99, 100, 0), B(100.5, 102, 100, 101, 300)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 100, isLimit: false }, bars, 0);
  assert.deepStrictEqual(r, { filled: true, fillBarIdx: 1, fillPrice: 100.5 });
});

test('BUY limit fills only when a later bar trades down to entry', () => {
  const bars = [B(100,101,99.5,100,0), B(100,101,99.6,100.5,300), B(100.4,100.6,98.9,99,600)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 99.2, isLimit: true }, bars, 0);
  assert.strictEqual(r.filled, true);
  assert.strictEqual(r.fillBarIdx, 2);        // bar 1 low 99.6 > 99.2, no fill
  assert.strictEqual(r.fillPrice, 99.2);      // no price improvement modeled
});

test('SELL limit fills when a later bar trades up to entry', () => {
  const bars = [B(100,101,99,100,0), B(100,102.5,99.8,102,300)];
  const r = resolveEntryFill({ dir: 'SELL', entry: 102.2, isLimit: true }, bars, 0);
  assert.deepStrictEqual(r, { filled: true, fillBarIdx: 1, fillPrice: 102.2 });
});

test('limit expires unfilled after validityBars', () => {
  const bars = [B(100,101,99.5,100,0)];
  for (let i = 1; i <= 15; i++) bars.push(B(100,101,99.5,100, i * 300)); // never reaches 99
  const r = resolveEntryFill({ dir: 'BUY', entry: 99, isLimit: true }, bars, 0, { validityBars: 12 });
  assert.deepStrictEqual(r, { filled: false });
});

test('market order at end of data does not fill', () => {
  const bars = [B(100,101,99,100,0)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 100, isLimit: false }, bars, 0);
  assert.deepStrictEqual(r, { filled: false });
});
