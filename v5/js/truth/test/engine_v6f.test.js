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

// ── Fallback-path freshness (Critical fix verification) ────────────────────
//
// getHTFBias has two branches. PRIMARY (aligned H1 >= 50): result depends
// only on the closed-H1 set, which is constant within an hour bucket ->
// memoization is sound (see test above). FALLBACK (aligned H1 < 50,
// including h1Candles=[] — true for every crypto asset in the frozen
// dataset): the H4 proxy is built directly from `candles`/`idx`, so the
// result can change bar-to-bar WITHIN an hour. The bug: the old memo key
// (`hourBucket + ':' + h1Candles.length`) didn't distinguish primary from
// fallback, so two fallback calls in the same hour with the same
// h1Candles.length (e.g. both 0) collided on the same key and the second
// call silently returned the first call's stale cached bias — masking a
// mid-hour bias flip for up to ~55 minutes on crypto.
//
// This fixture (empirically derived via a scratch probe — see commands in
// the task-7 report) gives getHTFBias's fallback H4-proxy aggregator
// (48-bar M5 groups, up to 80 groups of lookback) a long flat run followed
// by a sharp ramp confined to the final ~12 M5 bars (one UTC hour): flat
// close=100 through bar 4490, then close += 2.0 per bar from 4491 onward.
// Probed with a fresh require-cache per bar (so no memo could interfere)
// this produces the bar-by-bar sequence 'range' x5 then 'bull' x7 across
// that hour, i.e. exactly the reviewer's repro shape
// ("fresh: range bull bull..." vs "memoized: range range range...").
function buildRampCandles(n, rampStartIdx, rampSlope, T0, barSec = 300) {
  const candles = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    if (i >= rampStartIdx) price += rampSlope;
    const time = T0 + i * barSec;
    candles.push({ time, open: price, high: price + 0.05, low: price - 0.05, close: price, volume: 1 });
  }
  return candles;
}

test('fallback path (empty h1Candles): memo must not mask an intra-hour bias flip', () => {
  const T0 = Date.UTC(2026, 5, 1, 0, 0) / 1000; // hour-aligned epoch
  const barSec = 300;
  const n = 4500; // well over the ~4000+ bars the fallback's 80-group H4 lookback needs

  // Locate the UTC-hour bucket containing the tail of the array, so the
  // whole ramp (and both probe indices) lands inside a single hour bucket.
  const lastHourBucket = Math.floor((T0 + (n - 1) * barSec) / 3600);
  let hourStartIdx = -1;
  for (let i = 0; i < n; i++) {
    if (Math.floor((T0 + i * barSec) / 3600) === lastHourBucket) { hourStartIdx = i; break; }
  }
  assert.ok(hourStartIdx >= 0 && n - hourStartIdx >= 6, 'need several M5 bars inside the target hour');

  const rampStartIdx = hourStartIdx + 3; // ramp starts a few bars into the hour
  const candles = buildRampCandles(n, rampStartIdx, 2.0, T0, barSec);

  const idxEarly = hourStartIdx;   // pre-ramp: flat history -> 'range'
  const idxLate  = n - 1;          // deep into the ramp, SAME hour bucket -> 'bull'
  assert.strictEqual(
    Math.floor(candles[idxEarly].time / 3600),
    Math.floor(candles[idxLate].time / 3600),
    'both probe indices must fall in the same UTC hour bucket'
  );

  // h1Candles = [] on every call: aligned H1 is always 0 < 50, so every
  // call takes the FALLBACK branch. Called sequentially in-process (no
  // require-cache reset needed) — with the fix, an empty/undersized
  // h1Candles never reads or writes the memo, so each call recomputes
  // fresh straight from `candles`/`idx`, matching the per-bar-fresh probe.
  const biasEarly = v6f.getHTFBias(candles, idxEarly, []);
  const biasLate  = v6f.getHTFBias(candles, idxLate, []);

  assert.strictEqual(biasEarly, 'range');
  // This is the crux: pre-fix, biasLate would incorrectly equal biasEarly
  // ('range'), because both calls share memo key `hourBucket + ':0'`. The
  // fix means biasLate reflects the fresh state of the ramp instead.
  assert.strictEqual(biasLate, 'bull');
  assert.notStrictEqual(biasLate, biasEarly);
});
