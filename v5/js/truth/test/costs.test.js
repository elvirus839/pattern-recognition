const test = require('node:test');
const assert = require('node:assert');
const { costPerSide, roundTripCostR, loadCosts } = require('../costs.js');

test('absolute cost fields: spread/2 + slippage + commissionPct*price', () => {
  const cfg = { spread: 0.020, slippage: 0.004, commissionPct: 0.00003 };
  // price 195 (GBPJPY-like): 0.010 + 0.004 + 0.00585 = 0.01985
  assert.ok(Math.abs(costPerSide(cfg, 195) - 0.01985) < 1e-9);
});

test('relative cost fields resolve against price', () => {
  const cfg = { spreadPct: 0.0002, slippagePct: 0.0003, commissionPct: 0.0005 };
  // price 100: spread 0.02 -> half 0.01; slip 0.03; comm 0.05 => 0.09
  assert.ok(Math.abs(costPerSide(cfg, 100) - 0.09) < 1e-9);
});

test('roundTripCostR converts two sides into R units', () => {
  const cfg = { spread: 0.02, slippage: 0.0, commissionPct: 0 };
  // per side 0.01, round trip 0.02; risk 0.5 => 0.04 R
  assert.ok(Math.abs(roundTripCostR(cfg, 195, 0.5) - 0.04) < 1e-9);
});

test('loadCosts returns an entry for every asset in the registry', () => {
  const { ASSETS } = require('../assets.js');
  const costs = loadCosts();
  for (const name of Object.keys(ASSETS)) assert.ok(costs[name], `missing costs for ${name}`);
});
