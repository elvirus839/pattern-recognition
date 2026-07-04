'use strict';
// EMA(fast/slow) trend-follow: BUY when fast crosses above slow on the signal
// bar and close > fast; SELL mirror. Stop = stopatr * ATR14. No pattern
// detection - this is a CONTROL-CLASS candidate per the Phase 0 verdict.
const { calcEMA } = require('../../engine_v4.js');   // verified export name in engine_v4.js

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

function create(params = {}) {
  const fast = Number(params.fast ?? 20);
  const slow = Number(params.slow ?? 50);
  const stopatr = Number(params.stopatr ?? 2);
  // Loud validation: an explicit-but-empty/garbage param value (e.g.
  // `?stopatr=` or a non-numeric value) coalesces past `?? default` (only
  // nullish short-circuits) and silently becomes NaN/0 - which for stopatr
  // means a zero-width stop (every trade instantly stopped out). Fail fast
  // instead of producing that silently-broken backtest.
  if (!(fast > 0)) throw new Error(`ema_trend: fast must be > 0, got ${params.fast}`);
  if (!(slow > 0)) throw new Error(`ema_trend: slow must be > 0, got ${params.slow}`);
  if (!(stopatr > 0)) throw new Error(`ema_trend: stopatr must be > 0, got ${params.stopatr}`);
  const gate = params.gate || null;
  const volwin = Number(params.volwin ?? 100);
  const volpct = Number(params.volpct ?? 0.6);
  if (gate === 'volexp') {
    if (!(volwin > 14)) throw new Error(`ema_trend: volwin must be > 14, got ${params.volwin}`);
    if (!(volpct > 0 && volpct <= 1)) throw new Error(`ema_trend: volpct must be in (0,1], got ${params.volpct}`);
  }
  // Independent param (orthogonal to `gate`), default null (no filter).
  // Loud validation: an unrecognized value must throw, not be silently
  // ignored - see ema_trend's other params for why silent misconfiguration
  // is unacceptable here.
  const range = params.range ?? null;
  if (range !== null && range !== 'H4' && range !== 'D' && range !== 'W' && range !== 'M') {
    throw new Error(`ema_trend: range must be 'H4', 'D', 'W' or 'M', got ${JSON.stringify(params.range)}`);
  }
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < slow + 15) return null;
      const closes = w.slice(0, i + 1).map(c => c.close);
      const prev = closes.slice(0, -1);
      const fNow = calcEMA(closes, fast), sNow = calcEMA(closes, slow);
      const fPrev = calcEMA(prev, fast), sPrev = calcEMA(prev, slow);
      const c = w[i];
      let dir = null;
      if (fPrev <= sPrev && fNow > sNow && c.close > fNow) dir = 'BUY';
      if (fPrev >= sPrev && fNow < sNow && c.close < fNow) dir = 'SELL';
      if (!dir) return null;
      if (gate === 'trend') {
        if (dir === 'BUY' && ctx.regime !== 'trend_up') return null;
        if (dir === 'SELL' && ctx.regime !== 'trend_down') return null;
      }
      if (gate === 'volexp') {
        if (i < volwin + 14) return null;
        // ATR14 at each of the trailing volwin bars ending at the signal bar
        // (exactly volwin values — rank = fraction <= current). One rolling TR pass.
        // Percentile rank of the signal bar's ATR must be >= volpct.
        // Pre-registered: volwin=100, volpct=0.6, not tuned.
        const tr = idx => Math.max(w[idx].high - w[idx].low,
          Math.abs(w[idx].high - w[idx - 1].close),
          Math.abs(w[idx].low - w[idx - 1].close));
        const first = i - volwin - 12;              // TR range start (needs idx-1 >= first-1 >= 0)
        let s = 0;
        const atrs = [];
        for (let k = first; k <= i; k++) {
          s += tr(k);
          if (k - first >= 14) s -= tr(k - 14);
          if (k - first >= 13) atrs.push(s / 14);   // ATR14 ending at k
        }
        const cur = atrs[atrs.length - 1];
        let le = 0;
        for (const v of atrs) if (v <= cur) le++;
        if (le / atrs.length < volpct) return null;
      }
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
      return [{ dir, entry: c.close, sl: c.close - sgn * stopatr * a,
        isLimit: false, grade: 'A', patterns: ['ema_trend'], bar: i }];
    },
  };
}
module.exports = { create };
