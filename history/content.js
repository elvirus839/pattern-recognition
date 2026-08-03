/**
 * PatternScout — Content Script
 * Injects the floating panel into any chart page
 */

(function () {
  if (document.getElementById('ps-root')) return; // already injected

  // ─── State ───────────────────────────────────────────────────────────────
  let candles    = [];
  let patterns   = [];
  let activeTab  = 'scan';
  let collapsed  = false;

  // ─── Build Panel DOM ─────────────────────────────────────────────────────
  const root = document.createElement('div');
  root.id = 'ps-root';
  root.innerHTML = `
    <div id="ps-panel">
      <div id="ps-header">
        <div id="ps-title">Pattern<span>Scout</span></div>
        <div id="ps-controls">
          <button id="ps-collapse-btn">▲</button>
          <button id="ps-close-btn">✕</button>
        </div>
      </div>
      <div id="ps-status">
        <div id="ps-status-dot"></div>
        <span id="ps-status-text">ready · load data to begin</span>
      </div>
      <div id="ps-collapsible">
        <div id="ps-tabs">
          <button class="ps-tab active" data-tab="scan">Scan</button>
          <button class="ps-tab" data-tab="results">Results</button>
          <button class="ps-tab" data-tab="chart">Chart</button>
          <button class="ps-tab" data-tab="about">About</button>
        </div>
        <div id="ps-body">
          <div id="tab-scan"></div>
          <div id="tab-results" style="display:none"></div>
          <div id="tab-chart" style="display:none"></div>
          <div id="tab-about" style="display:none"></div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(root);

  const $ = id => document.getElementById(id);

  // ─── Tab rendering ────────────────────────────────────────────────────────
  function renderScanTab() {
    $('tab-scan').innerHTML = `
      <div class="ps-label">Data Input</div>
      <textarea class="ps-textarea" id="ps-input" rows="5" placeholder="Paste OHLCV data — one bar per line:
open,high,low,close[,volume]

Or use demo data ↓"></textarea>
      <button class="ps-btn" id="ps-scan-btn">▶ Run Pattern Scan</button>
      <button class="ps-btn secondary" id="ps-demo-btn">↻ Load Demo Data (50 bars)</button>
      <div id="ps-errors"></div>
      <div class="ps-label" style="margin-top:10px">Format examples</div>
      <div style="font-size:9px;color:#3a5070;line-height:1.8">
        150.00,152.40,149.20,151.80,850000<br>
        151.80,154.10,151.50,153.90<br>
        <span style="color:#2a4060">↳ open,high,low,close,[volume]</span>
      </div>`;

    $('ps-scan-btn').onclick = runScan;
    $('ps-demo-btn').onclick = loadDemo;
  }

  function renderResultsTab() {
    const el = $('tab-results');
    if (patterns.length === 0) {
      el.innerHTML = `<div class="ps-empty">
        <div class="ps-empty-icon">◈</div>
        No patterns detected yet.<br>Go to Scan tab to load data.
      </div>`;
      return;
    }

    const bull = patterns.filter(p => p.type === 'bullish');
    const bear = patterns.filter(p => p.type === 'bearish');
    const neut = patterns.filter(p => p.type === 'neutral');
    const bullPct = patterns.length ? Math.round(bull.length / patterns.length * 100) : 0;
    const bearPct = patterns.length ? Math.round(bear.length / patterns.length * 100) : 0;

    let html = `
      <div class="ps-metrics">
        <div class="ps-metric"><div class="ps-metric-val">${patterns.length}</div><div class="ps-metric-lbl">Patterns found</div></div>
        <div class="ps-metric"><div class="ps-metric-val" style="color:#4aff88">${bull.length}</div><div class="ps-metric-lbl">Bullish signals</div></div>
        <div class="ps-metric"><div class="ps-metric-val" style="color:#ff4a6a">${bear.length}</div><div class="ps-metric-lbl">Bearish signals</div></div>
        <div class="ps-metric"><div class="ps-metric-val" style="color:#4a9eff">${neut.length}</div><div class="ps-metric-lbl">Neutral</div></div>
      </div>

      <div class="ps-label">Signal Bias</div>
      <div class="ps-gauge" style="margin-bottom:14px">
        <div class="ps-gauge-lbl" style="color:#4aff88">${bullPct}%</div>
        <div class="ps-gauge-bar"><div class="ps-gauge-fill bull" style="width:${bullPct}%"></div></div>
        <div class="ps-gauge-bar"><div class="ps-gauge-fill bear" style="width:${bearPct}%"></div></div>
        <div class="ps-gauge-lbl" style="color:#ff4a6a">${bearPct}%</div>
      </div>

      <div class="ps-label">Detected Patterns — sorted by confidence</div>`;

    for (const p of patterns) {
      const confWidth = p.confidence;
      html += `
        <div class="ps-pattern ${p.type}">
          <div class="ps-pattern-header">
            <div class="ps-pattern-name">${p.name}</div>
            <div class="ps-pattern-badge">${p.type}</div>
          </div>
          <div class="ps-conf-bar"><div class="ps-conf-fill" style="width:${confWidth}%"></div></div>
          <div class="ps-conf-label"><span>confidence</span><span>${p.confidence}%</span></div>
          <div class="ps-pattern-desc">${p.desc}</div>
        </div>`;
    }

    el.innerHTML = html;
  }

  function renderChartTab() {
    const el = $('tab-chart');
    el.innerHTML = `
      <div class="ps-label">Mini Candlestick Chart</div>
      <canvas id="ps-canvas"></canvas>
      <div id="ps-chart-info" style="font-size:9px;color:#3a5070;line-height:1.8;margin-top:6px"></div>`;

    if (candles.length === 0) {
      el.innerHTML += `<div class="ps-empty"><div class="ps-empty-icon">◈</div>Load data first</div>`;
      return;
    }
    requestAnimationFrame(() => drawMiniChart());
  }

  function renderAboutTab() {
    $('tab-about').innerHTML = `
      <div class="ps-about-section">
        <h4>PatternScout v1.0</h4>
        <p>Real-time candlestick and chart pattern recognition. Load any OHLCV data and detect 20+ patterns with confidence scoring.</p>
      </div>
      <div class="ps-about-section">
        <h4>Detected Patterns</h4>
        <div class="ps-pattern-list-sm">
          <span class="b">■</span> Hammer<br>
          <span class="b">■</span> Bullish Engulfing<br>
          <span class="b">■</span> Morning Star<br>
          <span class="b">■</span> Three White Soldiers<br>
          <span class="b">■</span> Piercing Line<br>
          <span class="b">■</span> Bullish Harami<br>
          <span class="b">■</span> Tweezer Bottom<br>
          <span class="b">■</span> Double Bottom<br>
          <span class="b">■</span> Inv. Head & Shoulders<br>
          <span class="b">■</span> Ascending Triangle<br>
          <span class="b">■</span> Bull Flag / Pennant<br>
          <span class="r">■</span> Shooting Star<br>
          <span class="r">■</span> Bearish Engulfing<br>
          <span class="r">■</span> Evening Star<br>
          <span class="r">■</span> Three Black Crows<br>
          <span class="r">■</span> Dark Cloud Cover<br>
          <span class="r">■</span> Bearish Harami<br>
          <span class="r">■</span> Tweezer Top<br>
          <span class="r">■</span> Double Top<br>
          <span class="r">■</span> Head & Shoulders<br>
          <span class="r">■</span> Descending Triangle<br>
          <span class="n">■</span> Doji (4 types)<br>
          <span class="n">■</span> Spinning Top<br>
          <span class="n">■</span> Marubozu<br>
          <span class="n">■</span> Inside Bar<br>
          <span class="n">■</span> Symmetrical Triangle<br>
        </div>
      </div>
      <div class="ps-about-section">
        <h4>Validation</h4>
        <p>Data is validated on load: OHLC integrity, positive volume, and sensible price relationships are enforced before scanning.</p>
      </div>`;
  }

  function switchTab(name) {
    activeTab = name;
    document.querySelectorAll('.ps-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    ['scan','results','chart','about'].forEach(t => {
      $(`tab-${t}`).style.display = t === name ? '' : 'none';
    });
    if (name === 'results') renderResultsTab();
    if (name === 'chart')   renderChartTab();
  }

  // ─── Mini candlestick chart ───────────────────────────────────────────────
  function drawMiniChart() {
    const canvas = $('ps-canvas');
    if (!canvas || candles.length === 0) return;
    const ctx = canvas.getContext('2d');
    canvas.width  = canvas.offsetWidth || 316;
    canvas.height = 120;
    const W = canvas.width, H = canvas.height;
    const pad = { t: 8, b: 8, l: 4, r: 4 };
    const n   = Math.min(candles.length, 60);
    const data = candles.slice(-n);

    const allH = data.map(c => c.high);
    const allL = data.map(c => c.low);
    const maxH = Math.max(...allH);
    const minL = Math.min(...allL);
    const priceRange = maxH - minL || 1;

    const chartW = W - pad.l - pad.r;
    const chartH = H - pad.t - pad.b;
    const barW   = Math.max(1, Math.floor(chartW / n) - 1);
    const barSpacing = chartW / n;

    const toY = price => pad.t + chartH - ((price - minL) / priceRange) * chartH;
    const toX = i     => pad.l + i * barSpacing + barSpacing / 2;

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, W, H);

    // Grid lines
    ctx.strokeStyle = '#1a2030';
    ctx.lineWidth = 0.5;
    for (let g = 0; g <= 4; g++) {
      const y = pad.t + (g / 4) * chartH;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
    }

    // Candles
    data.forEach((c, i) => {
      const x  = toX(i);
      const oy = toY(c.open);
      const cy = toY(c.close);
      const hy = toY(c.high);
      const ly = toY(c.low);
      const bull = c.close >= c.open;

      ctx.strokeStyle = bull ? '#4aff88' : '#ff4a6a';
      ctx.fillStyle   = bull ? '#1a4a28' : '#4a1a22';
      ctx.lineWidth   = 1;

      // Wick
      ctx.beginPath();
      ctx.moveTo(x, hy);
      ctx.lineTo(x, ly);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(oy, cy);
      const bodyH   = Math.max(Math.abs(oy - cy), 1);
      ctx.fillRect(x - barW / 2, bodyTop, barW, bodyH);
      ctx.strokeRect(x - barW / 2, bodyTop, barW, bodyH);
    });

    // Pattern markers on last bar
    if (patterns.length > 0) {
      const lastX = toX(data.length - 1);
      const topPat = patterns[0];
      const markerY = topPat.type === 'bullish' ? H - 6 : 4;
      const col = topPat.type === 'bullish' ? '#4aff88' : topPat.type === 'bearish' ? '#ff4a6a' : '#4a9eff';
      ctx.fillStyle = col;
      ctx.font = '10px JetBrains Mono';
      ctx.textAlign = 'center';
      ctx.fillText(topPat.type === 'bullish' ? '▲' : topPat.type === 'bearish' ? '▼' : '◆', lastX, markerY);
    }

    // Info line
    const last = data[data.length - 1];
    const first = data[0];
    const change = ((last.close - first.open) / first.open * 100).toFixed(2);
    const changeCol = change >= 0 ? '#4aff88' : '#ff4a6a';
    $('ps-chart-info').innerHTML =
      `<span style="color:#6a8090">Last ${n} bars</span> &nbsp;·&nbsp; ` +
      `<span style="color:#c0d0e0">Close: ${last.close.toFixed(2)}</span> &nbsp;·&nbsp; ` +
      `<span style="color:${changeCol}">${change >= 0 ? '+' : ''}${change}%</span>`;
  }

  // ─── Core functions ───────────────────────────────────────────────────────
  function setStatus(state, text) {
    const dot  = $('ps-status-dot');
    const span = $('ps-status-text');
    dot.className = '';
    dot.classList.add(state);
    span.textContent = text;
  }

  function parseInput(raw) {
    const lines = raw.trim().split('\n').filter(l => l.trim() && !l.trim().startsWith('#'));
    return lines.map((line, i) => {
      const parts = line.trim().split(/[\s,;\t]+/);
      if (parts.length < 4) throw new Error(`Line ${i + 1}: need at least 4 columns (open, high, low, close)`);
      const [open, high, low, close, volume] = parts.map(Number);
      return { open, high, low, close, volume: volume || undefined };
    });
  }

  function runScan() {
    const raw = $('ps-input').value.trim();
    $('ps-errors').innerHTML = '';

    if (!raw) {
      $('ps-errors').innerHTML = `<div class="ps-error">⚠ No data entered. Paste OHLCV rows or use demo data.</div>`;
      return;
    }

    setStatus('loading', 'parsing + validating data…');

    try {
      const parsed = parseInput(raw);
      const errors = PatternEngine.validate(parsed);

      if (errors.length > 0) {
        $('ps-errors').innerHTML = `<div class="ps-error">⚠ Validation errors:<br>${errors.slice(0, 5).join('<br>')}</div>`;
        setStatus('error', `${errors.length} validation error(s)`);
        return;
      }

      candles  = parsed;
      setStatus('loading', `scanning ${candles.length} bars for patterns…`);

      setTimeout(() => {
        patterns = PatternEngine.scan(candles);
        const bull = patterns.filter(p => p.type === 'bullish').length;
        const bear = patterns.filter(p => p.type === 'bearish').length;
        setStatus('ready', `${patterns.length} patterns · ${bull}↑ ${bear}↓ · ${candles.length} bars`);
        switchTab('results');
      }, 50);

    } catch (e) {
      $('ps-errors').innerHTML = `<div class="ps-error">⚠ Parse error: ${e.message}</div>`;
      setStatus('error', 'parse failed');
    }
  }

  function loadDemo() {
    const data = PatternEngine.generateDemo(50);
    const lines = data.map(c => `${c.open},${c.high},${c.low},${c.close},${c.volume}`).join('\n');
    $('ps-input').value = lines;
    setStatus('ready', 'demo data loaded — click Scan');
  }

  // ─── Event wiring ─────────────────────────────────────────────────────────
  renderScanTab();
  renderAboutTab();
  switchTab('scan');

  document.querySelectorAll('.ps-tab').forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  $('ps-close-btn').onclick = () => root.remove();
  $('ps-collapse-btn').onclick = () => {
    collapsed = !collapsed;
    const el = $('ps-collapsible');
    const st = $('ps-status');
    el.style.display = collapsed ? 'none' : '';
    st.style.display = collapsed ? 'none' : '';
    $('ps-collapse-btn').textContent = collapsed ? '▼' : '▲';
  };

  // ─── Draggable panel ─────────────────────────────────────────────────────
  let dragging = false, ox = 0, oy = 0;
  $('ps-header').addEventListener('mousedown', e => {
    if (e.target.tagName === 'BUTTON') return;
    dragging = true;
    const rect = root.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
    document.body.style.userSelect = 'none';
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    root.style.right  = 'auto';
    root.style.left   = (e.clientX - ox) + 'px';
    root.style.top    = (e.clientY - oy) + 'px';
  });
  document.addEventListener('mouseup', () => {
    dragging = false;
    document.body.style.userSelect = '';
  });
})();
