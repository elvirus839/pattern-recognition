#!/usr/bin/env node
// Prop-challenge Monte Carlo (wave-4 Arm 2, prereg
// docs/superpowers/plans/2026-07-04-phase1-wave4-fx-m15.md).
// Seeded bootstrap over an empirical per-trade netR pool.
//
// Model + assumptions (deliberate, documented):
//  - Trades are sequential i.i.d. draws from the pool (no overlap, no
//    autocorrelation). Fixed-fractional sizing on INITIAL balance: each trade
//    moves equity by risk% * netR points on a base-100 scale (no compounding —
//    standard prop-challenge math).
//  - Max drawdown is STATIC (Audacity Ability Challenge: equity floor =
//    100 - maxdd, measured from initial balance).
//  - Daily drawdown is NOT simulated intraday; it is enforced as a sizing
//    constraint: assumed worst case `daytrades` losing trades in one day
//    => daytrades * risk must be <= dailydd. The tool warns when violated.
//  - Unlimited time (Audacity); paths run to a barrier, capped at
//    --maxtrades (counted as 'timeout', reported separately).
//  - Phase 2 chained independently with its own rules, same pool.
//
// Usage:
//  node truth/prop_mc.js --pool=<file.json>            (JSON array of netR)
//    [--risk=0.5,1,1.5,2] [--paths=10000] [--seed=42] [--maxtrades=10000]
//    [--target=10 --maxdd=15 --dailydd=7.5]            (phase 1)
//    [--target2=5 --maxdd2=10 --dailydd2=5]            (phase 2)
//    [--daytrades=3] [--zeroedge]
// --zeroedge: shift the pool by a constant (bisection) so net PF = 1.0 —
//   the "what do the rules give away for free" baseline.
'use strict';
const fs = require('fs');
const { parseArg } = require('./cli.js');
const { mulberry32 } = require('./metrics2.js');

function pf(pool) {
  let up = 0, dn = 0;
  for (const r of pool) { if (r > 0) up += r; else dn += -r; }
  return dn === 0 ? Infinity : up / dn;
}
function shiftToPF1(pool) {
  let lo = -2, hi = 2;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    (pf(pool.map(r => r - mid)) > 1) ? lo = mid : hi = mid;
  }
  const c = (lo + hi) / 2;
  return pool.map(r => r - c);
}

function simPhase(pool, rnd, { risk, target, maxdd, maxtrades }) {
  let eq = 100;
  const goal = 100 + target, floor = 100 - maxdd;
  for (let t = 1; t <= maxtrades; t++) {
    eq += risk * pool[Math.floor(rnd() * pool.length)];
    if (eq >= goal) return { pass: true, trades: t };
    if (eq <= floor) return { pass: false, trades: t };
  }
  return { pass: false, trades: maxtrades, timeout: true };
}

function main() {
  const poolFile = parseArg(process.argv, 'pool');
  if (!poolFile) { console.error('need --pool=<file.json>'); process.exit(1); }
  let pool = JSON.parse(fs.readFileSync(poolFile, 'utf8'));
  if (!Array.isArray(pool) || pool.length < 30) throw new Error('pool must be an array of >=30 netR values');
  const zero = parseArg(process.argv, 'zeroedge', null) !== null;
  if (zero) pool = shiftToPF1(pool);
  const risks = parseArg(process.argv, 'risk', '0.5,1,1.5,2').split(',').map(Number);
  const paths = Number(parseArg(process.argv, 'paths', '10000'));
  const seed = Number(parseArg(process.argv, 'seed', '42'));
  const maxtrades = Number(parseArg(process.argv, 'maxtrades', '10000'));
  const p1 = { target: Number(parseArg(process.argv, 'target', '10')),
    maxdd: Number(parseArg(process.argv, 'maxdd', '15')),
    dailydd: Number(parseArg(process.argv, 'dailydd', '7.5')) };
  const p2 = { target: Number(parseArg(process.argv, 'target2', '5')),
    maxdd: Number(parseArg(process.argv, 'maxdd2', '10')),
    dailydd: Number(parseArg(process.argv, 'dailydd2', '5')) };
  const daytrades = Number(parseArg(process.argv, 'daytrades', '3'));

  console.log(`pool ${poolFile}: n=${pool.length} netPF=${pf(pool).toFixed(3)} ` +
    `mean=${(pool.reduce((a, b) => a + b, 0) / pool.length).toFixed(4)}R${zero ? ' (zero-edge shifted)' : ''}`);
  console.log(`rules P1 target=${p1.target}% maxdd=${p1.maxdd}% | P2 target=${p2.target}% maxdd=${p2.maxdd}% | paths=${paths} seed=${seed}`);
  console.log('risk% | dailyDD-ok | P(pass P1) | med trades P1 | P(pass P2) | P(both) | E[attempts/pass]');
  for (const risk of risks) {
    const rnd = mulberry32(seed);
    const ddok1 = daytrades * risk <= p1.dailydd, ddok2 = daytrades * risk <= p2.dailydd;
    let w1 = 0, w2 = 0, t1s = [], to = 0;
    for (let p = 0; p < paths; p++) {
      const r1 = simPhase(pool, rnd, { risk, ...p1, maxtrades });
      if (r1.timeout) to++;
      if (r1.pass) { w1++; t1s.push(r1.trades); }
      const r2 = simPhase(pool, rnd, { risk, ...p2, maxtrades });
      if (r2.pass) w2++;
    }
    t1s.sort((a, b) => a - b);
    const P1 = w1 / paths, P2 = w2 / paths, both = P1 * P2;
    console.log(`${String(risk).padStart(4)}  | ${ddok1 && ddok2 ? 'yes' : 'NO '}        | ${(P1 * 100).toFixed(1).padStart(8)}% | ` +
      `${String(t1s.length ? t1s[Math.floor(t1s.length / 2)] : '-').padStart(12)} | ${(P2 * 100).toFixed(1).padStart(8)}% | ` +
      `${(both * 100).toFixed(1).padStart(6)}% | ${both > 0 ? (1 / both).toFixed(1) : 'inf'}${to ? ` (timeouts ${to})` : ''}`);
  }
}

main();
