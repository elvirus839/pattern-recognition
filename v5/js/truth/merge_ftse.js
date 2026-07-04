#!/usr/bin/env node
// Merge the FTSE100 supplement runs (truth_report/wave2_ftse/<slug>/) into the
// main wave-2 run dirs (truth_report/wave2/<slug>/): append the FTSE100 result
// to summary.json's results array and copy trades_FTSE100.csv. Idempotent -
// an existing FTSE100 entry is replaced, not duplicated.
'use strict';
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'truth_report', 'wave2_ftse');
const DST = path.join(__dirname, '..', 'truth_report', 'wave2');

let merged = 0;
for (const slug of fs.readdirSync(SRC)) {
  const srcSum = path.join(SRC, slug, 'summary.json');
  const dstSum = path.join(DST, slug, 'summary.json');
  if (!fs.existsSync(srcSum)) { console.log(`${slug}: no supplement summary, skip`); continue; }
  if (!fs.existsSync(dstSum)) { console.log(`${slug}: no main summary, skip`); continue; }
  const src = JSON.parse(fs.readFileSync(srcSum, 'utf8'));
  const dst = JSON.parse(fs.readFileSync(dstSum, 'utf8'));
  const ftse = src.results.find(r => r.asset === 'FTSE100');
  if (!ftse) { console.log(`${slug}: FTSE100 absent in supplement (no data?), skip`); continue; }
  dst.results = dst.results.filter(r => r.asset !== 'FTSE100').concat([ftse]);
  fs.writeFileSync(dstSum, JSON.stringify(dst, null, 2));
  const csv = path.join(SRC, slug, 'trades_FTSE100.csv');
  if (fs.existsSync(csv)) fs.copyFileSync(csv, path.join(DST, slug, 'trades_FTSE100.csv'));
  merged++;
}
console.log(`merged FTSE100 into ${merged} run dirs`);
