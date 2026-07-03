// Cost model. FX/metals: FTMO-style raw spread + commission per side.
// Indices: CFD spread in bp. Crypto: MiCA-venue taker fee + spread + impact.
// Absolute fields (spread, slippage) are price units; *Pct fields are
// fractions of current price; commissionPct is per side.
const fs = require('fs');
const path = require('path');

function loadCosts(p = path.join(__dirname, 'costs.json')) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function costPerSide(cfg, price) {
  const spread = cfg.spread ?? (cfg.spreadPct ?? 0) * price;
  const slip = cfg.slippage ?? (cfg.slippagePct ?? 0) * price;
  const comm = (cfg.commissionPct ?? 0) * price;
  return spread / 2 + slip + comm;
}

function roundTripCostR(cfg, entry, risk) {
  if (!(risk > 0)) throw new Error('risk must be > 0');
  return (2 * costPerSide(cfg, entry)) / risk;
}

module.exports = { loadCosts, costPerSide, roundTripCostR };
