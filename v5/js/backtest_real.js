/**
 * backtest_real.js — PatternScout v4/v5/v6/v8/v9 on real historical data
 */

'use strict';
const fs = require('fs');
const path = require('path');

const { scanV4 } = require('./engine_v4');
const { scanV5, SwingTracker: SwingTrackerV5, ZoneTracker: ZoneTrackerV5 } = require('./engine_v5');
const { scanV6, SwingTracker: SwingTrackerV6, ZoneTracker: ZoneTrackerV6 } = require('./engine_v6');
const { scanV8 } = require('./engine_v8');
const { scanV9 } = require('./engine_v9');

const DATA_DIR = path.join(__dirname, '..', 'data_pipeline', 'data');
const REPORT_PATH_V9 = path.join(__dirname, '..', 'PatternScout-RealData-Report-v9.html');
const CACHE_PATH = path.join(__dirname, 'real_results_cache.json');
const DEBUG_ASSET = process.argv.find(a => a.startsWith('--debug='))?.split('=')[1];

const RISK_PCT = 0.01;
const COMMISSION = 0.00008;
const SLIPPAGE = 0.00003;
const MAX_BARS_HOLD = 80;
const MAX_BARS_HOLD_1M = 120;

const ASSET_META = {
  XAUUSD:  { type:'prop',   minGrade:'A',  label:'Gold (XAU/USD)',      category:'Metals'       },
  XAGUSD:  { type:'prop',   minGrade:'A',  label:'Silver (XAG/USD)',    category:'Metals'       },
  ES:      { type:'prop',   minGrade:'A',  label:'S&P 500 (ES/SPY)',    category:'Indices'      },
  NQ:      { type:'prop',   minGrade:'A',  label:'Nasdaq 100 (NQ/QQQ)', category:'Indices'      },
  EURUSD:  { type:'prop',   minGrade:'A',  label:'EUR/USD',             category:'Forex Majors' },
  GBPJPY:  { type:'prop',   minGrade:'A',  label:'GBP/JPY',             category:'Forex Crosses'},
  USDJPY:  { type:'prop',   minGrade:'A',  label:'USD/JPY',             category:'Forex Majors' },
  GBPUSD:  { type:'prop',   minGrade:'A',  label:'GBP/USD',             category:'Forex Majors' },
  BTCUSD:  { type:'crypto', minGrade:'A',  label:'Bitcoin (BTC)',       category:'Mega Cap'     },
  ETHUSDT: { type:'crypto', minGrade:'A',  label:'Ethereum (ETH)',      category:'Mega Cap'     },
  SOLUSDT: { type:'crypto', minGrade:'A',  label:'Solana (SOL)',        category:'Mega Cap'     },
  WIFUSDT: { type:'crypto', minGrade:'A+', label:'dogwifhat (WIF)',     category:'Mid-Cap'      },
  JUPUSDT: { type:'crypto', minGrade:'A+', label:'Jupiter (JUP)',       category:'Small-Cap'    },
};

function loadCSV(filepath) {
  const text = fs.readFileSync(filepath, 'utf8');
  const lines = text.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].toLowerCase().split(',').map(h => h.trim().replace(/[^a-z0-9_]/g, ''));
  const idx = h => headers.indexOf(h);
  const iTime = idx('time');
  const iOpen = idx('open');
  const iHigh = idx('high');
  const iLow = idx('low');
  const iClose = idx('close');
  const iVol = idx('volume');
  if ([iTime, iOpen, iHigh, iLow, iClose].some(i => i < 0)) return [];

  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(',');
    if (p.length < 5) continue;
    const time = parseInt(p[iTime]);
    const open = parseFloat(p[iOpen]);
    const high = parseFloat(p[iHigh]);
    const low = parseFloat(p[iLow]);
    const close = parseFloat(p[iClose]);
    const volume = iVol >= 0 ? parseFloat(p[iVol]) : 1000;
    if ([time, open, high, low, close].some(isNaN) || close <= 0) continue;

    const d = new Date(time * 1000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push({
      time, open, high, low, close, volume,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow,
      isNews: false, isDisplacement: false,
    });
  }
  return out;
}

function loadCSVSafe(filepath) {
  return fs.existsSync(filepath) ? loadCSV(filepath) : [];
}

