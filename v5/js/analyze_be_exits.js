/**
 * analyze_be_exits.js — Equity curve analysis for BE (break-even) exits only
 * 
 * Filters all trades for only break-even outcomes and calculates:
 * - Final equity assuming 100 starting capital
 * - Per-asset breakdown
 * - Compound return
 */

'use strict';
const fs   = require('fs');
const path = require('path');
const { scanV6, SwingTracker: SwingTrackerV6, ZoneTracker: ZoneTrackerV6 } = require('./engine_v6');

// Config
const DATA_DIR    = path.join(__dirname, '..', 'data_pipeline', 'data');
const RISK_PCT    = 0.01;
const COMMISSION  = 0.00008;
const SLIPPAGE    = 0.00003;
const MAX_BARS_HOLD = 80;

// Asset metadata
const ASSET_META = {
  XAUUSD:  { type:'prop',   minGrade:'A' },
  XAGUSD:  { type:'prop',   minGrade:'A' },
  ES:      { type:'prop',   minGrade:'A' },
  NQ:      { type:'prop',   minGrade:'A' },
  EURUSD:  { type:'prop',   minGrade:'A' },
  GBPJPY:  { type:'prop',   minGrade:'A' },
  USDJPY:  { type:'prop',   minGrade:'A' },
  GBPUSD:  { type:'prop',   minGrade:'A' },
  BTCUSD:  { type:'crypto', minGrade:'A' },
  ETHUSDT: { type:'crypto', minGrade:'A' },
  SOLUSDT: { type:'crypto', minGrade:'A' },
  WIFUSDT: { type:'crypto', minGrade:'A+' },
  JUPUSDT: { type:'crypto', minGrade:'A+' },
};

// CSV parser
function loadCSV(filepath) {
  const text  = fs.readFileSync(filepath, 'utf8');
  const lines = text.trim().split('\n');
  if (lines.length < 2) return [];
  const headers = lines[0].toLowerCase().split(',').map(h => h.trim().replace(/[^a-z0-9_]/g,''));
  const idx = h => headers.indexOf(h);
  const iTime=idx('time'), iOpen=idx('open'), iHigh=idx('high'), iLow=idx('low'), iClose=idx('close'), iVol=idx('volume');
  if ([iTime,iOpen,iHigh,iLow,iClose].some(i=>i<0)) return [];
  const candles = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    if (parts.length < 5) continue;
    const time   = parseInt(parts[iTime]);
    const open   = parseFloat(parts[iOpen]);
    const high   = parseFloat(parts[iHigh]);
    const low    = parseFloat(parts[iLow]);
    const close  = parseFloat(parts[iClose]);
    const volume = iVol >= 0 ? parseFloat(parts[iVol]) : 10000;
    if ([time,open,high,low,close].some(isNaN) || close <= 0) continue;
    const d = new Date(time * 1000);
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();
    const dow  = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    candles.push({ time, open, high, low, close, volume, hour, minute, dow, isNews: false, isDisplacement: false });
  }
  return candles;
}

// Trade simulator
function simulateTrade(signal, candles, startBar) {
  const { dir, entry, sl, tp1, tp3, risk } = signal;
  const cost = (COMMISSION + SLIPPAGE) * 2;
  let remaining = 1.0, realizedR = 0, outcome = 'open', beSet = false, maxMAE = 0;

  for (let i = startBar + 1; i < candles.length; i++) {
    const c = candles[i];
    const adverse = dir==='BUY' ? (entry-c.low)/risk : (c.high-entry)/risk;
    if (adverse > maxMAE) maxMAE = adverse;

    const slPrice = beSet ? entry : sl;
    if ((dir==='BUY'&&c.low<=slPrice)||(dir==='SELL'&&c.high>=slPrice)) {
      realizedR -= remaining * (beSet ? 0 : 1);
      outcome = beSet ? 'be_exit' : 'sl'; break;
    }
    const tp1Hit = dir==='BUY' ? c.high>=tp1 : c.low<=tp1;
    if (tp1Hit && remaining > 0.45) {
      realizedR += 0.5; remaining -= 0.5; beSet = true; outcome = 'tp1+';
    }
    const tp3Hit = dir==='BUY' ? c.high>=tp3 : c.low<=tp3;
    if (tp3Hit && remaining > 0.05) {
      realizedR += remaining * 2.0; remaining = 0; outcome = 'tp3'; break;
    }
    if (i - startBar > MAX_BARS_HOLD) {
      const pnl = dir==='BUY' ? (c.close-entry)/risk : (entry-c.close)/risk;
      realizedR += remaining * pnl; outcome = 'timeout'; break;
    }
  }

  const safeRisk = risk || (entry * 0.001);
  realizedR -= cost / safeRisk * entry * 0.0001;
  return { rMultiple: realizedR, outcome, maxMAE, isWin: realizedR > 0 };
}

