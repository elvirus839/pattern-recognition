#!/usr/bin/env node
// Wave-3 analyzer. Implements docs/superpowers/plans/2026-07-04-phase1-wave3.md
// verbatim: rolling-origin walk-forward over the ARCHIVED wave-2 runs (no new
// simulation). Five calendar folds; Mode A per-asset / Mode B per-class
// selection on TRAIN (fills strictly before the fold boundary), judged on the
// union of OOS fills; Arm 2 EU-index stability table.
// Usage: node truth/wave3_analyze.js --dir=truth_report/wave2 --out=wave3_analysis.json
'use strict';
const fs = require('fs');
const path = require('path');
const { parseArg } = require('./cli.js');

const CLASSES = {
  crypto: ['BTCUSDT','ETHUSDT','SOLUSDT','WIFUSDT','JUPUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','LTCUSDT','DOTUSDT','NEARUSDT','ATOMUSDT'],
  fxmetals: ['GBPJPY','USDJPY','EURUSD','GBPUSD','XAUUSD','XAGUSD'],
  indices: ['SPX500','NAS100','US30','DAX40','FTSE100','NIK225','STOXX50','CAC40'],
  stocks: ['AAPL','MSFT','NVDA','TSLA','AMZN','META','GOOG'],
};
// tf group accepts H1/H4 (wave 2/3) and M15 (wave 4+); strategy prefix and
// gate accept the ICT-primitive grid (wave 5: liq_sweep/ob_retest/fvg_fill,
// gate kz) as well as the ema_trend family.
const SLUG_RE = /^\w+-(H\d|M15)-(\w+)-(none|volexp|kz)$/;
const ts = s => Date.parse(`${s}T00:00:00Z`) / 1000;
const FOLDS = [
  { name: 'F1', trainEnd: ts('2024-01-01'), oosEnd: ts('2024-07-01') },
  { name: 'F2', trainEnd: ts('2024-07-01'), oosEnd: ts('2025-01-01') },
  { name: 'F3', trainEnd: ts('2025-01-01'), oosEnd: ts('2025-07-01') },
  { name: 'F4', trainEnd: ts('2025-07-01'), oosEnd: ts('2026-01-01') },
  { name: 'F5', trainEnd: ts('2026-01-01'), oosEnd: ts('2026-04-01') },
];
const ARM2 = { slug: 'ema20_50-H1-trail-volexp', assets: ['DAX40', 'FTSE100', 'STOXX50', 'CAC40'] };

function pf(trades) {
  let up = 0, dn = 0;
  for (const t of trades) { const r = t.netR; if (r > 0) up += r; else dn += -r; }
  if (!trades.length) return null;
  return dn === 0 ? (up > 0 ? 99 : null) : up / dn;
}

function loadTradesCSV(fp) {
  const raw = fs.readFileSync(fp, 'utf8').trim().split(/\r?\n/);
  if (raw.length < 2 || !raw[0]) return [];
  const header = raw[0].split(',');
  const col = n => header.indexOf(n);
  const [iF, iG, iN] = ['fillTime', 'grossR', 'netR'].map(col);
  if ([iF, iG, iN].some(i => i < 0)) throw new Error(`${fp}: missing column`);
  return raw.slice(1).filter(l => l).map(line => {
    const p = line.split(',');
    return { fillTime: Number(p[iF]), grossR: Number(p[iG]), netR: Number(p[iN]) };
  });
}

// runs[slug][asset] -> trades[]
function loadRuns(dir) {
  const runs = {};
  for (const d of fs.readdirSync(dir)) {
    if (!SLUG_RE.test(d)) continue;
    const f = path.join(dir, d, 'summary.json');
    if (!fs.existsSync(f)) continue;
    const payload = JSON.parse(fs.readFileSync(f, 'utf8'));
    runs[d] = {};
    for (const r of payload.results) {
      const tf = path.join(dir, d, `trades_${r.asset}.csv`);
      runs[d][r.asset] = fs.existsSync(tf) ? loadTradesCSV(tf) : [];
    }
  }
  return runs;
}

function judge(foldRecords) {
  // foldRecords: [{fold, trades: [...]}] — apply the pre-registered rule.
  const counted = foldRecords.filter(f => f.trades.length >= 10);
  const excluded = foldRecords.length - counted.length;
  const all = foldRecords.flatMap(f => f.trades);
  const pooledNet = pf(all);
  const foldsAbove = counted.filter(f => pf(f.trades) > 1.0).length;
  const verdict = excluded > 2 ? 'INCONCLUSIVE'
    : (pooledNet !== null && pooledNet > 1.0 && foldsAbove >= 3) ? 'PASS' : 'FAIL';
  return { pooledNet, n: all.length, foldsAbove, counted: counted.length, excluded, verdict,
    perFold: foldRecords.map(f => ({ fold: f.fold, n: f.trades.length, net: pf(f.trades) })) };
}

