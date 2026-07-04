#!/usr/bin/env node
// Wave-3 holdout unseal, per docs/superpowers/plans/2026-07-04-phase1-wave3.md
// "Holdout protocol". Two subcommands:
//   --mode=select : freeze selections (TRAIN = all archived fills < 2026-04-01)
//                   for the six passing class-mode cells; write
//                   wave3_holdout_selections.json; print the exact run and
//                   null commands. MUST be run and committed before any
//                   holdout data is looked at.
//   --mode=judge  : after the holdout runs + nulls exist, evaluate fills in
//                   [2026-04-01, 2026-07-01) per the pre-registered read:
//                   net>1.0 AND gross>null mean -> CONFIRMED (candidate);
//                   net<0.9 -> REFUTED; else INCONCLUSIVE.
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
  { mode: 'A', cls: 'crypto' }, { mode: 'A', cls: 'indices' }, { mode: 'A', cls: 'stocks' },
  { mode: 'B', cls: 'crypto' }, { mode: 'B', cls: 'fxmetals' }, { mode: 'B', cls: 'stocks' },
];
const SLUG_RE = /^ema\d+_\d+-(H\d)-(\w+)-(none|volexp)$/;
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
const geomOf = slug => { const m = slug.match(SLUG_RE); return { tf: m[1], bracket: m[2] }; };
const engineOf = slug => {
  const m = slug.match(/^ema(\d+)_(\d+)-(H\d)-(\w+)-(none|volexp)$/);
  let e = `strategy:ema_trend?fast=${m[1]}&slow=${m[2]}&stopatr=2`;
  if (m[5] === 'volexp') e += '&gate=volexp';
  return e;
};
const brOf = b => b === 'trail' ? 'trail' : b.split('').join(',');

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
  const dir = parseArg(process.argv, 'dir', 'truth_report/wave2');
  const selFile = parseArg(process.argv, 'selections', 'wave3_holdout_selections.json');

  if (mode === 'select') {
    const runs = loadRuns(dir);
    const selections = select(runs);
    fs.writeFileSync(selFile, JSON.stringify(selections, null, 2));
    // Emit the exact run set: slug -> union of assets needing it.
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
        `--bracket=${brOf(bracket)} --maxbars=240 --window=512 --out=truth_report/wave3_holdout/${slug}`);
    }
    // Null geometries: unique (tf,bracket) with the union of their assets.
    const byGeom = {};
    for (const [slug, assets] of Object.entries(bySlug)) {
      const { tf, bracket } = geomOf(slug);
      const k = `${tf}|${bracket}`;
      (byGeom[k] = byGeom[k] || new Set());
      assets.forEach(a => byGeom[k].add(a));
    }
    for (const [k, assets] of Object.entries(byGeom)) {
      const [tf, bracket] = k.split('|');
      console.log(`NULL ${k}: for SEED in 42 1337 7 2024 555 -> node truth/null_baseline.js ` +
        `--datadir=../data_pipeline/data_long --assets=${[...assets].join(',')} --n=3000 ` +
        `--seed=$SEED --tf=${tf} --stopatr=2 --bracket=${brOf(bracket)} --maxbars=240 --start=2026-04-01`);
    }
    return;
  }

  // ---- judge ----
  const selections = JSON.parse(fs.readFileSync(selFile, 'utf8'));
  const hdir = parseArg(process.argv, 'holdoutdir', 'truth_report/wave3_holdout');
  const nullsLog = parseArg(process.argv, 'nulls', 'wave3_holdout_nulls.log');
  const floors = {};
  { // parse null log (same format as wave2)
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
    // Null gate per the 2026-07-04 plan amendment: floors are structurally
    // unavailable for some H4 session assets in a 3-month window, so the
    // gate runs over COVERED trades only (those whose geometry|asset has a
    // floor), and a cell can be CONFIRMED only when coverage >= 50%.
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
  const outFile = parseArg(process.argv, 'out', 'wave3_holdout_verdict.json');
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(`verdict -> ${outFile}`);
}

main();