function loadAssetData(asset) {
  return {
    m5: loadCSVSafe(path.join(DATA_DIR, `${asset}_M5.csv`)),
    h1: loadCSVSafe(path.join(DATA_DIR, `${asset}_H1.csv`)),
    m1: loadCSVSafe(path.join(DATA_DIR, `${asset}_M1.csv`)),
  };
}

function simulateTrade(signal, candles, startBar, maxBarsHold = MAX_BARS_HOLD) {
  const { dir, entry, sl, tp1, tp2, tp3, risk, regimeMode } = signal;
  const cost = (COMMISSION + SLIPPAGE) * 2;

  if (regimeMode === 'rangeReversion') {
    for (let i = startBar + 1; i < candles.length; i++) {
      const c = candles[i];
      if ((dir === 'BUY' && c.low <= sl) || (dir === 'SELL' && c.high >= sl)) {
        return { rMultiple: -1 - (cost / (risk || entry * 0.001) * entry * 0.0001), outcome: 'sl', maxMAE: 1, isWin: false };
      }
      if ((dir === 'BUY' && c.high >= tp1) || (dir === 'SELL' && c.low <= tp1)) {
        const r = Math.abs(tp1 - entry) / risk;
        return { rMultiple: r - (cost / (risk || entry * 0.001) * entry * 0.0001), outcome: 'poc_exit', maxMAE: 0, isWin: true };
      }
      if (i - startBar > 72) {
        const pnl = dir === 'BUY' ? (c.close - entry) / risk : (entry - c.close) / risk;
        return { rMultiple: pnl - (cost / (risk || entry * 0.001) * entry * 0.0001), outcome: 'timeout', maxMAE: 0, isWin: pnl > 0 };
      }
    }
  }

  let remaining = 1.0;
  let realizedR = 0;
  let outcome = 'open';
  let beSet = false;
  let maxMAE = 0;

  for (let i = startBar + 1; i < candles.length; i++) {
    const c = candles[i];
    const adverse = dir === 'BUY' ? (entry - c.low) / risk : (c.high - entry) / risk;
    if (adverse > maxMAE) maxMAE = adverse;

    const slPrice = beSet ? entry : sl;
    if ((dir === 'BUY' && c.low <= slPrice) || (dir === 'SELL' && c.high >= slPrice)) {
      realizedR -= remaining * (beSet ? 0 : 1);
      outcome = beSet ? 'be_exit' : 'sl';
      break;
    }

    const tp1Hit = dir === 'BUY' ? c.high >= tp1 : c.low <= tp1;
    if (tp1Hit && remaining > 0.45) {
      realizedR += 0.5;
      remaining -= 0.5;
      beSet = true;
      outcome = 'tp1+';
    }

    const tp3Hit = dir === 'BUY' ? c.high >= tp3 : c.low <= tp3;
    if (tp3Hit && remaining > 0.05) {
      realizedR += remaining * 2.0;
      remaining = 0;
      outcome = 'tp3';
      break;
    }

    if (i - startBar > maxBarsHold) {
      const pnl = dir === 'BUY' ? (c.close - entry) / risk : (entry - c.close) / risk;
      realizedR += remaining * pnl;
      outcome = 'timeout';
      break;
    }
  }

  const safeRisk = risk || (entry * 0.001);
  realizedR -= cost / safeRisk * entry * 0.0001;
  return { rMultiple: realizedR, outcome, maxMAE, isWin: realizedR > 0 };
}

