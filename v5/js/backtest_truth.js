#!/usr/bin/env node
// Truth-pass harness. Runs engine_v6f over M5 data with honest fills,
// documented PropTP exits, per-asset costs, and regime/direction splits.
// Legacy backtest_real.js is untouched; this file replaces its fill/cost/
// metrics layer while mirroring its scan cadence exactly.
const fs = require('fs');
const path = require('path');
const { ASSETS } = require('./truth/assets.js');
const { loadCosts, roundTripCostR } = require('./truth/costs.js');
const { resolveEntryFill } = require('./truth/fills.js');
const { simulateExits } = require('./truth/exits.js');
const { splitMetrics, equityDD, bootstrapPF, basicMetrics } = require('./truth/metrics2.js');
const { loadAsset, filterEnd } = require('./truth/load.js');
const { loadRegimeCSV, regimeLookup } = require('./truth/regimes.js');
const { buildRangeLookup } = require('./truth/ranges.js');
const { getEngine, parseBracket } = require('./truth/engines.js');
const { parseArg } = require('./truth/cli.js');

// ATR14 anchored at absolute bar index `idx` (used for ctx.atr, independent
// of any strategy's own internal ATR calc over its windowed slice).
function atr14At(bars, idx) {
  if (idx < 14) return null;
  let s = 0;
  for (let k = idx - 13; k <= idx; k++) {
    const tr = Math.max(bars[k].high - bars[k].low,
      Math.abs(bars[k].high - bars[k - 1].close),
      Math.abs(bars[k].low - bars[k - 1].close));
    s += tr;
  }
  return s / 14;
}

