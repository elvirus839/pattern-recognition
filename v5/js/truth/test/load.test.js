const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadCSV, loadAsset } = require('../load.js');

// 2026-06-26 = Friday, 2026-06-27 = Saturday, 2026-06-29 = Monday (UTC)
const FRI = Date.UTC(2026, 5, 26, 10, 30) / 1000;
const SAT = Date.UTC(2026, 5, 27, 10, 30) / 1000;
const MON = Date.UTC(2026, 5, 29, 10, 30) / 1000;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'truthload-'));
let seq = 0;

function fixture(rows, header = 'time,open,high,low,close,volume') {
  const p = path.join(tmpRoot, `f${seq++}.csv`);
  fs.writeFileSync(p, header + '\n' + rows.join('\n') + '\n');
  return p;
}

function assetDir(asset, rows) {
  const d = path.join(tmpRoot, `data${seq++}`);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${asset}_M5.csv`),
    'time,open,high,low,close,volume\n' + rows.join('\n') + '\n');
  return d;
}

test('parses rows and tags UTC hour/minute/dow', () => {
  const p = fixture([`${FRI},1,2,0.5,1.5,100`]);
  const bars = loadCSV(p, { dropWeekends: false });
  assert.strictEqual(bars.length, 1);
  assert.strictEqual(bars[0].hour, 10);
  assert.strictEqual(bars[0].minute, 30);
  assert.strictEqual(bars[0].dow, 5); // Friday
  assert.strictEqual(bars[0].volume, 100);
});

test('dropWeekends removes Sat/Sun only when asked', () => {
  const rows = [`${FRI},1,2,0.5,1.5,0`, `${SAT},1,2,0.5,1.5,0`, `${MON},1,2,0.5,1.5,0`];
  assert.strictEqual(loadCSV(fixture(rows), { dropWeekends: true }).length, 2);
  assert.strictEqual(loadCSV(fixture(rows), { dropWeekends: false }).length, 3);
});

test('drops NaN rows, keeps zero volume as 0, tolerates extra columns', () => {
  const p = fixture(
    [`${FRI},1,2,0.5,1.5,0,2026-06-26T10:30:00`, `${SAT},abc,2,0.5,1.5,0,x`],
    'time,open,high,low,close,volume,datetime'
  );
  const bars = loadCSV(p, { dropWeekends: false });
  assert.strictEqual(bars.length, 1);
  assert.strictEqual(bars[0].volume, 0);
});

test('loadAsset keeps weekends for crypto', () => {
  const rows = [`${FRI},1,2,0.5,1.5,10`, `${SAT},1,2,0.5,1.5,10`, `${MON},1,2,0.5,1.5,10`];
  const { m5, h1 } = loadAsset(assetDir('BTCUSDT', rows), 'BTCUSDT');
  assert.strictEqual(m5.length, 3);   // Saturday bar survives
  assert.strictEqual(h1, null);        // no H1 file -> null
});

test('loadAsset drops weekends for prop assets', () => {
  const rows = [`${FRI},1,2,0.5,1.5,0`, `${SAT},1,2,0.5,1.5,0`, `${MON},1,2,0.5,1.5,0`];
  const { m5 } = loadAsset(assetDir('GBPJPY', rows), 'GBPJPY');
  assert.strictEqual(m5.length, 2);   // Saturday bar dropped
});

test('loadAsset throws on unknown asset', () => {
  assert.throws(() => loadAsset(tmpRoot, 'NOPE'), /unknown asset/);
});

test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