function calcMetrics(trades) {
  if (trades.length < 5) return null;

  const wins = trades.filter(t => t.rMultiple > 0);
  const losses = trades.filter(t => t.rMultiple <= 0);
  const gp = wins.reduce((s, t) => s + t.rMultiple, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.rMultiple, 0));
  const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
  const wr = wins.length / trades.length;
  const avgR = trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length;

  let eq = 1;
  let peak = 1;
  let maxDD = 0;
  let maxConsecLoss = 0;
  let consecLoss = 0;
  for (const t of trades) {
    eq *= (1 + t.rMultiple * RISK_PCT);
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak;
    if (dd > maxDD) maxDD = dd;
    if (t.rMultiple <= 0) {
      consecLoss++;
      if (consecLoss > maxConsecLoss) maxConsecLoss = consecLoss;
    } else {
      consecLoss = 0;
    }
  }

  const mean = avgR;
  const variance = trades.reduce((s, t) => s + (t.rMultiple - mean) ** 2, 0) / trades.length;
  const sharpe = variance > 0 ? mean / Math.sqrt(variance) * Math.sqrt(252 * 78) : 0;

  const outcomeDist = {};
  for (const t of trades) outcomeDist[t.outcome] = (outcomeDist[t.outcome] || 0) + 1;

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    pf: +pf.toFixed(3),
    wr: +(wr * 100).toFixed(1),
    avgR: +avgR.toFixed(3),
    maxDD: +(maxDD * 100).toFixed(2),
    sharpe: +sharpe.toFixed(2),
    totalR: +trades.reduce((s, t) => s + t.rMultiple, 0).toFixed(2),
    maxConsecLoss,
    outcomeDist,
  };
}

function summarizeV9Diagnostics(v9Stats) {
  const empty = {
    barRegimePct: { trending: 0, ranging: 0, transition: 0 },
    signalRegimePct: { trendFollowing: 0, rangeReversion: 0 },
    wyckoffPct: 0,
    mostFailedCondition: 'n/a',
  };
  if (!v9Stats || !v9Stats.totalBars) return empty;

  const totalBars = v9Stats.totalBars || 1;
  const totalSignals = v9Stats.totalSignals || 0;
  const fails = Object.entries(v9Stats.failCounts || {});
  const mostFailed = fails.sort((a, b) => b[1] - a[1])[0]?.[0] || 'n/a';

  return {
    barRegimePct: {
      trending: +(((v9Stats.regimeBars?.trending || 0) / totalBars) * 100).toFixed(1),
      ranging: +(((v9Stats.regimeBars?.ranging || 0) / totalBars) * 100).toFixed(1),
      transition: +(((v9Stats.regimeBars?.transition || 0) / totalBars) * 100).toFixed(1),
    },
    signalRegimePct: {
      trendFollowing: totalSignals ? +(((v9Stats.signalModes?.trendFollowing || 0) / totalSignals) * 100).toFixed(1) : 0,
      rangeReversion: totalSignals ? +(((v9Stats.signalModes?.rangeReversion || 0) / totalSignals) * 100).toFixed(1) : 0,
    },
    wyckoffPct: totalSignals ? +(((v9Stats.wyckoffSignals || 0) / totalSignals) * 100).toFixed(1) : 0,
    mostFailedCondition: mostFailed,
  };
}

function scoreDemoCandidate(asset, v9metrics, assetMeta) {
  if (!v9metrics || v9metrics.trades < 10) return { score: 0, reason: 'insufficient trades' };

  let score = 0;
  const reasons = [];

  if (v9metrics.pf >= 2.0) { score += 40; reasons.push('PF ≥ 2.0 ✓✓'); }
  else if (v9metrics.pf >= 1.6) { score += 30; reasons.push('PF ≥ 1.6 ✓'); }
  else if (v9metrics.pf >= 1.3) { score += 18; reasons.push('PF ≥ 1.3'); }
  else if (v9metrics.pf >= 1.1) { score += 8; reasons.push('PF ≥ 1.1 (marginal)'); }
  else return { score: 0, reason: 'PF < 1.1 — not viable' };

  if (v9metrics.maxDD <= 4) { score += 25; reasons.push('DD ≤ 4% ✓✓ (prop safe)'); }
  else if (v9metrics.maxDD <= 7) { score += 18; reasons.push('DD ≤ 7% ✓'); }
  else if (v9metrics.maxDD <= 10) { score += 8; reasons.push('DD ≤ 10% (borderline)'); }
  else { score -= 10; reasons.push('DD > 10% ✗'); }

  if (v9metrics.wr >= 60) { score += 20; reasons.push('WR ≥ 60% ✓✓'); }
  else if (v9metrics.wr >= 55) { score += 14; reasons.push('WR ≥ 55% ✓'); }
  else if (v9metrics.wr >= 50) { score += 8; reasons.push('WR ≥ 50%'); }
  else reasons.push('WR < 50% (below breakeven)');

  const monthlyTrades = v9metrics.trades / 3;
  if (monthlyTrades >= 30) { score += 10; reasons.push(`~${monthlyTrades.toFixed(0)}/mo ✓`); }
  else if (monthlyTrades >= 15) { score += 6; reasons.push(`~${monthlyTrades.toFixed(0)}/mo`); }
  else { score += 2; reasons.push(`~${monthlyTrades.toFixed(0)}/mo (low freq)`); }

  if (v9metrics.sharpe >= 2) score += 5;
  else if (v9metrics.sharpe >= 1) score += 3;

  if (v9metrics.maxConsecLoss >= 8) { score -= 10; reasons.push('MaxCL ≥ 8 ✗'); }
  if (v9metrics.trades < 20) { score -= 5; reasons.push('Low sample size'); }

  return {
    asset,
    type: assetMeta.type,
    score: Math.max(0, score),
    pf: v9metrics.pf,
    dd: v9metrics.maxDD,
    wr: v9metrics.wr,
    trades: v9metrics.trades,
    monthly: monthlyTrades.toFixed(0),
    sharpe: v9metrics.sharpe,
    reasons,
    recommend: score >= 60 ? 'STRONG BUY' : score >= 40 ? 'CONSIDER' : 'PASS',
  };
}

