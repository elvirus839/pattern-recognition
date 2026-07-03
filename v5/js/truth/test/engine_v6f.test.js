'use strict';

const test = require('node:test');
const assert = require('node:assert');
const v6f = require('../../engine_v6f.js');

// engine_v6f's getHTFBias signature is (candles, idx, h1Candles), not the
// (h1Candles, currentTime) shape the brief's recon assumed. currentTime is
// derived internally as candles[idx].time, so tests pass a minimal
// single-element `candles` array carrying the timestamp at index 0.
//
// Fixture-size note: getHTFBias aggregates H1 bars into H4 candles in
// batches of 4 (any trailing partial batch is truncated). calcEMA(closes,
// period) seeds from an SMA and only starts diverging from a shorter-period
// EMA once closes.length exceeds that period. With only 60 H1 bars (the
// brief's literal fixture) there are just 15 H4 bars, so
// calcEMA(closes, min(20,15)) and calcEMA(closes, min(50,15)) both collapse
// to period=15 on the SAME array -> ema20 === ema50 identically, and the
// function can only ever return 'range', regardless of whether the open bar
// leaks. Verified empirically (scratch probe): with 60 H1 bars the fixed
// and buggy filters produce the SAME 'range' result, so that fixture cannot
// detect the bug. Bumped to 91 closed H1 bars (+1 leaked) so h4.length > 20
// (ema20 and ema50 use different periods) and the leaked bar lands inside a
// *complete* trailing group of 4 (91 closed -> 22 H4 bars; +1 leaked -> 23
// H4 bars, un-truncated) so it actually pollutes the last H4 candle. This
// reproduces the documented divergence: fixed='range', buggy='bull'.
function makeFlatH1(count, T) {
  const h1 = [];
  for (let k = count; k >= 1; k--) {
    h1.push({ time: T - k * 3600, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1 });
  }
  return h1;
}

test('open H1 bar cannot leak into HTF bias', () => {
  const T = Date.UTC(2026, 5, 26, 12, 0) / 1000;
  const h1 = makeFlatH1(91, T);
  // Still-forming H1 bar: opens exactly AT T (not closed until T+3600).
  h1.push({ time: T, open: 100, high: 200, low: 100, close: 200, volume: 1 });
  const candles = [{ time: T }];

  const bias = v6f.getHTFBias(candles, 0, h1);

  // Closed-bar filter must exclude the bar opening at T; the closed series
  // is flat -> 'range'. If the open bar leaked in (legacy `c.time <=
  // currentTime`), it would land in the final H4 group, pushing that H4
  // candle's high/close to 200 and skewing ema20 well above ema50 -> 'bull'.
  assert.strictEqual(bias, 'range');
});

test('memo: repeated same-hour calls return identical value', () => {
  const T = Date.UTC(2026, 5, 27, 12, 0) / 1000; // distinct hour bucket from test 1
  const h1 = makeFlatH1(91, T);

  const a = v6f.getHTFBias([{ time: T }], 0, h1);
  const b = v6f.getHTFBias([{ time: T + 300 }], 0, h1); // same hour bucket, same H1 array length

  assert.strictEqual(a, b);
  assert.strictEqual(a, 'range');
});
