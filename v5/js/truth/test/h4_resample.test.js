'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resampleH4, filterStart, loadAsset } = require('../load.js');

const H = 3600;
function bar(time, o, h, l, c, v) {
  const d = new Date(time * 1000);
  return { time, open: o, high: h, low: l, close: c, volume: v,
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow: d.getUTCDay() };
}

test('resampleH4 aggregates four H1 bars into one UTC-aligned H4 bar', () => {
  const t0 = Date.parse('2024-01-02T00:00:00Z') / 1000; // bucket-aligned
  const h1 = [
    bar(t0 + 0 * H, 10, 12, 9, 11, 100),
    bar(t0 + 1 * H, 11, 15, 10, 14, 200),
    bar(t0 + 2 * H, 14, 14, 8, 9, 300),
    bar(t0 + 3 * H, 9, 10, 7, 8, 400),
  ];
  const h4 = resampleH4(h1);
  assert.strictEqual(h4.length, 1);
  assert.deepStrictEqual(
    { time: h4[0].time, open: h4[0].open, high: h4[0].high, low: h4[0].low,
      close: h4[0].close, volume: h4[0].volume, hour: h4[0].hour },
    { time: t0, open: 10, high: 15, low: 7, close: 8, volume: 1000, hour: 0 });
});

test('resampleH4 handles partial buckets and bucket boundaries', () => {
  const t0 = Date.parse('2024-01-02T00:00:00Z') / 1000;
  // hours 2,3 (partial first bucket) then hour 4 (next bucket)
  const h1 = [
    bar(t0 + 2 * H, 14, 14, 8, 9, 300),
    bar(t0 + 3 * H, 9, 10, 7, 8, 400),
    bar(t0 + 4 * H, 8, 9, 8, 9, 50),
  ];
  const h4 = resampleH4(h1);
  assert.strictEqual(h4.length, 2);
  assert.strictEqual(h4[0].time, t0);          // bucket start, not first bar time
  assert.strictEqual(h4[0].open, 14);          // first available bar's open
  assert.strictEqual(h4[1].time, t0 + 4 * H);
  assert.strictEqual(h4[1].hour, 4);
});

test('filterStart drops bars before the UTC date and keeps the boundary', () => {
  const s = Date.parse('2025-07-01T00:00:00Z') / 1000;
  const bars = [bar(s - H, 1, 1, 1, 1, 0), bar(s, 1, 1, 1, 1, 0), bar(s + H, 1, 1, 1, 1, 0)];
  const out = filterStart(bars, '2025-07-01');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].time, s);
  assert.strictEqual(filterStart(bars, null), bars); // falsy passthrough
});

test('loadAsset tf:H4 resamples the H1 CSV', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h4-'));
  const t0 = Date.parse('2024-01-02T00:00:00Z') / 1000;
  const rows = ['time,open,high,low,close,volume'];
  for (let k = 0; k < 8; k++) rows.push(`${t0 + k * H},${10 + k},${11 + k},${9 + k},${10.5 + k},10`);
  fs.writeFileSync(path.join(dir, 'BTCUSDT_H1.csv'), rows.join('\n'));
  const { bars, m5, h1 } = loadAsset(dir, 'BTCUSDT', { tf: 'H4' });
  assert.strictEqual(bars.length, 2);
  assert.strictEqual(bars[0].time, t0);
  assert.strictEqual(bars[1].close, 10.5 + 7);
  assert.strictEqual(m5, null);
  assert.strictEqual(h1, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('resampleBars M15: three M5 bars per UTC-aligned 900s bucket', () => {
  const { resampleBars } = require('../load.js');
  const t0 = Date.parse('2024-01-02T09:00:00Z') / 1000;
  const M = 300;
  const b = (time, o, h, l, c, v) => {
    const d = new Date(time * 1000);
    return { time, open: o, high: h, low: l, close: c, volume: v,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow: d.getUTCDay() };
  };
  const m5 = [
    b(t0 + 0 * M, 10, 12, 9, 11, 5),
    b(t0 + 1 * M, 11, 15, 10, 14, 5),
    b(t0 + 2 * M, 14, 14, 8, 9, 5),
    b(t0 + 3 * M, 9, 10, 8, 10, 7),   // next bucket (09:15)
  ];
  const m15 = resampleBars(m5, 900);
  assert.strictEqual(m15.length, 2);
  assert.deepStrictEqual(
    { time: m15[0].time, open: m15[0].open, high: m15[0].high, low: m15[0].low,
      close: m15[0].close, volume: m15[0].volume, hour: m15[0].hour, minute: m15[0].minute },
    { time: t0, open: 10, high: 15, low: 8, close: 9, volume: 15, hour: 9, minute: 0 });
  assert.strictEqual(m15[1].minute, 15);
});

test('loadAsset tf:M15 resamples the M5 CSV', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm15-'));
  const t0 = Date.parse('2024-01-02T00:00:00Z') / 1000;
  const rows = ['time,open,high,low,close,volume'];
  for (let k = 0; k < 6; k++) rows.push(`${t0 + k * 300},${10 + k},${11 + k},${9 + k},${10.5 + k},10`);
  fs.writeFileSync(path.join(dir, 'GBPJPY_M5.csv'), rows.join('\n'));
  const { bars, m5, h1 } = loadAsset(dir, 'GBPJPY', { tf: 'M15' });
  assert.strictEqual(bars.length, 2);
  assert.strictEqual(bars[0].time, t0);
  assert.strictEqual(bars[1].close, 10.5 + 5);
  assert.strictEqual(m5, null);
  assert.strictEqual(h1, null);
  fs.rmSync(dir, { recursive: true, force: true });
});
