'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { getEngine } = require('../engines.js');
const { loadAsset } = require('../load.js');
const { ASSETS } = require('../assets.js');

const FROZEN = path.join(__dirname, '..', '..', '..', 'data_pipeline', 'data');

// Minimal M5-shaped flat window: no patterns should fire on constant OHLC,
// but the point of this smoke test is just "does not throw", not "fires".
function makeFlatCandles(count, T0 = Date.UTC(2026, 0, 5, 0, 0) / 1000, barSec = 300) {
  const candles = [];
  for (let i = 0; i < count; i++) {
    const time = T0 + i * barSec;
    const d = new Date(time * 1000);
    candles.push({
      time, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1000,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow: d.getUTCDay(),
    });
  }
  return candles;
}

const META = { type: 'prop', minGrade: 'A' };

test('getEngine("v6f") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v6f');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine("v4") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v4');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine("v5") smoke: scan on 200-bar flat window returns null/empty without throwing', () => {
  const eng = getEngine('v5');
  const st = eng.createState('XAGUSD', META);
  const w = makeFlatCandles(200);
  let sigs;
  assert.doesNotThrow(() => { sigs = eng.scan(st, w, META, 'XAGUSD', []); });
  assert.ok(sigs === null || sigs === undefined || sigs.length === 0);
});

test('getEngine throws a clear error for unknown engine names', () => {
  assert.throws(() => getEngine('nope'), /unknown engine/);
  assert.throws(() => getEngine('strategy:foo'), /unknown engine/);
});

// Integration-lite determinism check, reusing the frozen-data + timeout
// pattern from truth_integration.test.js: two fresh engine states scanning
// growing windows over the same frozen XAGUSD data must produce an
// identical signal sequence.
test('determinism: v4 produces an identical signal sequence over the frozen XAGUSD window across two fresh states',
  { timeout: 120000 }, () => {
    const { m5 } = loadAsset(FROZEN, 'XAGUSD');
    assert.ok(m5 && m5.length > 200, 'frozen XAGUSD M5 data must be present');
    const meta = ASSETS.XAGUSD;

    const collect = () => {
      const eng = getEngine('v4');
      const st = eng.createState('XAGUSD', meta);
      const out = [];
      let last = -20;
      for (let i = 80; i < m5.length - 2; i++) {
        if (i - last < 6) continue;
        const w = m5.slice(0, i + 1);
        const sigs = eng.scan(st, w, meta, 'XAGUSD', []);
        if (sigs && sigs.length && sigs[0].bar === w.length - 2) {
          out.push({ i, dir: sigs[0].dir, entry: sigs[0].entry, sl: sigs[0].sl, grade: sigs[0].grade });
          last = i;
        }
      }
      return out;
    };

    const r1 = collect();
    const r2 = collect();
    assert.ok(r1.length > 0, 'v4 should generate at least one signal over the frozen XAGUSD window');
    assert.deepStrictEqual(r1, r2);
  });
