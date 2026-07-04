#!/usr/bin/env node
// Random-entry null baseline: same fills/exits/costs as the truth harness,
// entries chosen by seeded RNG instead of engine signals. Establishes the
// gross-PF floor implied by the exit geometry alone (stop/bracket ladder +
// BE + conservative intrabar). If v6's gross PF matches this floor, its
// signals carry ~zero information; below it, negative information.
// Usage: node truth/null_baseline.js --datadir=<dir> --assets=<a[,a...]>
//   [--n=2000] [--seed=42] [--tf=M5] [--stopatr=1.0] [--bracket=1,1.5,2|trail]
//   [--maxbars=80] [--end=YYYY-MM-DD] [--start=YYYY-MM-DD]
const { ASSETS } = require('./assets.js');
const { loadCosts, roundTripCostR } = require('./costs.js');
const { simulateExits } = require('./exits.js');
const { basicMetrics, mulberry32 } = require('./metrics2.js');
const { loadAsset, filterEnd, filterStart } = require('./load.js');
const { parseBracket } = require('./engines.js');
const { parseArg } = require('./cli.js');

function arg(n, d) {
  return parseArg(process.argv, n, d);
}

const datadir = arg('datadir');
const assetsArg = arg('assets');
if (!datadir || !assetsArg) {
  console.error('usage: node truth/null_baseline.js --datadir=<dir> --assets=<a[,a...]> ' +
    '[--n=2000] [--seed=42] [--tf=M5] [--stopatr=1.0] [--bracket=1,1.5,2|trail] ' +
    '[--maxbars=80] [--end=YYYY-MM-DD] [--start=YYYY-MM-DD]');
  process.exit(1);
}
const N = Number(arg('n', '2000'));
const SEED = Number(arg('seed', '42'));
const TF = arg('tf', 'M5');
const STOP_ATR = Number(arg('stopatr', '1.0'));
const BRACKET = parseBracket(arg('bracket', '1,1.5,2'));
const END = arg('end', null);
const MAXBARS = Number(arg('maxbars', '80'));
const START = arg('start', null);
// Minimum bar count to run an asset (default preserves the long-standing
// 1000-bar guard). Short evaluation windows (e.g. the 3-month holdout,
// ~540 H4 bars) need this lowered explicitly via --minbars.
const MINBARS = Number(arg('minbars', '1000'));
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
  const { bars: rawBars } = loadAsset(datadir, asset, { tf: TF });
  const bars0 = END ? filterEnd(rawBars, END) : rawBars;
  const bars = START ? filterStart(bars0, START) : bars0;
  if (!bars || bars.length < MINBARS) { console.log(`${asset}: no data`); continue; }
  const rnd = mulberry32(SEED);
  const cost = COSTS[asset];
  const trades = [];
  const span = bars.length - 200;
  for (let t = 0; t < N; t++) {
    const i = 100 + Math.floor(rnd() * span);      // signal bar
    const dir = rnd() < 0.5 ? 'BUY' : 'SELL';
    const fillIdx = i + 1;                          // market at next open
    const fill = bars[fillIdx].open;
    const a = atr14(bars, i);
    if (!(a > 0)) continue;
    const sgn = dir === 'BUY' ? 1 : -1;
    const sl = fill - sgn * a * STOP_ATR;           // ATR stop (configurable multiple)
    const risk = sgn * (fill - sl);
    const isTrail = BRACKET === 'trail';
    const trade = isTrail
      ? { dir, entry: fill, sl }
      : { dir, entry: fill, sl,
          tp1: fill + sgn * BRACKET[0] * risk,
          tp2: fill + sgn * BRACKET[1] * risk,
          tp3: fill + sgn * BRACKET[2] * risk };
    const ex = simulateExits(trade, bars, fillIdx,
      isTrail ? { maxBars: MAXBARS, trail: { r: 2 } } : { maxBars: MAXBARS });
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
