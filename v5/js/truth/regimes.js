// D1 regime classification: Wilder ADX(14) + 50-day MA slope.
// Used to answer "does the edge exist in trend_up / trend_down / range?"
const fs = require('fs');
const DAY = 86400;

function aggregateD1(bars) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const day = Math.floor(b.time / DAY) * DAY;
    if (!cur || cur.time !== day) {
      cur = { time: day, open: b.open, high: b.high, low: b.low, close: b.close };
      out.push(cur);
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  return out;
}

function adxSeries(d1, period = 14) {
  const n = d1.length;
  const adx = new Array(n).fill(null);
  if (n < 2 * period + 1) return adx;
  const tr = [], pdm = [], ndm = [];
  for (let i = 1; i < n; i++) {
    const h = d1[i].high, l = d1[i].low, pc = d1[i - 1].close;
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    const up = h - d1[i - 1].high, dn = d1[i - 1].low - l;
    pdm.push(up > dn && up > 0 ? up : 0);
    ndm.push(dn > up && dn > 0 ? dn : 0);
  }
  const sum = (a, s, e) => { let x = 0; for (let i = s; i < e; i++) x += a[i]; return x; };
  let sTR = sum(tr, 0, period), sP = sum(pdm, 0, period), sN = sum(ndm, 0, period);
  const dx = [];
  for (let i = period; i < tr.length; i++) {
    sTR = sTR - sTR / period + tr[i];
    sP = sP - sP / period + pdm[i];
    sN = sN - sN / period + ndm[i];
    const pdi = sTR === 0 ? 0 : (100 * sP) / sTR;
    const ndi = sTR === 0 ? 0 : (100 * sN) / sTR;
    const den = pdi + ndi;
    dx.push(den === 0 ? 0 : (100 * Math.abs(pdi - ndi)) / den);
  }
  // dx[k] corresponds to d1 index k + period + 1
  let a = sum(dx, 0, period) / period;
  adx[2 * period] = a;
  for (let k = period; k < dx.length; k++) {
    a = (a * (period - 1) + dx[k]) / period;
    adx[k + period + 1] = a;
  }
  return adx;
}

function tagRegimes(d1, opts = {}) {
  const { adxMin = 20, maPeriod = 50, slopeLookback = 10, slopeMin = 0.005 } = opts;
  const adx = adxSeries(d1);
  const ma = new Array(d1.length).fill(null);
  let acc = 0;
  for (let i = 0; i < d1.length; i++) {
    acc += d1[i].close;
    if (i >= maPeriod) acc -= d1[i - maPeriod].close;
    if (i >= maPeriod - 1) ma[i] = acc / maPeriod;
  }
  return d1.map((bar, i) => {
    let regime = 'range';
    const prev = i - slopeLookback;
    if (adx[i] != null && ma[i] != null && prev >= 0 && ma[prev] != null) {
      const slope = (ma[i] - ma[prev]) / ma[prev];
      if (adx[i] >= adxMin && Math.abs(slope) >= slopeMin) {
        regime = slope > 0 ? 'trend_up' : 'trend_down';
      }
    }
    return { time: bar.time, regime };
  });
}

function regimeLookup(tags) {
  const byDay = new Map(tags.map(t => [t.time, t.regime]));
  return unixTime => {
    const day = Math.floor(unixTime / DAY);
    for (let back = 1; back <= 7; back++) {
      const hit = byDay.get((day - back) * DAY);
      if (hit) return hit;
    }
    return 'unknown';
  };
}

function loadRegimeCSV(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/).slice(1);
  return lines.map(l => {
    const [time, regime] = l.split(',');
    return { time: Number(time), regime };
  });
}

module.exports = { aggregateD1, adxSeries, tagRegimes, regimeLookup, loadRegimeCSV };