// Run backtest for one asset
function runAsset(asset) {
  const meta = ASSET_META[asset];
  const type = meta.type;
  const minGrade = meta.minGrade;

  // Load M5 data
  const csvPath = path.join(DATA_DIR, `${asset}_M5.csv`);
  const m5 = loadCSV(csvPath);
  if (m5.length < 100) {
    console.log(`  ⚠ Skipping ${asset} (${m5.length} bars)`);
    return null;
  }

  // Load H1 if available
  let h1 = [];
  const h1Path = path.join(DATA_DIR, `${asset}_H1.csv`);
  if (fs.existsSync(h1Path)) {
    h1 = loadCSV(h1Path);
  }

  // Run v6 scan
  const sw = new SwingTrackerV6(), zo = new ZoneTrackerV6();
  const trades = [];
  let last = -20;

  const MIN_WINDOW = 80;
  for (let i = MIN_WINDOW; i < m5.length - 2; i++) {
    if (i - last >= 6) {
      const w = m5.slice(0, i+1);
      const sigs = scanV6(w, type, minGrade, sw, zo, asset, h1);
      if (sigs.length && sigs[0].bar === w.length - 2) {
        const r = simulateTrade(sigs[0], m5, i);
        trades.push({ ...sigs[0], ...r, time: m5[i].time });
        last = i;
      }
    }
  }

  // Filter for BE exits only
  const beTrades = trades.filter(t => t.outcome === 'be_exit');

  // Calculate equity curve
  let equity = 100;
  let beEquity = 100;
  for (const t of trades) {
    equity *= (1 + t.rMultiple * RISK_PCT);
  }
  for (const t of beTrades) {
    beEquity *= (1 + t.rMultiple * RISK_PCT);
  }

  const totalReturn = ((equity - 100) / 100 * 100).toFixed(2);
  const beReturn = ((beEquity - 100) / 100 * 100).toFixed(2);

  return {
    asset,
    type,
    totalTrades: trades.length,
    beTrades: beTrades.length,
    bePercent: ((beTrades.length / trades.length) * 100).toFixed(1),
    allEquity: equity.toFixed(2),
    beEquity: beEquity.toFixed(2),
    allReturn: totalReturn,
    beReturn: beReturn,
  };
}

// Main
console.log('\n🔍 Break-Even Exit Analysis (v6 Engine)\n');
console.log('Starting Capital: 100\n');

const allAssets = Object.keys(ASSET_META);
const results = [];

for (const asset of allAssets) {
  process.stdout.write(`  ${asset.padEnd(10)} ... `);
  const result = runAsset(asset);
  if (result) {
    results.push(result);
    console.log(`✓ ${result.beTrades}/${result.totalTrades} BE exits`);
  } else {
    console.log('Skipped');
  }
}

console.log('\n' + '═'.repeat(100) + '\n');
console.log('Asset'.padEnd(12) + 'Type'.padEnd(10) + 'Trades'.padEnd(12) + 'BE Count'.padEnd(12) + 'BE %'.padEnd(10) + 'All Equity'.padEnd(14) + 'BE Equity'.padEnd(14) + 'All R%'.padEnd(10) + 'BE R%\n');
console.log('─'.repeat(100));

let totalAllEquity = 100;
let totalBeEquity = 100;
let totalTrades = 0;
let totalBeTrades = 0;

for (const r of results) {
  console.log(
    r.asset.padEnd(12) +
    r.type.padEnd(10) +
    r.totalTrades.toString().padEnd(12) +
    r.beTrades.toString().padEnd(12) +
    r.bePercent.toString().padEnd(10) +
    r.allEquity.toString().padEnd(14) +
    r.beEquity.toString().padEnd(14) +
    r.allReturn.toString().padEnd(10) +
    r.beReturn
  );
  totalTrades += r.totalTrades;
  totalBeTrades += r.beTrades;
}

console.log('\n' + '═'.repeat(100));
console.log('\n📊 SUMMARY (All Assets Combined via Equal-Weight Portfolio)\n');

// Calculate weighted average equity assuming equal allocation
let portfolioAllEquity = 100;
let portfolioBeEquity = 100;

for (const r of results) {
  const allReturnRate = parseFloat(r.allReturn) / 100;
  const beReturnRate = parseFloat(r.beReturn) / 100;
  
  portfolioAllEquity *= (1 + allReturnRate / results.length);
  portfolioBeEquity *= (1 + beReturnRate / results.length);
}

console.log(`Total Trades Analyzed: ${totalTrades}`);
console.log(`BE Exits: ${totalBeTrades} (${((totalBeTrades / totalTrades) * 100).toFixed(1)}%)\n`);

console.log(`📈 ALL TRADES (Full v6 Engine Performance):`);
console.log(`   Starting Capital: 100`);
console.log(`   Final Capital: ${portfolioAllEquity.toFixed(2)}`);
console.log(`   Total Return: ${((portfolioAllEquity - 100) / 100 * 100).toFixed(2)}%\n`);

console.log(`🎯 BE EXITS ONLY (Break-Even Outcomes):`);
console.log(`   Starting Capital: 100`);
console.log(`   Final Capital: ${portfolioBeEquity.toFixed(2)}`);
console.log(`   Total Return: ${((portfolioBeEquity - 100) / 100 * 100).toFixed(2)}%\n`);

console.log('\n' + '═'.repeat(100) + '\n');
