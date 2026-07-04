const fs = require('fs');
const path = require('path');
const { ASSETS } = require('./assets.js');

// Header-based CSV parsing (tolerates extra columns like the TwelveData
// 'datetime' column). Volume is kept verbatim — zero means zero; the
// legacy `|| 1000` coercion is banned here.
function loadCSV(filePath, { dropWeekends }) {
  const raw = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  const header = raw[0].toLowerCase().split(',').map(s => s.trim());
  const col = name => header.indexOf(name);
  const [iT, iO, iH, iL, iC, iV] =
    ['time', 'open', 'high', 'low', 'close', 'volume'].map(col);
  if ([iT, iO, iH, iL, iC].some(i => i < 0)) {
    throw new Error(`${filePath}: missing required column`);
  }
  const bars = [];
  for (let r = 1; r < raw.length; r++) {
    const p = raw[r].split(',');
    const time = Number(p[iT]);
    const open = Number(p[iO]), high = Number(p[iH]);
    const low = Number(p[iL]), close = Number(p[iC]);
    const volume = iV >= 0 ? Number(p[iV]) : 0;
    if (![time, open, high, low, close].every(Number.isFinite)) continue;
    const d = new Date(time * 1000);
    const dow = d.getUTCDay();
    if (dropWeekends && (dow === 0 || dow === 6)) continue;
    bars.push({
      time, open, high, low, close,
      volume: Number.isFinite(volume) ? volume : 0,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow,
    });
  }
  return bars;
}

// loadAsset(dataDir, asset, opts?) — opts.tf selects the timeframe of the
// primary series (default 'M5'). Returns `bars` as the canonical key for
// that primary series, always.
//
// `m5` alias: existing call sites (backtest_truth.js, null_baseline.js, and
// 12+ tests) destructure `{ m5, h1 }` and are load-bearing on that shape.
// In default M5 mode `m5` is kept as an alias for `bars` (same array,
// identity-equal) so those call sites keep working unmodified. In non-M5
// mode (tf:'H1') there is no separate M5 series loaded, so `m5` is null;
// `h1` is also null in that mode — the H1 series IS `bars`, so loading it
// again under the `h1` key would be redundant/misleading.
function loadAsset(dataDir, asset, opts = {}) {
  const meta = ASSETS[asset];
  if (!meta) throw new Error(`unknown asset ${asset} — add it to truth/assets.js`);
  const dropWeekends = meta.type !== 'crypto';
  const read = tf => {
    const fp = path.join(dataDir, `${asset}_${tf}.csv`);
    return fs.existsSync(fp) ? loadCSV(fp, { dropWeekends }) : null;
  };
  const tf = opts.tf || 'M5';
  if (tf === 'M5') { const bars = read('M5'); return { bars, m5: bars, h1: read('H1') }; }
  if (tf === 'H4') { const h1 = read('H1'); return { bars: h1 ? resampleH4(h1) : null, m5: null, h1: null }; }
  if (tf === 'M15') { const m5 = read('M5'); return { bars: m5 ? resampleBars(m5, 900) : null, m5: null, h1: null }; }
  return { bars: read(tf), m5: null, h1: null };
}

// filterEnd(bars, endDate) — drops bars at/after the UTC calendar date
// `endDate` ('YYYY-MM-DD'). Used by --end to freeze a screening window's
// right edge. Passes `bars` through unchanged when `endDate` is falsy.
function filterEnd(bars, endDate) {
  if (!bars || !endDate) return bars;
  const endUtc = Date.parse(`${endDate}T00:00:00Z`) / 1000;
  return bars.filter(b => b.time < endUtc);
}

// resampleBars(bars, bucketSec) — UTC-aligned buckets (bucket =
// floor(time/bucketSec)). Input must be time-sorted (loadCSV output is).
// Partial buckets (session edges, gaps) aggregate whatever source bars
// exist; bucket `time` is the bucket start even when its first sub-bar is
// missing.
function resampleBars(bars, bucketSec) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const bucket = Math.floor(b.time / bucketSec) * bucketSec;
    if (!cur || cur.time !== bucket) {
      if (cur) out.push(cur);
      const d = new Date(bucket * 1000);
      cur = { time: bucket, open: b.open, high: b.high, low: b.low,
        close: b.close, volume: b.volume,
        hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow: d.getUTCDay() };
    } else {
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close;
      cur.volume += b.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// resampleH4(h1bars) — kept as the named export existing tests/callers pin.
function resampleH4(h1bars) { return resampleBars(h1bars, 14400); }

// filterStart(bars, startDate) — keeps bars at/after the UTC calendar date.
// Mirror of filterEnd; passthrough on falsy.
function filterStart(bars, startDate) {
  if (!bars || !startDate) return bars;
  const s = Date.parse(`${startDate}T00:00:00Z`) / 1000;
  return bars.filter(b => b.time >= s);
}

module.exports = { loadCSV, loadAsset, filterEnd, filterStart, resampleH4, resampleBars };
