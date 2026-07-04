#!/usr/bin/env node
// Wave-5 holdout gate (weakened window, declared in prereg): same protocol as
// wave3_holdout.js but for the wave-5 grid slugs and its three passing cells.
//   --mode=select : freeze selections (TRAIN = all fills < 2026-04-01), write
//                   wave5_holdout_selections.json, print run + null commands.
//   --mode=judge  : evaluate fills [2026-04-01, 2026-07-01) with the same
//                   coverage-aware read as wave 3 (net>1 && coverage>=0.5 &&
//                   coveredGross>weightedFloor -> CONFIRMED; net<0.9 ->
//                   REFUTED; else INCONCLUSIVE).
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
const PASSING = [
  { mode: 'A', cls: 'stocks' },
  { mode: 'B', cls: 'fxmetals' },
  { mode: 'B', cls: 'stocks' },
];
const SLUG_RE = /^(\w+?)-(H\d|M15)-(\w+)-(none|volexp|kz)$/;
const TRAIN_END = Date.parse('2026-04-01T00:00:00Z') / 1000;
const HOLD_START = TRAIN_END;
const HOLD_END = Date.parse('2026-07-01T00:00:00Z') / 1000;

function pf(trades, key = 'netR') {
  let up = 0, dn = 0;
  for (const t of trades) { const r = t[key]; if (r > 0) up += r; else dn += -r; }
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
const geomOf = slug => { const m = slug.match(SLUG_RE); return { tf: m[2], bracket: m[3] }; };
const brOf = b => b === 'trail' ? 'trail' : b.split('').join(',');
function engineOf(slug) {
  const m = slug.match(SLUG_RE);
  const ema = m[1].match(/^ema(\d+)_(\d+)$/);
  let e = ema ? `strategy:ema_trend?fast=${ema[1]}&slow=${ema[2]}&stopatr=2` : `strategy:${m[1]}`;
  if (m[4] !== 'none') e += (e.includes('?') ? '&' : '?') + `gate=${m[4]}`;
  return e;
}

function select(runs) {
  const selections = {};
  for (const { mode, cls } of PASSING) {
    const key = `${mode}:${cls}`;
    if (mode === 'A') {
      selections[key] = {};
      for (const asset of CLASSES[cls]) {
        let best = null;
        for (const slug of Object.keys(runs)) {
          const train = (runs[slug][asset] || []).filter(t => t.fillTime < TRAIN_END);
          if (train.length < 30) continue;
          const net = pf(train);
          if (net === null || net <= 1.0) continue;
          if (!best || net > best.trainNet) best = { slug, trainNet: net, trainN: train.length };
        }
        if (best) selections[key][asset] = best;
      }
    } else {
      let best = null;
      for (const slug of Object.keys(runs)) {
        const train = CLASSES[cls].flatMap(a => (runs[slug][a] || []).filter(t => t.fillTime < TRAIN_END));
        if (train.length < 150) continue;
        const net = pf(train);
        if (net === null || net <= 1.0) continue;
        if (!best || net > best.trainNet) best = { slug, trainNet: net, trainN: train.length };
      }
      selections[key] = best ? { ALL: best } : {};
    }
  }
  return selections;
}

function main() {
  const mode = parseArg(process.argv, 'mode', 'select');
  const dir = parseArg(process.argv, 'dir', 'truth_report/wave5');
  const selFile = parseArg(process.argv, 'selections', 'wave5_holdout_selections.json');

  if (mode === 'select') {
    const runs = loadRuns(dir);
    const selections = select(runs);
    fs.writeFileSync(selFile, JSON.stringify(selections, null, 2));
    const bySlug = {};
    for (const [key, sel] of Object.entries(selections)) {
      for (const [asset, s] of Object.entries(sel)) {
        const assets = asset === 'ALL' ? CLASSES[key.split(':')[1]] : [asset];
        (bySlug[s.slug] = bySlug[s.slug] || new Set());
        assets.forEach(a => bySlug[s.slug].add(a));
      }
    }
    console.log(`selections -> ${selFile}`);
    for (const [slug, assets] of Object.entries(bySlug)) {
      const { tf, bracket } = geomOf(slug);
      console.log(`RUN ${slug}: node backtest_truth.js --datadir=../data_pipeline/data_long ` +
        `--assets=${[...assets].join(',')} --engine="${engineOf(slug)}" --tf=${tf} ` +
        `--bracket=${brOf(bracket)} --maxbars=240 --window=512 --out=truth_report/wave5_holdout/${slug}`);
    }
    const byGeom = {};
    for (const [slug, assets] of Object.entries(bySlug)) {
      const { tf, bracket } = geomOf(slug);
      const k = `${tf}|${bracket}`;
      (byGeom[k] = byGeom[k] || new Set());
      assets.forEach(a => byGeom[k].add(a));
    }
    for (const [k, assets] of Object.entries(byGeom)) {
      const [tf, bracket] = k.split('|');
      console.log(`NULL ${k}: assets=${[...assets].join(',')} tf=${tf} bracket=${brOf(bracket)}`);
    }
    return;
  }

  const selections = JSON.parse(fs.readFileSync(selFile, 'utf8'));
  const hdir = parseArg(process.argv, 'holdoutdir', 'truth_report/wave5_holdout');
  const nullsLog = parseArg(process.argv, 'nulls', 'wave5_holdout_nulls.log');
  const floors = {};
  {
    let tf = null, br = null;
    for (const line of fs.readFileSync(nullsLog, 'utf8').split(/\r?\n/)) {
      const h = line.match(/^=== tf=(\S+) bracket=(\S+) seed=(\S+) ===/);
      if (h) { tf = h[1]; br = h[2].replace(/,/g, ''); continue; }
      const m = line.match(/^(\w+): NULL gross PF ([\d.]+)/);
      if (m && tf) { const k = `${tf}|${br}|${m[1]}`; (floors[k] = floors[k] || []).push(Number(m[2])); }
    }
  }
  const floorMean = k => floors[k] ? floors[k].reduce((a, b) => a + b, 0) / floors[k].length : null;
  const out = {};
  for (const [key, sel] of Object.entries(selections)) {
    const cls = key.split(':')[1];
    let trades = [];
    const detail = {};
    for (const [asset, s] of Object.entries(sel)) {
      const assets = asset === 'ALL' ? CLASSES[cls] : [asset];
      for (const a of assets) {
        const fp = path.join(hdir, s.slug, `trades_${a}.csv`);
        if (!fs.existsSync(fp)) { detail[a] = 'MISSING RUN'; continue; }
        const tr = loadTradesCSV(fp).filter(t => t.fillTime >= HOLD_START && t.fillTime < HOLD_END);
        const { tf, bracket } = geomOf(s.slug);
        detail[a] = { slug: s.slug, n: tr.length, net: pf(tr), gross: pf(tr, 'grossR'),
          nullMean: floorMean(`${tf}|${bracket}|${a}`) };
        trades.push(...tr.map(t => ({ ...t, asset: a, slug: s.slug })));
      }
    }
    const net = pf(trades), gross = pf(trades, 'grossR');
    const covered = trades.filter(t => {
      const { tf, bracket } = geomOf(t.slug);
      return floorMean(`${tf}|${bracket}|${t.asset}`) != null;
    });
    const coverage = trades.length ? covered.length / trades.length : 0;
    const grossCovered = pf(covered, 'grossR');
    let wsum = 0, w = 0;
    for (const d of Object.values(detail)) {
      if (d && d.nullMean != null && d.n) { wsum += d.nullMean * d.n; w += d.n; }
    }
    const pooledNull = w ? wsum / w : null;
    const verdict = net === null ? 'NO TRADES'
      : (net > 1.0 && coverage >= 0.5 && pooledNull !== null &&
         grossCovered !== null && grossCovered > pooledNull) ? 'CONFIRMED (candidate)'
      : net < 0.9 ? 'REFUTED' : 'INCONCLUSIVE';
    out[key] = { pooledNet: net, pooledGross: gross, grossCovered, coverage,
      pooledNullMean: pooledNull, n: trades.length, coveredN: covered.length, verdict, detail };
    console.log(`${key}: ${verdict} net=${net === null ? 'n/a' : net.toFixed(3)} ` +
      `gross=${gross === null ? 'n/a' : gross.toFixed(3)} grossCov=${grossCovered === null ? 'n/a' : grossCovered.toFixed(3)} ` +
      `nullMean=${pooledNull === null ? 'n/a' : pooledNull.toFixed(3)} cov=${(coverage * 100).toFixed(0)}% n=${trades.length}`);
  }
  const outFile = parseArg(process.argv, 'out', 'wave5_holdout_verdict.json');
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(`verdict -> ${outFile}`);
}

main();