function main() {
  const dir = parseArg(process.argv, 'dir', 'truth_report/wave2');
  const outFile = parseArg(process.argv, 'out', 'wave3_analysis.json');
  const runs = loadRuns(dir);
  const slugs = Object.keys(runs);
  const analysis = { modeA: {}, modeB: {}, arm2: {}, selections: { A: {}, B: {} } };

  // ---------- Mode A: per-asset selection per fold ----------
  const classFoldA = {}; // cls -> fold -> trades[]
  for (const [cls, assets] of Object.entries(CLASSES)) {
    classFoldA[cls] = Object.fromEntries(FOLDS.map(f => [f.name, []]));
    for (const asset of assets) {
      for (const fold of FOLDS) {
        let best = null;
        for (const slug of slugs) {
          const tr = runs[slug][asset];
          if (!tr) continue;
          const train = tr.filter(t => t.fillTime < fold.trainEnd);
          if (train.length < 30) continue;
          const net = pf(train);
          if (net === null || net <= 1.0) continue;
          if (!best || net > best.trainNet) best = { slug, trainNet: net, trainN: train.length };
        }
        if (!best) continue;
        const oos = runs[best.slug][asset]
          .filter(t => t.fillTime >= fold.trainEnd && t.fillTime < fold.oosEnd);
        classFoldA[cls][fold.name].push(...oos);
        (analysis.selections.A[asset] = analysis.selections.A[asset] || {})[fold.name] =
          { slug: best.slug, trainNet: best.trainNet, trainN: best.trainN,
            oosN: oos.length, oosNet: pf(oos) };
      }
    }
    analysis.modeA[cls] = judge(FOLDS.map(f => ({ fold: f.name, trades: classFoldA[cls][f.name] })));
  }

  // ---------- Mode B: per-class selection per fold ----------
  for (const [cls, assets] of Object.entries(CLASSES)) {
    const foldRecords = [];
    for (const fold of FOLDS) {
      let best = null;
      for (const slug of slugs) {
        const train = assets.flatMap(a => (runs[slug][a] || [])
          .filter(t => t.fillTime < fold.trainEnd));
        if (train.length < 150) continue;
        const net = pf(train);
        if (net === null || net <= 1.0) continue;
        if (!best || net > best.trainNet) best = { slug, trainNet: net, trainN: train.length };
      }
      let oos = [];
      if (best) {
        oos = assets.flatMap(a => (runs[best.slug][a] || [])
          .filter(t => t.fillTime >= fold.trainEnd && t.fillTime < fold.oosEnd));
      }
      (analysis.selections.B[cls] = analysis.selections.B[cls] || {})[fold.name] =
        best ? { slug: best.slug, trainNet: best.trainNet, trainN: best.trainN,
          oosN: oos.length, oosNet: pf(oos) } : null;
      foldRecords.push({ fold: fold.name, trades: oos });
    }
    analysis.modeB[cls] = judge(foldRecords);
  }

  // ---------- Arm 2: EU-index stability (fixed config, contaminated folds) ----------
  // Only meaningful when analyzing the wave-2 archive; skipped when the fixed
  // config isn't in --dir (e.g. wave-4 M15 reuse of this fold engine).
  if (runs[ARM2.slug]) {
    const perFold = FOLDS.map(fold => {
      const tr = ARM2.assets.flatMap(a => (runs[ARM2.slug][a] || [])
        .filter(t => t.fillTime >= fold.trainEnd && t.fillTime < fold.oosEnd));
      return { fold: fold.name, n: tr.length, net: pf(tr) };
    });
    const above = perFold.filter(f => f.net !== null && f.net > 1.0).length;
    const all = ARM2.assets.flatMap(a => (runs[ARM2.slug][a] || [])
      .filter(t => t.fillTime >= FOLDS[0].trainEnd && t.fillTime < FOLDS[4].oosEnd));
    analysis.arm2 = { config: ARM2.slug, assets: ARM2.assets, perFold,
      foldsAbove: above, stable: above >= 4, pooledNet: pf(all), n: all.length };
  }

  fs.writeFileSync(outFile, JSON.stringify(analysis, null, 2));

  for (const mode of ['modeA', 'modeB']) {
    for (const [cls, r] of Object.entries(analysis[mode])) {
      console.log(`${mode} [${cls}]: ${r.verdict} pooled ${r.pooledNet === null ? 'n/a' : r.pooledNet.toFixed(3)} n=${r.n} foldsAbove=${r.foldsAbove}/${r.counted} ` +
        r.perFold.map(f => `${f.fold}:${f.net === null ? '-' : f.net.toFixed(2)}(${f.n})`).join(' '));
    }
  }
  const a2 = analysis.arm2;
  if (a2.config) {
    console.log(`arm2 ${a2.config} EU4: pooled ${a2.pooledNet?.toFixed(3)} n=${a2.n} stable=${a2.stable} ` +
      a2.perFold.map(f => `${f.fold}:${f.net === null ? '-' : f.net.toFixed(2)}(${f.n})`).join(' '));
  }
  console.log(`report -> ${outFile}`);
}

main();
