'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ASSETS } = require('../assets.js');
const { loadCosts } = require('../costs.js');
const v6f = require('../../engine_v6f.js');

test('every asset in ASSETS has an entry in costs.json', () => {
  const costs = loadCosts();
  for (const name of Object.keys(ASSETS)) {
    assert.ok(costs[name], `missing costs.json entry for ${name}`);
  }
});

test('every asset in ASSETS has an entry in costs_maker.json', () => {
  const makerPath = path.join(__dirname, '..', 'costs_maker.json');
  const makerCosts = JSON.parse(fs.readFileSync(makerPath, 'utf8'));
  for (const name of Object.keys(ASSETS)) {
    assert.ok(makerCosts[name], `missing costs_maker.json entry for ${name}`);
  }
});

test('engine_v6f classifies new indices/stocks as indices; existing symbols unchanged', () => {
  assert.strictEqual(v6f.getAssetCategory('SPX500'), 'indices');
  assert.strictEqual(v6f.getAssetCategory('AAPL'), 'indices');
  assert.strictEqual(v6f.getAssetCategory('GBPJPY'), 'forex');
  assert.strictEqual(v6f.getAssetCategory('XAUUSD'), 'metals');
});

test('engine_v6f displacement thresholds: new indices/stocks match indices values; existing unchanged', () => {
  const nvda = v6f.getDisplacementThreshold('prop', 'NVDA');
  assert.strictEqual(nvda.body, 0.75);
  assert.strictEqual(nvda.range, 0.95);

  const gbpjpy = v6f.getDisplacementThreshold('prop', 'GBPJPY');
  assert.strictEqual(gbpjpy.body, 0.85);
  assert.strictEqual(gbpjpy.range, 1.05);
});
