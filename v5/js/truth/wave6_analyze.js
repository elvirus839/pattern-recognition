#!/usr/bin/env node
// Wave-6 paired-fold judgment (prereg 2026-07-05-phase1-wave6-range-context.md):
// per candidate x range-TF, pooled class net per fold vs the archived baseline
// run's same-fold net. Positive verdict = pooled all-fold net improves AND
// >=3/5 folds improve AND >=50% trade retention.
'use strict';
const fs = require('fs');
const path = require('path');
const { parseArg } = require('./cli.js');

const ts = s => Date.parse(`${s}T00:00:00Z`) / 1000;
const FOLDS = [
  { name: 'F1', a: ts('2024-01-01'), b: ts('2024-07-01') },
  { name: 'F2', a: ts('2024-07-01'), b: ts('2025-01-01') },
  { name: 'F3', a: ts('2025-01-01'), b: ts('2025-07-01') },
  { name: 'F4', a: ts('2025-07-01'), b: ts('2026-01-01') },
  { name: 'F5', a: ts('2026-01-01'), b: ts('2026-04-01') },
];
const CRYPTO = ['BTCUSDT','ETHUSDT','SOLUSDT','WIFUSDT','JUPUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','LTCUSDT','DOTUSDT','NEARUSDT','ATOMUSDT'];
const FX = ['GBPJPY','USDJPY','EURUSD','GBPUSD','XAUUSD','XAGUSD'];
const STOCKS = ['AAPL','MSFT','NVDA','TSLA','AMZN','META','GOOG'];
const CELLS_MAIN = [
  { cand: 'crypto-ema', base: 'truth_report/wave2/ema20_50-H4-333-volexp', assets: CRYPTO,
    variants: { D: 'truth_report/wave6/ema-rangeD', W: 'truth_report/wave6/ema-rangeW', M: 'truth_report/wave6/ema-rangeM' },
    ladder: 'W' },
  { cand: 'stocks-fvg', base: 'truth_report/wave5/fvg_fill-M15-trail-none', assets: STOCKS,
    variants: { H4: 'truth_report/wave6/fvg-rangeH4', D: 'truth_report/wave6/fvg-rangeD', W: 'truth_report/wave6/fvg-rangeW', M: 'truth_report/wave6/fvg-rangeM' },
    ladder: 'H4' },
];
// Wave-6b: discarded strategies inside the range structure (prereg addendum).
const CELLS_6B = [
  { cand: 'liq-stocks(reversal)', base: 'truth_report/wave5/liq_sweep-M15-trail-none', assets: STOCKS,
    variants: { H4: 'truth_report/wave6b/liq-st-H4', D: 'truth_report/wave6b/liq-st-D' }, ladder: 'H4' },
  { cand: 'liq-fx(reversal)', base: 'truth_report/wave5/liq_sweep-H1-trail-none', assets: FX,
    variants: { D: 'truth_report/wave6b/liq-fx-D', W: 'truth_report/wave6b/liq-fx-W' }, ladder: 'D' },
  { cand: 'ob-fx-kz(retrace)', base: 'truth_report/wave5/ob_retest-H1-trail-kz', assets: FX,
    variants: { D: 'truth_report/wave6b/ob-fx-D', W: 'truth_report/wave6b/ob-fx-W' }, ladder: 'D' },
  { cand: 'ob-stocks(retrace)', base: 'truth_report/wave5/ob_retest-H1-trail-none', assets: STOCKS,
    variants: { D: 'truth_report/wave6b/ob-st-D', W: 'truth_report/wave6b/ob-st-W' }, ladder: 'D' },
  { cand: 'ema-fx(trend)', base: 'truth_report/wave2/ema20_50-H1-333-none', assets: FX,
    variants: { D: 'truth_report/wave6b/ema-fx-D', W: 'truth_report/wave6b/ema-fx-W' }, ladder: 'D' },
  { cand: 'don-fx(breakout)', base: 'truth_report/wave6b/don-fx-base', assets: FX,
    variants: { D: 'truth_report/wave6b/don-fx-D', W: 'truth_report/wave6b/don-fx-W' }, ladder: 'D' },
  { cand: 'don-stocks(breakout)', base: 'truth_report/wave6b/don-st-base', assets: STOCKS,
    variants: { D: 'truth_report/wave6b/don-st-D', W: 'truth_report/wave6b/don-st-W' }, ladder: 'D' },
];
const CELLS = parseArg(process.argv, 'cells', 'main') === 'b' ? CELLS_6B : CELLS_MAIN;

