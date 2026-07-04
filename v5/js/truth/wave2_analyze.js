#!/usr/bin/env node
// Wave-2 analyzer. Implements the pre-registered protocol from
// docs/superpowers/plans/2026-07-04-phase1-wave2.md verbatim:
//   screen:  (a) gross > floor+0.10 on >=60% of eligible (>=30 trades) class
//                assets, class dead if >40% ineligible
//            (b) pooled net PF > 1.0 over ALL class assets
//   Path A:  passers must hold pooled class net > 1.0 on both calendar
//            halves (split 2024-10-01, by fillTime)
//   Path B:  per-asset best-TRAIN-net config (TRAIN net > 1.0, >=30 trades,
//            TRAIN = fillTime < 2025-07-01), judged once on TEST pooled net
//            per class (assets with <15 TEST trades reported, excluded from
//            class denominators)
// summary.json strips the trades arrays (report.js writes them to per-asset
// CSVs instead) - trade-level work reads trades_<ASSET>.csv and reattaches.
// Usage: node truth/wave2_analyze.js --dir=truth_report/wave2 --nulls=wave2_nulls.log --out=wave2_analysis.json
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
const classOf = a => Object.keys(CLASSES).find(c => CLASSES[c].includes(a));
const SPLIT_A = Date.parse('2024-10-01T00:00:00Z') / 1000;
const TRAIN_END = Date.parse('2025-07-01T00:00:00Z') / 1000;
const SLUG_RE = /^ema\d+_\d+-(H\d)-(\w+)-(none|volexp)$/;

function pf(trades, key) {
  let up = 0, dn = 0;
  for (const t of trades) { const r = t[key]; if (r > 0) up += r; else dn += -r; }
  if (!trades.length) return null;
  return dn === 0 ? (up > 0 ? 99 : null) : up / dn;
}

// --- nulls: parse "=== tf=H1 bracket=2,2,2 seed=42 ===" blocks + asset lines.
// Duplicate blocks (e.g. the FTSE100 supplement ran twice) contribute
// identical values per seed; mean/spread are unaffected, n records the
// line count actually seen.
function parseNulls(logPath) {
  const floors = {}; // key tf|bracket|asset -> [grossPF...]
  let tf = null, br = null;
  for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/)) {
    const h = line.match(/^=== tf=(\S+) bracket=(\S+) seed=(\S+) ===/);
    if (h) { tf = h[1]; br = h[2].replace(/,/g, ''); continue; }
    const m = line.match(/^(\w+): NULL gross PF ([\d.]+)/);
    if (m && tf) {
      const k = `${tf}|${br}|${m[1]}`;
      (floors[k] = floors[k] || []).push(Number(m[2]));
    }
  }
  const out = {};
  for (const [k, v] of Object.entries(floors)) {
    out[k] = { mean: v.reduce((a, b) => a + b, 0) / v.length,
      spread: Math.max(...v) - Math.min(...v), n: v.length };
  }
  return out;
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
    const f = path.join(dir, d, 'summary.json');
    if (!fs.existsSync(f)) continue;
    const payload = JSON.parse(fs.readFileSync(f, 'utf8'));
    runs[d] = payload.results.map(r => {
      const tf = path.join(dir, d, `trades_${r.asset}.csv`);
      return { ...r, trades: fs.existsSync(tf) ? loadTradesCSV(tf) : [] };
    });
  }
  return runs;
}