function getSessionHint(meta) {
  if (meta.category === 'Indices') return 'NY Open / NY Afternoon';
  if (meta.category === 'Metals') return 'London Open / NY Open';
  if (meta.category.includes('Forex')) return 'London Open / NY AM';
  return 'London + NY overlap';
}

function getDemoSetup(asset, meta) {
  return {
    timeframe: 'M5',
    session: getSessionHint(meta),
    riskPct: meta.type === 'prop' ? '0.50% to 0.75%' : '0.75% to 1.00%',
    maxTradesPerDay: meta.type === 'prop' ? '2' : '3',
  };
}

function runAsset(asset, m5, h1 = [], m1 = []) {
  const meta = ASSET_META[asset] || { type: 'prop', minGrade: 'A' };
  const assetType = meta.type;
  const minGrade = meta.minGrade;

  const sw5 = new SwingTrackerV5(); const zo5 = new ZoneTrackerV5();
  const sw6 = new SwingTrackerV6(); const zo6 = new ZoneTrackerV6();
  const sw8 = new SwingTrackerV6(); const zo8 = new ZoneTrackerV6();
  const sw9 = new SwingTrackerV6(); const zo9 = new ZoneTrackerV6();

  const trades4 = [];
  const trades5 = [];
  const trades6 = [];
  const trades8 = [];
  const trades9 = [];
  let last4 = -20;
  let last5 = -20;
  let last6 = -20;
  let last8 = -20;
  let last9 = -20;

  const minWindow = 80;
  for (let i = minWindow; i < m5.length - 2; i++) {
    const w = m5.slice(0, i + 1);

    if (i - last4 >= 6) {
      const sigs = scanV4(w, assetType, minGrade);
      if (sigs.length && sigs[0].bar === w.length - 2) {
        trades4.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
        last4 = i;
      }
    }

    if (i - last5 >= 6) {
      const sigs = scanV5(w, assetType, minGrade, sw5, zo5);
      if (sigs.length && sigs[0].bar === w.length - 2) {
        trades5.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
        last5 = i;
      }
    }

    if (i - last6 >= 6) {
      const sigs = scanV6(w, assetType, minGrade, sw6, zo6, asset, h1);
      if (sigs.length && sigs[0].bar === w.length - 2) {
        trades6.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
        last6 = i;
      }
    }

    if (m1.length >= 2000 && i >= 100 && i - last8 >= 6) {
      const lastM5Time = m5[i].time;
      const wM1 = m1.filter(c => c.time <= lastM5Time);
      if (wM1.length >= 100) {
        const sigs = scanV8(w, wM1, assetType, minGrade, sw8, zo8, asset, h1);
        if (sigs.length) {
          const sig = sigs[0];
          const sigBar = m1.findIndex(c => c.time === sig.time);
          const startBar = sigBar >= 0 ? sigBar : (wM1.length - 1);
          trades8.push({ ...sig, ...simulateTrade(sig, m1, startBar, MAX_BARS_HOLD_1M), time: sig.time || m5[i].time });
          last8 = i;
        }
      }
    }

    if (i - last9 >= 6) {
      const sigs = scanV9(w, assetType, minGrade, sw9, zo9, asset, h1);
      if (sigs.length && sigs[0].bar === w.length - 2) {
        trades9.push({ ...sigs[0], ...simulateTrade(sigs[0], m5, i), time: m5[i].time });
        last9 = i;
      }
    }
  }

  return {
    asset,
    meta,
    candles: m5.length,
    candles1m: m1.length,
    dateRange: {
      start: new Date(m5[0].time * 1000).toISOString().slice(0, 10),
      end: new Date(m5[m5.length - 1].time * 1000).toISOString().slice(0, 10),
    },
    v4: calcMetrics(trades4),
    v5: calcMetrics(trades5),
    v6: calcMetrics(trades6),
    v8: calcMetrics(trades8),
    v9: calcMetrics(trades9),
    v9Detail: summarizeV9Diagnostics(zo9.v9Stats),
    v9Debug: (zo9.v9Debug || []).slice(-20),
    trades4, trades5, trades6, trades8, trades9,
  };
}