function pf(trades, key = 'netR') {
  let up = 0, dn = 0;
  for (const t of trades) { const r = t[key]; if (r > 0) up += r; else dn += -r; }
  if (!trades.length) return null;
  return dn === 0 ? (up > 0 ? 99 : null) : up / dn;
}
function loadPool(dir, assets) {
  const pool = [];
  for (const a of assets) {
    const fp = path.join(dir, `trades_${a}.csv`);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf8').trim().split(/\r?\n/);
    const h = raw[0].split(',');
    const iF = h.indexOf('fillTime'), iN = h.indexOf('netR'), iG = h.indexOf('grossR');
    for (const l of raw.slice(1)) {
      if (!l) continue;
      const p = l.split(',');
      pool.push({ fillTime: Number(p[iF]), netR: Number(p[iN]), grossR: Number(p[iG]) });
    }
  }
  return pool;
}
const inFold = (pool, f) => pool.filter(t => t.fillTime >= f.a && t.fillTime < f.b);
const inAll = pool => pool.filter(t => t.fillTime >= FOLDS[0].a && t.fillTime < FOLDS[4].b);

const out = {};
for (const cell of CELLS) {
  const basePool = loadPool(cell.base, cell.assets);
  const baseAll = inAll(basePool);
  out[cell.cand] = { baseline: { pooledNet: pf(baseAll), pooledGross: pf(baseAll, 'grossR'), n: baseAll.length,
    perFold: FOLDS.map(f => ({ fold: f.name, net: pf(inFold(basePool, f)), n: inFold(basePool, f).length })) } };
  console.log(`== ${cell.cand} baseline: pooled net ${pf(baseAll)?.toFixed(3)} gross ${pf(baseAll, 'grossR')?.toFixed(3)} n=${baseAll.length} | ` +
    out[cell.cand].baseline.perFold.map(f => `${f.fold}:${f.net?.toFixed(2)}(${f.n})`).join(' '));
  for (const [rtf, dir] of Object.entries(cell.variants)) {
    const vPool = loadPool(dir, cell.assets);
    const vAll = inAll(vPool);
    const perFold = FOLDS.map(f => {
      const v = inFold(vPool, f), b = inFold(basePool, f);
      return { fold: f.name, net: pf(v), n: v.length, baseNet: pf(b),
        improves: pf(v) !== null && pf(b) !== null && pf(v) > pf(b) };
    });
    const retention = baseAll.length ? vAll.length / baseAll.length : 0;
    const improvesPooled = pf(vAll) !== null && pf(vAll) > pf(baseAll);
    const foldsImproved = perFold.filter(f => f.improves).length;
    const verdict = improvesPooled && foldsImproved >= 3 && retention >= 0.5 ? 'POSITIVE'
      : (pf(vAll) !== null && pf(vAll) < pf(baseAll)) ? 'HURTS' : 'NO MATERIAL DIFFERENCE';
    out[cell.cand][rtf] = { pooledNet: pf(vAll), pooledGross: pf(vAll, 'grossR'), n: vAll.length,
      retention, foldsImproved, verdict, ladder: rtf === cell.ladder, perFold };
    console.log(`   range=${rtf}${rtf === cell.ladder ? ' (ladder)' : ''}: ${verdict} pooled net ${pf(vAll)?.toFixed(3)} ` +
      `gross ${pf(vAll, 'grossR')?.toFixed(3)} n=${vAll.length} retention=${(retention * 100).toFixed(0)}% foldsImproved=${foldsImproved}/5 | ` +
      perFold.map(f => `${f.fold}:${f.net === null ? '-' : f.net.toFixed(2)}(${f.n})`).join(' '));
  }
}
fs.writeFileSync(parseArg(process.argv, 'out', 'wave6_analysis.json'), JSON.stringify(out, null, 2));
console.log('report -> wave6_analysis.json');
