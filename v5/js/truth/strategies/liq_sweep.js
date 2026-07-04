'use strict';
// Liquidity-sweep reversal: pivot high/low of length `pivot` (bar k is a
// pivot low iff its low is the STRICT minimum of bars [k-pivot, k+pivot];
// pivot high mirrors on highs). Only CONFIRMED pivots count (k+pivot <= the
// signal bar i - a strategy must never look past the signal bar, see the
// no-lookahead test in ict_primitives.test.js). Search the most recent
// confirmed pivot within the trailing `look` bars before the signal bar.
// BUY: the signal bar's low sweeps (trades) below the most recent confirmed
// pivot low but its close reclaims back above it (fade the sweep - a fake
// breakdown). SELL mirrors on a pivot-high sweep.
//
// Resolved ambiguity (spec silent): if both a pivot-low sweep AND a
// pivot-high sweep are found on the very same signal bar, the setup is
// ambiguous - return null. The pre-reg states this rule explicitly for
// liq_sweep; ob_retest.js and fvg_fill.js mirror the same stance for their
// own simultaneous-BUY/SELL edge case, for consistency across the wave.
//
// STATE: none. Every call recomputes the pivot search from scratch against
// whatever window `w` it is given. Window is <= 512 bars per the harness
// (backtest_truth.js ~line 88-89: `start = i+1-winCap`, `w = m5.slice(start,
// i+1)`) - absolute indices shift across calls when --window caps the
// slice, so any cross-call index-keyed state would silently point at the
// wrong bars. Recomputing per-call sidesteps that entirely; O(window) work
// per call is cheap and matches ema_trend.js/donchian.js's own style.
const { inKillZone } = require('./kz.js');

function atr14(bars, i) {
  let s = 0;
  for (let k = i - 13; k <= i; k++) {
    const tr = Math.max(bars[k].high - bars[k].low,
      Math.abs(bars[k].high - bars[k - 1].close),
      Math.abs(bars[k].low - bars[k - 1].close));
    s += tr;
  }
  return s / 14;
}

function isPivotLow(w, k, pivot) {
  const lo = w[k].low;
  for (let j = k - pivot; j <= k + pivot; j++) {
    if (j === k) continue;
    if (w[j].low <= lo) return false; // strict minimum - any tie disqualifies
  }
  return true;
}

function isPivotHigh(w, k, pivot) {
  const hi = w[k].high;
  for (let j = k - pivot; j <= k + pivot; j++) {
    if (j === k) continue;
    if (w[j].high >= hi) return false; // strict maximum
  }
  return true;
}

// Most recent CONFIRMED pivot: confirmation requires k+pivot <= i (no
// lookahead past the signal bar). Searched from the most recent possible
// confirmed bar (k = i - pivot) backward to the trailing `look` bound,
// never further back than k = pivot (so k - pivot stays within the window).
function findRecentPivot(w, i, pivot, look, isPivotFn) {
  const hi = i - pivot;
  const lo = Math.max(pivot, i - look);
  for (let k = hi; k >= lo; k--) {
    if (isPivotFn(w, k, pivot)) return k;
  }
  return -1;
}

function create(params = {}) {
  const pivot = Number(params.pivot ?? 10);
  const look = Number(params.look ?? 50);
  // Loud validation: see ema_trend.js's create() for why an explicit-but-
  // empty/garbage param value must throw rather than silently coalesce to
  // NaN/0 (only nullish short-circuits `??`, so `?pivot=` or a typo'd value
  // sails past the default and becomes 0/NaN via Number(...)).
  if (!(pivot > 0)) throw new Error(`liq_sweep: pivot must be > 0, got ${params.pivot}`);
  if (!(look > 0)) throw new Error(`liq_sweep: look must be > 0, got ${params.look}`);
  const gate = params.gate || null;
  // Independent param (orthogonal to `gate`), default null (no filter).
  // Loud validation: an unrecognized value must throw, not be silently
  // ignored - see ema_trend.js's other params for why silent misconfiguration
  // is unacceptable here.
  const range = params.range ?? null;
  if (range !== null && range !== 'H4' && range !== 'D' && range !== 'W' && range !== 'M') {
    throw new Error(`liq_sweep: range must be 'H4', 'D', 'W' or 'M', got ${JSON.stringify(params.range)}`);
  }
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < Math.max(14, 2 * pivot)) return null;
      const c = w[i];

      let buy = false, sell = false;
      const plIdx = findRecentPivot(w, i, pivot, look, isPivotLow);
      if (plIdx >= 0) {
        const pl = w[plIdx].low;
        if (c.low < pl && c.close > pl) buy = true;
      }
      const phIdx = findRecentPivot(w, i, pivot, look, isPivotHigh);
      if (phIdx >= 0) {
        const ph = w[phIdx].high;
        if (c.high > ph && c.close < ph) sell = true;
      }
      if (buy && sell) return null;            // ambiguous - see header comment
      let dir = null;
      if (buy) dir = 'BUY';
      else if (sell) dir = 'SELL';
      if (!dir) return null;

      if (gate === 'kz' && !inKillZone(c)) return null;

      if (range) {
        // Premium/discount range context (wave-6): the prior COMPLETED
        // period's high-low range, supplied by the harness via ctx.ranges
        // (truth/ranges.js). No completed prior period (series start) ->
        // suppress rather than fire ungated.
        const r = ctx.ranges?.[range];
        if (!r) return null;
        const mid = (r.high + r.low) / 2;
        if (dir === 'BUY' && !(c.close < mid)) return null;
        if (dir === 'SELL' && !(c.close > mid)) return null;
      }

      const a = atr14(w, i);
      if (!(a > 0)) return null;
      const sgn = dir === 'BUY' ? 1 : -1;
      return [{ dir, entry: c.close, sl: c.close - sgn * 2 * a,
        isLimit: false, grade: 'A', patterns: ['liq_sweep'], bar: i }];
    },
  };
}
module.exports = { create };