function printV9Debug(result) {
  if (!DEBUG_ASSET || result.asset !== DEBUG_ASSET) return;
  const entries = result.v9Debug || [];
  console.log(`  [DEBUG ${result.asset}] last ${entries.length} v9 candidates`);
  for (const entry of entries) {
    const when = entry.time ? new Date(entry.time * 1000).toISOString() : 'n/a';
    const dirs = entry.directions?.length ? entry.directions.join('/') : 'none';
    const conds = entry.conditions
      ? Object.entries(entry.conditions).map(([key, ok]) => `${key}=${ok ? 'Y' : 'N'}`).join(' ')
      : 'conds=n/a';
    console.log(`    bar ${entry.bar} ${when} regime=${entry.regime} adx=${entry.adx} structure=${entry.structure} htfBias=${entry.htfBias} inKZ=${entry.inKillZone} dirs=${dirs} fail=${entry.failedAt || 'pass'} ${conds}`);
  }
}

function buildReport(allResults, runTime) {
  const prop = allResults.filter(r => r.meta.type === 'prop');
  const crypto = allResults.filter(r => r.meta.type === 'crypto');
  const valid = allResults.filter(r => r.v4 && r.v5 && r.v6);
  const v8valid = allResults.filter(r => r.v8);
  const v9valid = allResults.filter(r => r.v9);

  const metricAvg = (items, ver, key) => items.length
    ? items.reduce((s, r) => s + (r[ver]?.[key] || 0), 0) / items.length
    : NaN;
  const fmt = v => Number.isFinite(v) ? v.toFixed(2) : 'N/A';
  const pfColor = pf => pf >= 1.5 ? '#2e7d32' : pf >= 1.2 ? '#c79200' : pf >= 1.0 ? '#ef6c00' : '#c62828';
  const dqClass = bars => bars < 2000 ? 'dq-bad' : bars < 5000 ? 'dq-warn' : 'dq-good';
  const dqText = bars => bars < 2000 ? 'poor' : bars < 5000 ? 'limited' : 'ok';

  const propAvg6 = metricAvg(prop.filter(r => r.v6), 'v6', 'pf');
  const propAvg9 = metricAvg(prop.filter(r => r.v9), 'v9', 'pf');
  const crypAvg6 = metricAvg(crypto.filter(r => r.v6), 'v6', 'pf');
  const crypAvg9 = metricAvg(crypto.filter(r => r.v9), 'v9', 'pf');

  const totalTrades = {
    v4: valid.reduce((s, r) => s + (r.v4?.trades || 0), 0),
    v5: valid.reduce((s, r) => s + (r.v5?.trades || 0), 0),
    v6: valid.reduce((s, r) => s + (r.v6?.trades || 0), 0),
    v8: v8valid.reduce((s, r) => s + (r.v8?.trades || 0), 0),
    v9: v9valid.reduce((s, r) => s + (r.v9?.trades || 0), 0),
  };

  const summaryCards = `
    <div class="card"><div class="k">Prop Avg PF</div><div class="v">v6 ${fmt(propAvg6)} -> v9 ${fmt(propAvg9)}</div></div>
    <div class="card"><div class="k">Crypto Avg PF</div><div class="v">v6 ${fmt(crypAvg6)} -> v9 ${fmt(crypAvg9)}</div></div>
    <div class="card"><div class="k">Total Trades</div><div class="v">v6 ${totalTrades.v6.toLocaleString()} · v8 ${totalTrades.v8.toLocaleString()} · v9 ${totalTrades.v9.toLocaleString()}</div></div>
    <div class="card"><div class="k">Coverage</div><div class="v">v4 ${totalTrades.v4.toLocaleString()} · v5 ${totalTrades.v5.toLocaleString()} · v6 ${totalTrades.v6.toLocaleString()}</div></div>`;

  const rows = allResults.map(r => {
    const cell = m => m ? `<b style="color:${pfColor(m.pf)}">${m.pf}</b><div class="small">WR ${m.wr}% · DD ${m.maxDD}% · T ${m.trades}</div>` : '<span class="dim">n/a</span>';
    return `<tr>
      <td><b>${r.asset}</b><div class="dim">${r.dateRange.start} -> ${r.dateRange.end}</div></td>
      <td><span class="${dqClass(r.candles1m)}">${r.candles1m.toLocaleString()} (${dqText(r.candles1m)})</span></td>
      <td>${cell(r.v4)}</td>
      <td>${cell(r.v5)}</td>
      <td>${cell(r.v6)}</td>
      <td>${cell(r.v8)}</td>
      <td>${cell(r.v9)}</td>
    </tr>`;
  }).join('');

  const v9DetailRows = allResults.map(r => {
    const d = r.v9Detail;
    return `<div class="v9-detail">
      <div><b>${r.asset}</b> · trend bars ${d.barRegimePct.trending}% · range bars ${d.barRegimePct.ranging}% · transition bars ${d.barRegimePct.transition}%</div>
      <div class="regime-bar">
        <span>TREND</span><div class="bar track"><div class="bar fill trend" style="width:${d.signalRegimePct.trendFollowing}%"></div></div>${d.signalRegimePct.trendFollowing}%
        <span>RANGE</span><div class="bar track"><div class="bar fill range" style="width:${d.signalRegimePct.rangeReversion}%"></div></div>${d.signalRegimePct.rangeReversion}%
        <span>BLOCKED</span><div class="bar track"><div class="bar fill blocked" style="width:${d.barRegimePct.transition}%"></div></div>${d.barRegimePct.transition}%
      </div>
      <div class="small">Wyckoff-confirmed signals: ${d.wyckoffPct}% · Most common gate failure: ${d.mostFailedCondition}</div>
    </div>`;
  }).join('');

  const outcomeRows = allResults.map(r => {
    const pct = (m, key) => m && m.outcomeDist && m.trades ? (((m.outcomeDist[key] || 0) / m.trades) * 100).toFixed(0) + '%' : '—';
    return `<tr>
      <td><b>${r.asset}</b></td>
      <td>${pct(r.v6, 'sl')}</td><td>${pct(r.v8, 'sl')}</td><td>${pct(r.v9, 'sl')}</td>
      <td>${pct(r.v6, 'be_exit')}</td><td>${pct(r.v8, 'be_exit')}</td><td>${pct(r.v9, 'be_exit')}</td>
      <td>${pct(r.v6, 'tp3')}</td><td>${pct(r.v8, 'tp3')}</td><td>${pct(r.v9, 'tp3')}</td>
    </tr>`;
  }).join('');

  const candidates = allResults.map(r => ({ ...scoreDemoCandidate(r.asset, r.v9, r.meta), meta: r.meta })).filter(c => c.score > 0).sort((a, b) => b.score - a.score);
  const topProp = candidates.filter(c => c.type === 'prop' && c.score >= 40).slice(0, 3);
  const topCrypto = candidates.filter(c => c.type === 'crypto' && c.score >= 40).slice(0, 2);

  const demoRows = [...topProp, ...topCrypto].map((c, idx) => `<tr>
    <td>${idx + 1}</td>
    <td><b>${c.asset}</b></td>
    <td>${c.type}</td>
    <td>${c.score}</td>
    <td>${c.pf}</td>
    <td>${c.wr}%</td>
    <td>${c.dd}%</td>
    <td>${c.monthly}</td>
    <td>${c.sharpe}</td>
    <td><b>${c.recommend}</b></td>
    <td>${c.reasons.join(' · ')}</td>
  </tr>`).join('');

  const setupCards = [...topProp, ...topCrypto].map(c => {
    const setup = getDemoSetup(c.asset, c.meta);
    return `<div class="setup-card"><b>${c.asset}</b><div class="small">Timeframe: ${setup.timeframe}</div><div class="small">Session: ${setup.session}</div><div class="small">Risk: ${setup.riskPct}</div><div class="small">Max trades/day: ${setup.maxTradesPerDay}</div></div>`;
  }).join('');

  const propText = topProp.length ? topProp.map(c => c.asset).join(', ') : 'no prop candidates above threshold yet';
  const cryptoText = topCrypto.length ? topCrypto.map(c => c.asset).join(', ') : 'no crypto candidates above threshold yet';
  const startHere = `Start with ${propText} for a prop-firm demo. Run M5 only during the strongest session windows and cap risk below 0.75% per trade. For crypto, focus on ${cryptoText} with tighter daily trade caps and stop trading after two losing setups in one session.`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>PatternScout v9 Report</title>
<style>
:root{--v4:#173f6b;--v5:#c58b12;--v6:#2e7d32;--v8:#8e24aa;--v9:#ad1457;--bg:#f7f1e7;--line:#d8c9a7;--text:#24313f;--dim:#6e7b86;}
body{margin:0;background:radial-gradient(circle at top left,#fffaf0 0%,#f4ead7 52%,#efe0c8 100%);font-family:Georgia,serif;color:var(--text)}
.wrap{max-width:1550px;margin:0 auto;padding:24px}
h1,h2,h3{margin:0 0 10px 0}.sub{color:var(--dim);margin-bottom:14px}
.note{border-left:4px solid var(--v9);padding:10px 12px;background:#f9e6ef;margin:10px 0 20px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
.card,.setup-card{border:1px solid var(--line);background:#fffaf0;padding:10px;border-radius:8px}
.card .k{font-size:11px;color:var(--dim)} .card .v{font-size:22px;font-weight:700}
table{width:100%;border-collapse:collapse;background:#fffdf8}th,td{border-bottom:1px solid #eadfc8;padding:8px 10px;vertical-align:top;font-size:12px}th{background:#ecdfc6;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.dim,.small{color:var(--dim);font-size:11px}.dq-good{color:#2e7d32;font-weight:700}.dq-warn{color:#c79200;font-weight:700}.dq-bad{color:#c62828;font-weight:700}
.v9-detail{border:1px solid #eadfc8;background:#fffaf4;padding:10px;border-radius:8px;margin:8px 0}.regime-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}.bar.track{width:110px;height:10px;background:#ece3d1;border-radius:999px;overflow:hidden}.bar.fill{height:10px}.fill.trend{background:#2e7d32}.fill.range{background:#c79200}.fill.blocked{background:#c62828}
.setup-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:10px}.recommendation-box{border:1px solid var(--line);background:#fff6ea;padding:14px;border-radius:10px;margin-top:12px}.footer{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--dim)}
@media (max-width:1100px){.grid,.setup-grid{grid-template-columns:repeat(2,1fr)}}@media (max-width:700px){.grid,.setup-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<div class="wrap">
  <h1>PatternScout v4 / v5 / v6 / v8 / v9</h1>
  <div class="sub">Run time: ${runTime} · Assets: ${allResults.length}</div>
  <div class="note">v9 replaces ICT pattern scoring with five binary gates: HTF bias, kill zone, regime, price-at-value, and imbalance/Wyckoff confirmation. v8 is shown for comparison when 1m data exists. v7 is intentionally excluded from the final table.</div>
  <div class="grid">${summaryCards}</div>

  <h2>5-Way Comparison</h2>
  <table>
    <thead>
      <tr><th>Asset</th><th>M1 Bars</th><th>v4</th><th>v5</th><th>v6</th><th>v8</th><th>v9</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <h2 style="margin-top:18px">v9 Regime and Gate Detail</h2>
  ${v9DetailRows}

  <h2 style="margin-top:18px">Outcome Snapshot</h2>
  <table>
    <thead>
      <tr><th>Asset</th><th>v6 SL%</th><th>v8 SL%</th><th>v9 SL%</th><th>v6 BE%</th><th>v8 BE%</th><th>v9 BE%</th><th>v6 TP3%</th><th>v8 TP3%</th><th>v9 TP3%</th></tr>
    </thead>
    <tbody>${outcomeRows}</tbody>
  </table>

  <div class="demo-section" style="margin-top:20px">
    <h2>Demo Account Candidates</h2>
    <p class="small">Ranked by composite score. Top 3 prop and top 2 crypto with score ≥ 40 are listed.</p>
    <table>
      <thead>
        <tr><th>Rank</th><th>Asset</th><th>Type</th><th>Score /100</th><th>v9 PF</th><th>v9 WR</th><th>v9 MaxDD</th><th>~Monthly Trades</th><th>Sharpe</th><th>Verdict</th><th>Key Reasons</th></tr>
      </thead>
      <tbody>${demoRows || '<tr><td colspan="11">No assets cleared the demo threshold yet.</td></tr>'}</tbody>
    </table>

    <div class="recommendation-box">
      <h3>Recommended Demo Setup</h3>
      <p>${startHere}</p>
      <div class="setup-grid">${setupCards || '<div class="setup-card">No qualifying setups yet.</div>'}</div>
    </div>
  </div>

  <div class="footer">Generated ${new Date().toUTCString()} · Data sources: existing M5/H1/M1 CSVs in the workspace.</div>
</div>
</body>
</html>`;
}

async function main() {
  const t0 = Date.now();
  const filterAsset = process.argv.find(a => a.startsWith('--asset='))?.split('=')[1];

  console.log('\n╔════════════════════════════════════════════════════════════════╗');
  console.log(  '║  PatternScout v4/v5/v6/v8/v9 — Real Data Backtest            ║');
  console.log(  '╚════════════════════════════════════════════════════════════════╝\n');

  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR).filter(f => f.endsWith('_M5.csv'));
  } catch (e) {
    console.log(`Data dir missing: ${DATA_DIR}`);
  }
  if (filterAsset) files = files.filter(f => f.startsWith(filterAsset));

  const allResults = [];
  for (const file of files) {
    const asset = file.replace('_M5.csv', '');
    if (!ASSET_META[asset]) continue;

    const data = loadAssetData(asset);
    if (data.m5.length < 100) continue;

    console.log(`\n${asset.padEnd(12)} ${data.m5.length.toLocaleString()} M5 · ${data.h1.length.toLocaleString()} H1 · ${data.m1.length.toLocaleString()} M1`);
    const result = runAsset(asset, data.m5, data.h1, data.m1);
    allResults.push(result);

    if (result.v6) console.log(`  v6 PF ${result.v6.pf} WR ${result.v6.wr}% T ${result.v6.trades}`);
    if (result.v8) console.log(`  v8 PF ${result.v8.pf} WR ${result.v8.wr}% T ${result.v8.trades}`);
    else console.log(`  v8 n/a (${result.candles1m} M1 bars)`);
    if (result.v9) console.log(`  v9 PF ${result.v9.pf} WR ${result.v9.wr}% T ${result.v9.trades} · fail:${result.v9Detail.mostFailedCondition}`);
    else console.log(`  v9 n/a (few/no trades, raw T ${result.trades9.length})`);
    printV9Debug(result);
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1) + 's';
  fs.writeFileSync(CACHE_PATH, JSON.stringify(allResults.map(r => ({
    asset: r.asset,
    meta: r.meta,
    candles: r.candles,
    candles1m: r.candles1m,
    dateRange: r.dateRange,
    v4: r.v4,
    v5: r.v5,
    v6: r.v6,
    v8: r.v8,
    v9: r.v9,
    v9Detail: r.v9Detail,
  })), null, 2));

  const html = buildReport(allResults, elapsed);
  fs.writeFileSync(REPORT_PATH_V9, html);
  console.log(`\n✓ Report: ${REPORT_PATH_V9} (${elapsed})\n`);
}

main().catch(err => { console.error(err); process.exit(1); });
