// Honest metrics. No annualized Sharpe (legacy's sqrt(252*78) per-trade
// annualization was meaningless). DD is computed on the time-ordered
// closed-trade equity curve at fixed fractional risk.
function basicMetrics(trades) {
  if (!trades || trades.length < 5) return null;
  let posR = 0, negR = 0, wins = 0, consec = 0, maxConsecLoss = 0, sumR = 0;
  const outcomeDist = {};
  for (const t of trades) {
    sumR += t.netR;
    if (t.netR > 0) { posR += t.netR; wins++; consec = 0; }
    else { negR += -t.netR; consec++; if (consec > maxConsecLoss) maxConsecLoss = consec; }
    outcomeDist[t.outcome] = (outcomeDist[t.outcome] || 0) + 1;
  }
  const pf = negR === 0 ? 99 : Math.min(99, posR / negR);
  return {
    trades: trades.length, pf, wr: wins / trades.length,
    avgR: sumR / trades.length, netR: sumR, maxConsecLoss, outcomeDist,
  };
}

function splitMetrics(trades) {
  const byRegime = {};
  for (const t of trades) {
    const r = t.regime || 'unknown';
    (byRegime[r] = byRegime[r] || []).push(t);
  }
  const out = {
    all: basicMetrics(trades),
    long: basicMetrics(trades.filter(t => t.dir === 'BUY')),
    short: basicMetrics(trades.filter(t => t.dir === 'SELL')),
    byRegime: {},
    longCount: trades.filter(t => t.dir === 'BUY').length,
    shortCount: trades.filter(t => t.dir === 'SELL').length,
  };
  for (const [r, ts] of Object.entries(byRegime)) out.byRegime[r] = basicMetrics(ts);
  return out;
}

function equityDD(trades, riskPct = 0.01) {
  const ordered = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  let eq = 1, peak = 1, maxDDPct = 0;
  for (const t of ordered) {
    eq *= 1 + t.netR * riskPct;
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak;
    if (dd > maxDDPct) maxDDPct = dd;
  }
  return { maxDDPct, endEquity: eq };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrapPF(trades, n = 1000, seed = 42) {
  const rnd = mulberry32(seed);
  const pfs = [];
  for (let k = 0; k < n; k++) {
    let posR = 0, negR = 0;
    for (let i = 0; i < trades.length; i++) {
      const t = trades[Math.floor(rnd() * trades.length)];
      if (t.netR > 0) posR += t.netR; else negR += -t.netR;
    }
    pfs.push(negR === 0 ? 99 : Math.min(99, posR / negR));
  }
  pfs.sort((a, b) => a - b);
  const q = p => pfs[Math.min(pfs.length - 1, Math.floor(p * pfs.length))];
  return { lo: q(0.025), hi: q(0.975), median: q(0.5) };
}

module.exports = { basicMetrics, splitMetrics, equityDD, bootstrapPF, mulberry32 };
