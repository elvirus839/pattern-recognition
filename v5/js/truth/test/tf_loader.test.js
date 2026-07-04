const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadAsset, filterEnd } = require('../load.js');
const { runAsset } = require('../../backtest_truth.js');

const FROZEN = path.join(__dirname, '..', '..', '..', 'data_pipeline', 'data');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tfload-'));
let seq = 0;

// Monday 2026-06-29 00:00 UTC — avoids weekend-drop interference.
const T0 = Date.UTC(2026, 5, 29, 0, 0) / 1000;
const HOUR = 3600;
const M5 = 300;

function writeCsv(dir, asset, tf, rows) {
  fs.writeFileSync(path.join(dir, `${asset}_${tf}.csv`),
    'time,open,high,low,close,volume\n' + rows.join('\n') + '\n');
}

function assetDir(asset, { m5, h1 } = {}) {
  const d = path.join(tmpRoot, `data${seq++}`);
  fs.mkdirSync(d, { recursive: true });
  if (m5) writeCsv(d, asset, 'M5', m5);
  if (h1) writeCsv(d, asset, 'H1', h1);
  return d;
}

test('loadAsset(dir, asset, {tf:"H1"}) returns H1 rows as `bars`, h1 key is null', () => {
  const h1rows = [0, 1, 2].map(k => `${T0 + k * HOUR},1,2,0.5,1.5,10`);
  const dir = assetDir('BTCUSDT', { h1: h1rows });
  const { bars, h1 } = loadAsset(dir, 'BTCUSDT', { tf: 'H1' });
  assert.strictEqual(bars.length, 3);
  assert.strictEqual(h1, null);
});

test('default call (2-arg, no opts) is unchanged: bars===m5 alias, h1 pair loaded', () => {
  const m5rows = [0, 1].map(k => `${T0 + k * M5},1,2,0.5,1.5,10`);
  const h1rows = [0].map(k => `${T0 + k * HOUR},1,2,0.5,1.5,10`);
  const dir = assetDir('BTCUSDT', { m5: m5rows, h1: h1rows });
  const { bars, m5, h1 } = loadAsset(dir, 'BTCUSDT');
  assert.strictEqual(bars, m5, 'bars and m5 must be the same array (alias)');
  assert.strictEqual(m5.length, 2);
  assert.strictEqual(h1.length, 1);
});

test('explicit {tf:"M5"} behaves identically to the 2-arg default', () => {
  const m5rows = [`${T0},1,2,0.5,1.5,10`];
  const dir = assetDir('GBPJPY', { m5: m5rows });
  const { bars, m5, h1 } = loadAsset(dir, 'GBPJPY', { tf: 'M5' });
  assert.strictEqual(bars, m5);
  assert.strictEqual(m5.length, 1);
  assert.strictEqual(h1, null); // no H1 file present
});

test('existing 2-arg call sites still work unmodified (backward compat)', () => {
  const m5rows = [`${T0},1,2,0.5,1.5,10`];
  const dir = assetDir('GBPJPY', { m5: m5rows });
  const { m5, h1 } = loadAsset(dir, 'GBPJPY');
  assert.strictEqual(m5.length, 1);
  assert.strictEqual(h1, null);
});

test('filterEnd drops bars at/after the UTC date', () => {
  const bars = [
    { time: Date.UTC(2026, 2, 30, 23, 0) / 1000 },  // 2026-03-30 23:00 -> kept
    { time: Date.UTC(2026, 2, 31, 0, 0) / 1000 },   // exactly 2026-03-31 00:00 -> dropped
    { time: Date.UTC(2026, 2, 31, 5, 0) / 1000 },   // after -> dropped
  ];
  const filtered = filterEnd(bars, '2026-03-31');
  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].time, bars[0].time);
});

test('filterEnd passes bars through unchanged when no end date given', () => {
  const bars = [{ time: 1 }, { time: 2 }];
  assert.strictEqual(filterEnd(bars, null), bars);
  assert.strictEqual(filterEnd(bars, undefined), bars);
});

// M5-mode --end regression (folded in from Task 4's review): pins the
// emergent invariant that no post-end data leaks into results via the H1
// merge guard (`h1[hPtr].time <= m5[i].time`) - every trade timestamp must
// stay strictly before the end cutoff.
test('M5 --end regression: no post-end data leaks into any trade timestamp (h1w merge guard)',
  { timeout: 120000 }, () => {
    const endCutoff = Date.UTC(2026, 1, 1) / 1000; // 2026-02-01 00:00 UTC
    const r = runAsset('XAGUSD', {
      datadir: FROZEN, end: '2026-02-01', window: 0, validity: 12, maxbars: 80,
    });
    assert.ok(r, 'runAsset should return a result for frozen XAGUSD');
    assert.ok(r.trades.length > 0, 'expect at least one trade before the end cutoff');
    for (const t of r.trades) {
      assert.ok(t.signalTime < endCutoff, `signalTime ${t.signalTime} must be < end cutoff`);
      assert.ok(t.fillTime < endCutoff, `fillTime ${t.fillTime} must be < end cutoff`);
      assert.ok(t.exitTime < endCutoff, `exitTime ${t.exitTime} must be < end cutoff`);
    }
  });

test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
