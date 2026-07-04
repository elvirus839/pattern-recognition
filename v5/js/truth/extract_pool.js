#!/usr/bin/env node
// Extract an honest OOS netR pool for prop_mc.js from the wave-3 walk-forward
// selections: for each fold, the fold's selected config's OOS trades (exactly
// the trades the wave-3 judgment pooled). Usage:
//   node truth/extract_pool.js --mode=B --cls=fxmetals --out=pool_B_fxmetals.json
//   node truth/extract_pool.js --mode=A --cls=stocks --out=pool_A_stocks.json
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
const ts = s => Date.parse(`${s}T00:00:00Z`) / 1000;
const FOLDS = [
  { name: 'F1', trainEnd: ts('2024-01-01'), oosEnd: ts('2024-07-01') },
  { name: 'F2', trainEnd: ts('2024-07-01'), oosEnd: ts('2025-01-01') },
  { name: 'F3', trainEnd: ts('2025-01-01'), oosEnd: ts('2025-07-01') },
  { name: 'F4', trainEnd: ts('2025-07-01'), oosEnd: ts('2026-01-01') },
  { name: 'F5', trainEnd: ts('2026-01-01'), oosEnd: ts('2026-04-01') },
];

function loadTrades(dir, slug, asset) {
  const fp = path.join(dir, slug, `trades_${asset}.csv`);
  if (!fs.existsSync(fp)) return [];
  const raw = fs.readFileSync(fp, 'utf8').trim().split(/\r?\n/);
  const header = raw[0].split(',');
  const iF = header.indexOf('fillTime'), iN = header.indexOf('netR');
  return raw.slice(1).filter(l => l).map(l => {
    const p = l.split(',');
    return { fillTime: Number(p[iF]), netR: Number(p[iN]) };
  });
}

const mode = parseArg(process.argv, 'mode');
const cls = parseArg(process.argv, 'cls');
const out = parseArg(process.argv, 'out');
const dir = parseArg(process.argv, 'dir', 'truth_report/wave2');
const analysis = JSON.parse(fs.readFileSync(parseArg(process.argv, 'analysis', 'wave3_analysis.json'), 'utf8'));
if (!mode || !cls || !out) { console.error('need --mode=A|B --cls=<class> --out=<file>'); process.exit(1); }

const pool = [];
for (const fold of FOLDS) {
  if (mode === 'B') {
    const sel = analysis.selections.B[cls]?.[fold.name];
    if (!sel) continue;
    for (const a of CLASSES[cls]) {
      pool.push(...loadTrades(dir, sel.slug, a)
        .filter(t => t.fillTime >= fold.trainEnd && t.fillTime < fold.oosEnd).map(t => t.netR));
    }
  } else {
    for (const a of CLASSES[cls]) {
      const sel = analysis.selections.A[a]?.[fold.name];
      if (!sel) continue;
      pool.push(...loadTrades(dir, sel.slug, a)
        .filter(t => t.fillTime >= fold.trainEnd && t.fillTime < fold.oosEnd).map(t => t.netR));
    }
  }
}
fs.writeFileSync(out, JSON.stringify(pool));
let up = 0, dn = 0;
for (const r of pool) { if (r > 0) up += r; else dn += -r; }
console.log(`${out}: n=${pool.length} netPF=${dn ? (up / dn).toFixed(3) : 'inf'}`);
