#!/usr/bin/env node
// Usage: node truth/build_regimes.js --datadir=../data_pipeline/data_long \
//          --out=../data_pipeline/data_long/regimes
const fs = require('fs');
const path = require('path');
const { loadCSV } = require('./load.js');
const { aggregateD1, tagRegimes } = require('./regimes.js');

const arg = (name, dflt) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : dflt;
};
const dataDir = arg('datadir');
const outDir = arg('out');
if (!dataDir || !outDir) { console.error('need --datadir and --out'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

for (const f of fs.readdirSync(dataDir).filter(f => f.endsWith('_H1.csv'))) {
  const asset = f.replace('_H1.csv', '');
  // weekends irrelevant for D1 aggregation; keep all bars
  const h1 = loadCSV(path.join(dataDir, f), { dropWeekends: false });
  const tags = tagRegimes(aggregateD1(h1));
  const csv = 'time,regime\n' + tags.map(t => `${t.time},${t.regime}`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, `${asset}_regimes.csv`), csv);
  const dist = tags.reduce((m, t) => ((m[t.regime] = (m[t.regime] || 0) + 1), m), {});
  console.log(asset, JSON.stringify(dist));
}
