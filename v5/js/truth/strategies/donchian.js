'use strict';
// Donchian(period) breakout: BUY when close breaks above the highest high of
// the prior `period` bars; SELL mirror on the lowest low. Stop = stopatr *
// ATR14. Fires once per breakout run - state (`lastDir`) tracks the
// currently-active breakout direction so a sustained trend doesn't re-signal
// every bar, only on the bar where the direction changes.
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
  const period = Number(params.period ?? 20);
  const stopatr = Number(params.stopatr ?? 2);
  const gate = params.gate || null;
  let lastDir = null;
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < period + 15) return null;
      const c = w[i];
      let hi = -Infinity, lo = Infinity;
      for (let k = i - period; k <= i - 1; k++) {
        if (w[k].high > hi) hi = w[k].high;
        if (w[k].low < lo) lo = w[k].low;
      }
      let dir = null;
      if (c.close > hi) dir = 'BUY';
      else if (c.close < lo) dir = 'SELL';
      if (!dir) return null;
      if (dir === lastDir) return null;        // already in this breakout run
      if (gate === 'trend') {
        if (dir === 'BUY' && ctx.regime !== 'trend_up') return null;
        if (dir === 'SELL' && ctx.regime !== 'trend_down') return null;
      }
      const a = atr14(w, i);
      if (!(a > 0)) return null;
      lastDir = dir;                            // advance state ONLY when the
                                                 // signal actually fires; a
                                                 // gate/ATR-suppressed bar must
                                                 // leave state untouched so a
                                                 // later bar of the SAME run can
                                                 // still fire once the gate opens
      const sgn = dir === 'BUY' ? 1 : -1;
      return [{ dir, entry: c.close, sl: c.close - sgn * stopatr * a,
        isLimit: false, grade: 'A', patterns: ['donchian'], bar: i }];
    },
  };
}
module.exports = { create };