function main() {
  const dir = parseArg(process.argv, 'dir', 'truth_report/wave2');
  const nullsLog = parseArg(process.argv, 'nulls', 'wave2_nulls.log');
  const outFile = parseArg(process.argv, 'out', 'wave2_analysis.json');
  const floors = parseNulls(nullsLog);
  const runs = loadRuns(dir);
  const analysis = { screen: {}, pathA: {}, pathB: {}, seedSpreads: floors };

  // ---------- screen ----------
  for (const [slug, results] of Object.entries(runs)) {
    const m = slug.match(SLUG_RE);
    if (!m) continue;
    const [, tf, br] = m;
    const perClass = {};
    for (const [cls, assets] of Object.entries(CLASSES)) {
      const rs = results.filter(r => r && assets.includes(r.asset));
      const eligible = rs.filter(r => r.trades.length >= 30);
      const beats = eligible.filter(r => {
        const fl = floors[`${tf}|${br}|${r.asset}`];
        return fl && r.grossPF !== null && r.grossPF > fl.mean + 0.10;
      });
      const pooled = rs.flatMap(r => r.trades);
      const pooledNet = pf(pooled, 'netR');
      const ineligibleFrac = assets.length ? 1 - eligible.length / assets.length : 1;
      perClass[cls] = {
        eligible: eligible.length, total: assets.length,
        beats: beats.length, beatFrac: eligible.length ? beats.length / eligible.length : 0,
        pooledNet, pooledGross: pf(pooled, 'grossR'),
        passA: eligible.length > 0 && ineligibleFrac <= 0.4 &&
               beats.length / eligible.length >= 0.6,
        passB: pooledNet !== null && pooledNet > 1.0,
      };
      perClass[cls].pass = perClass[cls].passA && perClass[cls].passB;
    }
    analysis.screen[slug] = perClass;
  }

  // ---------- Path A (split-half for screen passers) ----------
  for (const [slug, perClass] of Object.entries(analysis.screen)) {
    for (const [cls, v] of Object.entries(perClass)) {
      if (!v.pass) continue;
      const rs = runs[slug].filter(r => r && CLASSES[cls].includes(r.asset));
      const all = rs.flatMap(r => r.trades);
      const h1 = all.filter(t => t.fillTime < SPLIT_A);
      const h2 = all.filter(t => t.fillTime >= SPLIT_A);
      const rec = { half1Net: pf(h1, 'netR'), half2Net: pf(h2, 'netR'),
        n1: h1.length, n2: h2.length };
      rec.hold = rec.half1Net > 1.0 && rec.half2Net > 1.0;
      (analysis.pathA[slug] = analysis.pathA[slug] || {})[cls] = rec;
    }
  }

  // ---------- Path B (per-asset selection on TRAIN, judged on TEST) ----------
  const allAssets = Object.values(CLASSES).flat();
  const selections = {};
  for (const asset of allAssets) {
    let best = null;
    for (const [slug, results] of Object.entries(runs)) {
      if (!SLUG_RE.test(slug)) continue;
      const r = results.find(x => x && x.asset === asset);
      if (!r) continue;
      const train = r.trades.filter(t => t.fillTime < TRAIN_END);
      if (train.length < 30) continue;
      const net = pf(train, 'netR');
      if (net === null || net <= 1.0) continue;
      if (!best || net > best.trainNet) best = { slug, trainNet: net, trainN: train.length };
    }
    if (best) selections[asset] = best;
  }
  const byClassTest = {};
  for (const [asset, sel] of Object.entries(selections)) {
    const r = runs[sel.slug].find(x => x && x.asset === asset);
    const testTrades = r.trades.filter(t => t.fillTime >= TRAIN_END);
    sel.testN = testTrades.length;
    sel.testNet = pf(testTrades, 'netR');
    sel.testGross = pf(testTrades, 'grossR');
    sel.counted = testTrades.length >= 15;
    const cls = classOf(asset);
    if (sel.counted) (byClassTest[cls] = byClassTest[cls] || []).push(...testTrades);
  }
  analysis.pathB = {
    selections,
    classTest: Object.fromEntries(Object.entries(byClassTest).map(([cls, tr]) =>
      [cls, { pooledTestNet: pf(tr, 'netR'), pooledTestGross: pf(tr, 'grossR'),
        n: tr.length, pass: pf(tr, 'netR') > 1.0 }])),
    pooledAll: (() => {
      const tr = Object.values(byClassTest).flat();
      return { net: pf(tr, 'netR'), n: tr.length };
    })(),
  };

  fs.writeFileSync(outFile, JSON.stringify(analysis, null, 2));

  // ---------- console report ----------
  const passers = Object.entries(analysis.screen)
    .flatMap(([slug, pc]) => Object.entries(pc).filter(([, v]) => v.pass).map(([cls]) => `${slug} [${cls}]`));
  console.log(`configs analyzed: ${Object.keys(analysis.screen).length}`);
  console.log(`screen passers (class-level): ${passers.length ? passers.join('; ') : 'NONE'}`);
  for (const [slug, byCls] of Object.entries(analysis.pathA)) {
    for (const [cls, r] of Object.entries(byCls)) {
      console.log(`PathA ${slug} [${cls}]: h1=${r.half1Net?.toFixed(3)} (${r.n1}) h2=${r.half2Net?.toFixed(3)} (${r.n2}) hold=${r.hold}`);
    }
  }
  console.log(`PathB selections: ${Object.keys(selections).length}/${allAssets.length} assets`);
  for (const [cls, v] of Object.entries(analysis.pathB.classTest)) {
    console.log(`PathB [${cls}]: TEST net ${v.pooledTestNet?.toFixed(3)} n=${v.n} pass=${v.pass}`);
  }
  console.log(`PathB pooled: net ${analysis.pathB.pooledAll.net?.toFixed(3)} n=${analysis.pathB.pooledAll.n}`);
  console.log(`report -> ${outFile}`);
}

main();
