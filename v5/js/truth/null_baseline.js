#!/usr/bin/env node
// Random-entry null baseline: same fills/exits/costs as the truth harness,
// entries chosen by seeded RNG instead of engine signals. Establishes the
// gross-PF floor implied by the exit geometry alone (PropTP ladder + BE +
// conservative intrabar). If v6's gross PF matches this floor, its signals
// carry ~zero information; below it, negative information.
// Usage: node truth/null_baseline.js <datadir> <asset[,asset...]> [trades=2000] [seed=42]
const path = require('path');
const { ASSETS } = require('./assets.js');
const { loadCosts, roundTripCostR } = require('./costs.js');
const { simulateExits } = require('./exits.js');
const { basicMetrics, mulberry32 } = require('./metrics2.js');
const { loadAsset } = require('./load.js');

const [datadir, assetsArg, nArg, seedArg] = process.argv.slice(2);
const N = Number(nArg || 2000);
const SEED = Number(seedArg || 42);
const COSTS = loadCosts();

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

for (const asset of assetsArg.split(',')) {
  const { m5 } = loadAsset(datadir, asset);
  if (!m5 || m5.length < 1000) { console.log(`${asset}: no data`); continue; }
  const rnd = mulberry32(SEED);
  const cost = COSTS[asset];
  const trades = [];
  const span = m5.length - 200;
  for (let t = 0; t < N; t++) {
    const i = 100 + Math.floor(rnd() * span);      // signal bar
    const dir = rnd() < 0.5 ? 'BUY' : 'SELL';
    const fillIdx = i + 1;                          // market at next open
    const fill = m5[fillIdx].open;
    const a = atr14(m5, i);
    if (!(a > 0)) continue;
    const sgn = dir === 'BUY' ? 1 : -1;
    const sl = fill - sgn * a;                      // 1-ATR stop (v6-typical scale)
    const risk = sgn * (fill - sl);
    const trade = {
      dir, entry: fill, sl,
      tp1: fill + sgn * risk, tp2: fill + sgn * 1.5 * risk, tp3: fill + sgn * 2 * risk,
    };
    const ex = simulateExits(trade, m5, fillIdx, { maxBars: 80 });
    const costR = roundTripCostR(cost, fill, risk);
    // basicMetrics() keys its PF/WR calc off the `netR` field (see metrics2.js) — storing
    // the gross result there lets us reuse it unmodified for the gross-PF pass below.
    trades.push({ dir, netR: ex.grossR, exitTime: ex.exitTime, outcome: ex.outcome });
    trades[trades.length - 1].netNet = ex.grossR - costR;
  }
  const gross = basicMetrics(trades);
  const net = basicMetrics(trades.map(t => ({ ...t, netR: t.netNet })));
  console.log(`${asset}: NULL gross PF ${gross.pf.toFixed(3)} net PF ${net.pf.toFixed(3)} ` +
    `wr ${(gross.wr * 100).toFixed(1)}% n=${trades.length} outcomes ${JSON.stringify(gross.outcomeDist)}`);
}
