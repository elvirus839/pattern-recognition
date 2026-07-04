'use strict';
// Order-block retest: a displacement bar (|close-open| > disp*ATR14 at that
// bar) marks an impulsive move; its order block is the NEAREST bar strictly
// before it with the opposite body direction (a bullish displacement's OB is
// the nearest prior bearish-bodied bar, and vice versa). zone = [ob.low,
// ob.high]. BUY fires when price first RETURNS to touch the zone after a
// bullish displacement (signal bar low <= zone high) and the signal bar's
// close reclaims back above the zone (close > zone high), within `expiry`
// bars of the displacement. SELL mirrors on a bearish displacement / zone
// low.
//
// "Track the most recent unexpired OB per direction only (one zone each);
// consumed on first touch (signal or not)" is simulated by a forward pass
// over the window on every call: only the LATEST displacement's zone is
// ever "active" per direction - a fresh displacement always supersedes
// whatever zone (touched or not, expired or not) preceded it. The zone is
// retired the instant any bar touches it, whether or not that touch also
// closes back out (i.e. a touch-without-reclaim still consumes the zone).
//
// Resolved ambiguity (spec silent): if a BUY and a SELL both fire on the
// same signal bar, return null (ambiguous) - mirrors liq_sweep.js's
// explicit rule for its own analogous case.
//
// STATE: none kept in the closure - see liq_sweep.js's header comment for
// why cross-call index-keyed state is unsafe under --window. Recomputed
// fresh from the passed window (<=512 bars) on every call via one forward
// pass per direction.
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

function isDisplacement(w, k, disp) {
  const a = atr14(w, k);
  if (!(a > 0)) return false;
  return Math.abs(w[k].close - w[k].open) > disp * a;
}

// Nearest bar strictly before `dispIdx` with the opposite body direction
// (dispIsBull=true -> displacement is bullish, so we search for a bearish
// OB candidate; dispIsBull=false is the mirror). Bars with close===open
// (neither direction) are skipped, not treated as a match either way.
function findOB(w, dispIdx, dispIsBull) {
  for (let j = dispIdx - 1; j >= 0; j--) {
    const bullish = w[j].close > w[j].open;
    const bearish = w[j].close < w[j].open;
    if (dispIsBull && bearish) return j;
    if (!dispIsBull && bullish) return j;
  }
  return -1;
}

// Forward-simulates the single active zone for one direction across
// w[0..i]. Returns true iff a signal (BUY when bull=true, SELL when
// bull=false) fires exactly at bar i; false otherwise (including "touched
// but not reclaimed", which consumes the zone silently).
function scanDirection(w, i, disp, expiry, bull) {
  let active = null; // { d, lo, hi }
  for (let k = 0; k <= i; k++) {
    if (active) {
      if (k - active.d > expiry) {
        active = null;
      } else {
        const touched = bull ? (w[k].low <= active.hi) : (w[k].high >= active.lo);
        if (touched) {
          if (k === i) {
            const closesBack = bull ? (w[k].close > active.hi) : (w[k].close < active.lo);
            return closesBack;
          }
          active = null; // consumed before the signal bar - no fire
        }
      }
    }
    if (k >= 14) {
      const matches = bull ? (w[k].close > w[k].open) : (w[k].close < w[k].open);
      if (matches && isDisplacement(w, k, disp)) {
        const ob = findOB(w, k, bull);
        if (ob >= 0) active = { d: k, lo: w[ob].low, hi: w[ob].high };
      }
    }
  }
  return false;
}

function create(params = {}) {
  const disp = Number(params.disp ?? 1.5);
  const expiry = Number(params.expiry ?? 60);
  // Loud validation: see ema_trend.js's create() for why non-positive/
  // garbage param values must throw rather than silently coalesce.
  if (!(disp > 0)) throw new Error(`ob_retest: disp must be > 0, got ${params.disp}`);
  if (!(expiry > 0)) throw new Error(`ob_retest: expiry must be > 0, got ${params.expiry}`);
  const gate = params.gate || null;
  // Independent param (orthogonal to `gate`), default null (no filter).
  // Loud validation: an unrecognized value must throw, not be silently
  // ignored - see ema_trend.js's other params for why silent misconfiguration
  // is unacceptable here.
  const range = params.range ?? null;
  if (range !== null && range !== 'H4' && range !== 'D' && range !== 'W' && range !== 'M') {
    throw new Error(`ob_retest: range must be 'H4', 'D', 'W' or 'M', got ${JSON.stringify(params.range)}`);
  }
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < 14) return null;
      const c = w[i];
      const buy = scanDirection(w, i, disp, expiry, true);
      const sell = scanDirection(w, i, disp, expiry, false);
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
        isLimit: false, grade: 'A', patterns: ['ob_retest'], bar: i }];
    },
  };
}
module.exports = { create };
