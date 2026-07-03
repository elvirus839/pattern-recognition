#!/usr/bin/env node
// Dukascopy historical data -> ../../v5/data_pipeline/data_long/
// Free, keyless. Fetches month-by-month with retries; writes project CSVs.
// Usage: node fetch_dukascopy.mjs [--from 2022-01-01] [--only GBPJPY,SPX500] [--tf m5,h1]
//
// API verified against installed dukascopy-node@1.46.4 (see node_modules/dukascopy-node/dist/index.d.ts):
//   - named export getHistoricalRates(config) -> Promise<ArrayItem[]>
//   - config: { instrument, dates: { from, to }, timeframe, format, volumes }
//   - timeframe values include 'm5' and 'h1' (enum Timeframe in dist/index.d.ts)
//   - format:'array' rows are ArrayItem = [Timestamp, Open, High, Low, Close, Volume?]
//   - Timestamp is UNIX MILLISECONDS (empirically verified: probe on gbpjpy m5 for
//     2026-06-01..2026-06-02 returned first row ts 1780272000000, which is ~33 days
//     before Date.now() at probe time (1783119270100) -- consistent with ms, and
//     the resulting date/price band matched expectations).
import { getHistoricalRates } from 'dukascopy-node';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', '..', 'v5', 'data_pipeline', 'data_long');
const INSTRUMENTS = {
  gbpjpy: 'GBPJPY', usdjpy: 'USDJPY', eurusd: 'EURUSD', gbpusd: 'GBPUSD',
  xauusd: 'XAUUSD', xagusd: 'XAGUSD',
  usa500idxusd: 'SPX500', usatechidxusd: 'NAS100',
  // Indices — all 6 ids verified present in the installed dukascopy-node@1.46.4
  // instrument catalog (dist/index.js instrumentMetaData), see task-ext report.
  usa30idxusd: 'US30', deuidxeur: 'DAX40', gbridxgbp: 'FTSE100',
  jpnidxjpy: 'NIK225', eusidxeur: 'STOXX50', fraidxeur: 'CAC40',
  // US stock CFDs — verified present in the same catalog. META has no
  // "metaususd" id; Dukascopy still lists it under its legacy Facebook
  // ticker "fbususd" (name "FB.US/USD", description "FACEBOOK INC-A / META").
  aaplususd: 'AAPL', msftususd: 'MSFT', nvdaususd: 'NVDA', tslaususd: 'TSLA',
  amznususd: 'AMZN', fbususd: 'META', googususd: 'GOOG',
};
const TFNAME = { m5: 'M5', h1: 'H1' };

const arg = (n, d) => {
  const hit = process.argv.find(a => a.startsWith(`--${n}`));
  if (!hit) return d;
  const [, v] = hit.split(/[= ]/);
  return v ?? process.argv[process.argv.indexOf(hit) + 1] ?? d;
};
const FROM = new Date(arg('from', '2022-01-01'));
const ONLY = arg('only', null);
const TFS = arg('tf', 'm5,h1').split(',');

function* months(from, to) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (d < to) {
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    yield [new Date(d), next > to ? to : next];
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
}

async function fetchOne(instrument, tf) {
  const rows = [];
  const now = new Date();
  for (const [a, b] of months(FROM, now)) {
    let got = null;
    for (let attempt = 1; attempt <= 3 && !got; attempt++) {
      try {
        got = await getHistoricalRates({
          instrument, dates: { from: a, to: b },
          timeframe: tf, format: 'array', volumes: true,
        });
      } catch (e) {
        console.error(`  ${instrument} ${tf} ${a.toISOString().slice(0, 7)} attempt ${attempt}: ${e.message}`);
        await new Promise(r => setTimeout(r, 2000 * attempt));
      }
    }
    for (const r of got ?? []) {
      // r = [ms, open, high, low, close, volume]
      if (r && Number.isFinite(r[1])) rows.push([Math.floor(r[0] / 1000), r[1], r[2], r[3], r[4], r[5] ?? 0]);
    }
  }
  return rows;
}

fs.mkdirSync(OUT, { recursive: true });
for (const [instrument, name] of Object.entries(INSTRUMENTS)) {
  if (ONLY && !ONLY.split(',').includes(name)) continue;
  for (const tf of TFS) {
    const rows = await fetchOne(instrument, tf);
    if (!rows.length) { console.error(`${name} ${tf}: EMPTY — check instrument availability`); continue; }
    const fp = path.join(OUT, `${name}_${TFNAME[tf]}.csv`);
    const body = 'time,open,high,low,close,volume\n' + rows.map(r => r.join(',')).join('\n') + '\n';
    fs.writeFileSync(fp, body);
    const meta = {
      rows: rows.length, first: rows[0][0], last: rows[rows.length - 1][0],
      sha256: crypto.createHash('sha256').update(body).digest('hex'), source: 'dukascopy',
    };
    fs.writeFileSync(fp + '.meta.json', JSON.stringify(meta, null, 1));
    console.log(`${name} ${tf}: ${rows.length} rows`);
  }
}
