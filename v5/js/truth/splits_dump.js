#!/usr/bin/env node
// Dump direction/regime split PFs (net from summary.json, gross from trades CSVs)
// Usage: node truth/splits_dump.js truth_report/long_prop
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const raw = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
// summary.json is a bare array in legacy archives (docs/superpowers/phase0-results/*.json,
// pre-existing truth_report/* dirs); writeReport() now emits { config, results } instead.
const s = Array.isArray(raw) ? raw : raw.results;
const f = m => (m ? m.pf.toFixed(2) + '(' + m.trades + ')' : '-');
for (const r of s) {
  const b = r.split.byRegime;
  const ci = r.ci ? r.ci.lo.toFixed(2) + '-' + r.ci.hi.toFixed(2) : '-';
  console.log(r.asset.padEnd(9), 'netL', f(r.split.long), 'netS', f(r.split.short),
    'up', f(b.trend_up), 'dn', f(b.trend_down), 'rng', f(b.range), 'CI', ci);
  const fp = path.join(dir, 'trades_' + r.asset + '.csv');
  if (!fs.existsSync(fp)) continue;
  const rows = fs.readFileSync(fp, 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
  const pf = ts => { let p = 0, n = 0; for (const t of ts) { const g = +t[8]; g > 0 ? p += g : n -= g; } return n ? (p / n).toFixed(2) + '(' + ts.length + ')' : '-'; };
  const by = fn => Object.entries(rows.reduce((m, t) => (((m[fn(t)] = m[fn(t)] || []).push(t)), m), {}))
    .map(([k, v]) => k + ':' + pf(v)).join(' ');
  console.log(''.padEnd(10), 'GROSS dir{', by(t => t[0]), '} regime{', by(t => t[12]), '}');
}
