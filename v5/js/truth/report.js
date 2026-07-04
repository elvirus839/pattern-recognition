const fs = require('fs');
const path = require('path');

const f3 = x => (x == null ? '–' : x.toFixed(3));
const pct = x => (x == null ? '–' : (x * 100).toFixed(2) + '%');
const dt = t => new Date(t * 1000).toISOString().slice(0, 10);
const cell = m => (m ? `${f3(m.pf)} <small>(${m.trades})</small>` : '–');

function writeReport(outDir, { config, results }) {
  fs.mkdirSync(outDir, { recursive: true });
  const summary = results.map(({ trades, ...rest }) => rest);
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ config, results: summary }, null, 2));
  for (const r of results) {
    const head = 'dir,grade,isLimit,signalTime,fillTime,exitTime,entry,sl,grossR,costR,netR,outcome,regime';
    const rows = r.trades.map(t =>
      [t.dir, t.grade, t.isLimit, t.signalTime, t.fillTime, t.exitTime,
       t.entry, t.sl, t.grossR.toFixed(4), t.costR.toFixed(4), t.netR.toFixed(4),
       t.outcome, t.regime].join(','));
    fs.writeFileSync(path.join(outDir, `trades_${r.asset}.csv`), head + '\n' + rows.join('\n') + '\n');
  }
  const rowsHtml = results.map(r => {
    const m = r.split.all;
    return `<tr><td>${r.asset}</td><td>${m ? m.trades : 0}</td>
<td><b>${m ? f3(m.pf) : '–'}</b></td>
<td>${r.ci ? `${f3(r.ci.lo)}–${f3(r.ci.hi)}` : '–'}</td>
<td>${f3(r.grossPF)}</td><td>${m ? pct(m.wr) : '–'}</td>
<td>${pct(r.dd.maxDDPct)}</td>
<td>${cell(r.split.long)}</td><td>${cell(r.split.short)}</td>
<td>${cell(r.split.byRegime.trend_up)}</td><td>${cell(r.split.byRegime.trend_down)}</td>
<td>${cell(r.split.byRegime.range)}</td>
<td>${r.unfilled}</td><td>${r.ambiguity}</td><td>${r.maxConcurrent}</td>
<td>${dt(r.dateRange[0])}→${dt(r.dateRange[1])}</td></tr>`;
  }).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><title>Truth Pass</title>
<style>body{font:14px system-ui;margin:2em}table{border-collapse:collapse}
td,th{border:1px solid #ccc;padding:4px 8px;text-align:right}
td:first-child,th:first-child{text-align:left}small{color:#777}</style>
<h1>PatternScout Truth Pass — v6 (engine_v6f)</h1>
<p>Config: <code>${JSON.stringify(config)}</code></p>
<p>Net PF includes per-asset spread+slippage+commission (truth/costs.json).
PF cells show <code>PF (trade count)</code>. Regime = D1 ADX+MA-slope of the prior day.</p>
<table><tr><th>Asset</th><th>Trades</th><th>Net PF</th><th>Net PF 95% CI</th><th>Gross PF</th>
<th>WR</th><th>MaxDD</th><th>Long</th><th>Short</th><th>Trend↑</th><th>Trend↓</th>
<th>Range</th><th>Unfilled</th><th>Ambig</th><th>MaxConc</th><th>Range</th></tr>
${rowsHtml}</table>`;
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
}

module.exports = { writeReport };