function maxConcurrent(trades) {
  const ev = [];
  for (const t of trades) { ev.push([t.fillTime, 1], [t.exitTime, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0;
  for (const [, d] of ev) { cur += d; if (cur > max) max = cur; }
  return max;
}

function runAsset(asset, opts) {
  const meta = ASSETS[asset];
  if (!meta) throw new Error(`unknown asset ${asset}`);
  const engineName = opts.engine || 'v6f';
  // Legacy engines (v4/v5/v6f/v9f) were calibrated on M5 bars and, on M5,
  // get a real H4 HTF feed (see loadAsset's `h1` key). Running one of them
  // on a non-M5 primary series (e.g. --tf=H1, wave-1/2 style) has no HTF
  // feed at all and is outside anything these engines were tuned or tested
  // against — warn loudly, but don't block (strategy: engines are TF-agnostic
  // by design and are exempt).
  if (opts.tf && opts.tf !== 'M5' && !engineName.startsWith('strategy:')) {
    console.warn(`WARN: legacy engine ${engineName} was calibrated for M5; running on ${opts.tf} is untested (no H1 HTF feed)`);
  }
  const { bars, h1 } = loadAsset(opts.datadir, asset, { tf: opts.tf || 'M5' });
  const m5 = opts.end ? filterEnd(bars, opts.end) : bars;
  if (!m5 || m5.length < 200) return null;
  const cost = loadCosts(opts.costs || undefined)[asset];
  if (!cost) throw new Error(`no costs configured for ${asset}`);
  // --bracket=1,1.5,2 (default = current PropTP ladder multiples) - keeps
  // exit geometry a CLI variable for all engines/strategies (Task 5).
  // opts.bracket is optional (defaults silently); if PROVIDED it must be
  // exactly three finite numbers - parseBracket throws otherwise, no silent
  // fallback to the default on malformed input.
  const bracket = opts.bracket === undefined ? [1, 1.5, 2] : parseBracket(opts.bracket);

  let lookup = () => 'unknown';
  if (opts.regimedir) {
    const rf = path.join(opts.regimedir, `${asset}_regimes.csv`);
    if (fs.existsSync(rf)) lookup = regimeLookup(loadRegimeCSV(rf));
  }
  // Built once per asset from the full primary series (Task: wave-6 range
  // context) - window-size independent, same pattern as regimeLookup above.
  const rangeLookup = buildRangeLookup(m5);

  const eng = getEngine(engineName);
  const st = eng.createState(asset, meta);
  const trades = [];
  let unfilled = 0, invalidFills = 0, ambiguity = 0;
  let cooldownUntil = 0;
  const h1w = [];
  let hPtr = 0;
  const winCap = opts.window || 0;

  // Legacy (backtest_real.js:327) loops `for (i = 80; i < m5.length - 2; i++)`
  // — a strict `<`, leaving >=2 trailing bars of runway after the last scan.
  // The brief's draft used `i <= m5.length - 2`, which is off by one vs the
  // legacy bound; following the legacy file per Step 1's instruction.
  for (let i = 80; i < m5.length - 2; i++) {
    if (i < cooldownUntil) continue; // legacy semantics: scan skipped in cooldown
    while (h1 && hPtr < h1.length && h1[hPtr].time <= m5[i].time) h1w.push(h1[hPtr++]);
    const start = winCap > 0 ? Math.max(0, i + 1 - winCap) : 0;
    const w = m5.slice(start, i + 1);
    // ctx: extra trailing arg for strategy modules (Task 5) - legacy engines
    // ignore it (fewer declared params than arguments passed).
    const ctx = { regime: lookup(m5[i - 1].time), atr: atr14At(m5, i - 1), ranges: rangeLookup(m5[i - 1].time) };
    const sigs = eng.scan(st, w, meta, asset, h1w, ctx);
    if (!sigs || !sigs.length || sigs[0].bar !== w.length - 2) continue;
    const sig = sigs[0];
    cooldownUntil = i + 6;

    // signal bar is m5[i-1]; actionable from bar i
    const fill = resolveEntryFill(
      { dir: sig.dir, entry: sig.entry, isLimit: !!sig.isLimit },
      m5, i - 1, { validityBars: opts.validity });
    if (!fill.filled) { unfilled++; continue; }

    const sgn = sig.dir === 'BUY' ? 1 : -1;
    const risk = sgn * (fill.fillPrice - sig.sl);
    if (!(risk > 0)) { invalidFills++; continue; }
    // PropTP ladder rebased to actual fill price (what a live EA would do);
    // multiples come from --bracket (default 1,1.5,2 - byte-identical to the
    // previous hardcoded ladder). --bracket=trail switches to the trailing-
    // stop exit instead (no ladder; see truth/exits.js simulateTrail).
    const isTrail = bracket === 'trail';
    const trade = isTrail
      ? { dir: sig.dir, entry: fill.fillPrice, sl: sig.sl }
      : {
          dir: sig.dir, entry: fill.fillPrice, sl: sig.sl,
          tp1: fill.fillPrice + sgn * bracket[0] * risk,
          tp2: fill.fillPrice + sgn * bracket[1] * risk,
          tp3: fill.fillPrice + sgn * bracket[2] * risk,
        };
    const ex = simulateExits(trade, m5, fill.fillBarIdx,
      isTrail ? { maxBars: opts.maxbars, trail: { r: 2 } } : { maxBars: opts.maxbars });
    ambiguity += ex.ambiguity;
    const costR = roundTripCostR(cost, fill.fillPrice, risk);
    trades.push({
      asset, dir: sig.dir, grade: sig.grade, patterns: sig.patterns,
      isLimit: !!sig.isLimit,
      signalTime: m5[i - 1].time, fillTime: m5[fill.fillBarIdx].time,
      exitTime: ex.exitTime, entry: fill.fillPrice, sl: sig.sl, risk,
      grossR: ex.grossR, costR, netR: ex.grossR - costR,
      outcome: ex.outcome, regime: ctx.regime,
    });
  }

  const grossTrades = trades.map(t => ({ ...t, netR: t.grossR }));
  return {
    asset, bars: m5.length,
    dateRange: [m5[0].time, m5[m5.length - 1].time],
    split: splitMetrics(trades),
    grossPF: basicMetrics(grossTrades)?.pf ?? null,
    dd: equityDD(trades),
    ci: trades.length >= 20 ? bootstrapPF(trades) : null,
    unfilled, invalidFills, ambiguity,
    maxConcurrent: maxConcurrent(trades),
    trades,
  };
}

function main() {
  const arg = (n, d) => parseArg(process.argv, n, d);
  const opts = {
    datadir: arg('datadir'), out: arg('out', 'truth_report/run'),
    window: Number(arg('window', '0')), validity: Number(arg('validity', '12')),
    maxbars: Number(arg('maxbars', '80')), regimedir: arg('regimedir', null),
    costs: arg('costs', null), // alternate cost-scenario JSON (same schema as truth/costs.json)
    engine: arg('engine', 'v6f'),
    tf: arg('tf', 'M5'), // timeframe of the primary series ('M5' or 'H1')
    end: arg('end', null), // 'YYYY-MM-DD' — freeze the screening window's right edge (UTC)
    bracket: parseBracket(arg('bracket', '1,1.5,2')), // tp1/tp2/tp3 multiples
  };
  if (!opts.datadir) { console.error('need --datadir'); process.exit(1); }
  const requested = arg('assets', null);
  const assets = requested
    ? requested.split(',')
    : Object.keys(ASSETS).filter(a => fs.existsSync(path.join(opts.datadir, `${a}_M5.csv`)));
  const results = [];
  for (const a of assets) {
    const t0 = Date.now();
    const r = runAsset(a, opts);
    if (!r) { console.log(`${a}: no data, skipped`); continue; }
    results.push(r);
    const m = r.split.all;
    console.log(`${a}: trades=${r.trades.length} netPF=${m ? m.pf.toFixed(3) : 'n/a'} ` +
      `grossPF=${r.grossPF ? r.grossPF.toFixed(3) : 'n/a'} unfilled=${r.unfilled} ` +
      `dd=${(r.dd.maxDDPct * 100).toFixed(2)}% (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  const { writeReport } = require('./truth/report.js');
  writeReport(opts.out, { config: opts, results });
  console.log(`report -> ${opts.out}/index.html`);
}

if (require.main === module) main();
module.exports = { runAsset, main };
