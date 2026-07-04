'use strict';
// Prior-COMPLETED-period (4-Hour bucket / Day / ISO-Week / Month) high-low
// range lookup, for ICT premium/discount range context. Mirrors
// truth/regimes.js's shape and no-lookahead discipline exactly: a single
// O(n) pass groups bars by period key (per period type), then lookup(time)
// is a bounded (<=5 step) walk-back over those maps - same mechanism as
// regimeLookup's day walk-back, just generalized to four period types.
//
// "Prior completed" is strict: for the period CONTAINING `time`, only a
// period that has already ENDED (at or before that period's own start) can
// ever be returned - the in-progress period's own bars (even ones that
// chronologically precede `time` within the same 4h-bucket/day/week/month)
// never leak in, because the walk-back always starts at least one full
// period before the current one.
const H4 = 14400;
const DAY = 86400;
const WEEK = 7 * DAY;
const MAX_WALKBACK = 5;

// Start-of-UTC-4h-bucket containing `t` (same bucket convention as
// truth/load.js's resampleBars: bucket = floor(time/14400)*14400).
function h4Key(t) {
  return Math.floor(t / H4) * H4;
}

// Start-of-UTC-day containing `t` (unix seconds).
function dayKey(t) {
  return Math.floor(t / DAY) * DAY;
}

// Start-of-ISO-week (Monday 00:00 UTC) containing `t`.
function weekKey(t) {
  const d = dayKey(t);
  const dow = new Date(d * 1000).getUTCDay(); // 0=Sun..6=Sat
  const sinceMonday = dow === 0 ? 6 : dow - 1;
  return d - sinceMonday * DAY;
}

// Start-of-calendar-month (1st, 00:00 UTC) containing `t`.
function monthKey(t) {
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

// `steps` calendar months before month-key `key` (handles year rollover).
function monthKeyBack(key, steps) {
  const d = new Date(key * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - steps, 1) / 1000;
}

function buildPeriodMap(bars, keyFn) {
  const map = new Map();
  for (const b of bars) {
    const k = keyFn(b.time);
    const e = map.get(k);
    if (!e) map.set(k, { high: b.high, low: b.low });
    else {
      if (b.high > e.high) e.high = b.high;
      if (b.low < e.low) e.low = b.low;
    }
  }
  return map;
}

// Walk back from `curKey` using `stepFn(curKey, back)` for back=1..5,
// returning the first period found in `map`, or null if none of the 5
// prior candidates has any bars (gap deeper than the walk-back window).
function walkBack(map, curKey, stepFn) {
  for (let back = 1; back <= MAX_WALKBACK; back++) {
    const e = map.get(stepFn(curKey, back));
    if (e) return { high: e.high, low: e.low };
  }
  return null;
}

// buildRangeLookup(bars) -> lookup(time) -> { H4, D, W, M }, each either
// { high, low } for the prior completed period, or null if none exists
// within the walk-back window (e.g. series start). O(n) to build, O(1)
// (bounded-step) per lookup call.
function buildRangeLookup(bars) {
  const h4Map = buildPeriodMap(bars, h4Key);
  const dayMap = buildPeriodMap(bars, dayKey);
  const weekMap = buildPeriodMap(bars, weekKey);
  const monthMap = buildPeriodMap(bars, monthKey);

  return time => ({
    H4: walkBack(h4Map, h4Key(time), (k, back) => k - back * H4),
    D: walkBack(dayMap, dayKey(time), (k, back) => k - back * DAY),
    W: walkBack(weekMap, weekKey(time), (k, back) => k - back * WEEK),
    M: walkBack(monthMap, monthKey(time), (k, back) => monthKeyBack(k, back)),
  });
}

module.exports = { buildRangeLookup, h4Key, dayKey, weekKey, monthKey };
