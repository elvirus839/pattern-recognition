'use strict';
// Fair-value-gap fill/continuation: a 3-bar bull FVG anchored at bar k
// exists when bars[k-2].high < bars[k].low and the gap size (bars[k].low -
// bars[k-2].high) is >= mingap*ATR14 at k; a bear FVG mirrors on
// bars[k-2].low > bars[k].high. BUY fires when price first retraces INTO
// the gap (signal bar low <= gap top) and the signal bar closes back above
// the gap top, within `expiry` bars of the gap bar k. SELL mirrors on the
// gap bottom.
//
// "Track the most recent unfilled FVG per direction, expiring after
// `expiry` bars ... consumed on first entry into it" uses the same
// forward-simulation-per-call approach as ob_retest.js (only the latest
// gap is ever "active" per direction; a fresh gap supersedes whatever came
// before it; the gap is retired the instant price first enters it, whether
// or not that entry also closes back out). See liq_sweep.js's header
// comment for why no cross-call state is kept.
//
// Resolved ambiguity (spec silent): simultaneous BUY+SELL on the same
// signal bar returns null - mirrors liq_sweep.js's explicit rule.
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

function isBullFVG(w, k, mingap) {
  const a = atr14(w, k);
  if (!(a > 0)) return false;
  const gap = w[k].low - w[k - 2].high;
  return w[k - 2].high < w[k].low && gap >= mingap * a;
}

function isBearFVG(w, k, mingap) {
  const a = atr14(w, k);
  if (!(a > 0)) return false;
  const gap = w[k - 2].low - w[k].high;
  return w[k - 2].low > w[k].high && gap >= mingap * a;
}

// Forward-simulates the single active gap for one direction across
// w[0..i]. Returns true iff a signal fires exactly at bar i.
function scanDirection(w, i, mingap, expiry, bull) {
  let active = null; // { k, lo, hi } - gap = [lo, hi]
  for (let idx = 0; idx <= i; idx++) {
    if (active) {
      if (idx - active.k > expiry) {
        active = null;
      } else {
        const touched = bull ? (w[idx].low <= active.hi) : (w[idx].high >= active.lo);
        if (touched) {
          if (idx === i) {
            const closesBack = bull ? (w[idx].close > active.hi) : (w[idx].close < active.lo);
            return closesBack;
          }
          active = null; // consumed before the signal bar - no fire
        }
      }
    }
    if (idx >= 14) {
      const isGap = bull ? isBullFVG(w, idx, mingap) : isBearFVG(w, idx, mingap);
      if (isGap) {
        active = bull
          ? { k: idx, lo: w[idx - 2].high, hi: w[idx].low }
          : { k: idx, lo: w[idx].high, hi: w[idx - 2].low };
      }
    }
  }
  return false;
}

function create(params = {}) {
  const mingap = Number(params.mingap ?? 0.25);
  const expiry = Number(params.expiry ?? 60);
  // Loud validation: see ema_trend.js's create() for why non-positive/
  // garbage param values must throw rather than silently coalesce.
  if (!(mingap > 0)) throw new Error(`fvg_fill: mingap must be > 0, got ${params.mingap}`);
  if (!(expiry > 0)) throw new Error(`fvg_fill: expiry must be > 0, got ${params.expiry}`);
  const gate = params.gate || null;
  // Independent param (orthogonal to `gate`), default null (no filter).
  // Loud validation: an unrecognized value must throw, not be silently
  // ignored - see this module's other params for why silent
  // misconfiguration is unacceptable here.
  const range = params.range ?? null;
  if (range !== null && range !== 'H4' && range !== 'D' && range !== 'W' && range !== 'M') {
    throw new Error(`fvg_fill: range must be 'H4', 'D', 'W' or 'M', got ${JSON.stringify(params.range)}`);
  }
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < 14) return null;
      const c = w[i];
      const buy = scanDirection(w, i, mingap, expiry, true);
      const sell = scanDirection(w, i, mingap, expiry, false);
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
        isLimit: false, grade: 'A', patterns: ['fvg_fill'], bar: i }];
    },
  };
}
module.exports = { create };
