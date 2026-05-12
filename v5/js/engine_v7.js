/**
 * engine_v7.js — PatternScout v7 Signal Engine
 * 1-Minute Timeframe Support — copy of v6 with 1m-specific calibrations.
 *
 * Changes vs v6:
 *   #1  getDisplacementThreshold() now accepts `timeframe` parameter and
 *       scales thresholds: crypto gets stricter on 1m (+50%/+40%),
 *       prop assets get looser on 1m (×0.75/×0.78) to compensate for
 *       smaller per-bar ATR on 1m vs M5.
 *   #2  getHTFBias() uses H1 aggregation (60 bars) on 1m instead of H4 (48 bars).
 *       If real H1 candles are provided, uses them directly without aggregating.
 *   #3  KILL_ZONES_V7 adds 1m-specific tighter windows reflecting the exact
 *       ICT kill zone delivery minutes within each session.
 *   #4  isInKillZone_v7() dispatches to 1m or M5 zone tables based on timeframe.
 *   #5  scanV7() accepts `timeframe` parameter, propagated to all sub-functions.
 *
 * DO NOT MODIFY engine_v4.js, engine_v5.js, or engine_v6.js.
 */

'use strict';

const { calcATR, calcEMA, scoreToGrade } = require('./engine_v4');

// ─── Kill zones (v7 — per-asset + per-timeframe) ───────────────────────────
const KILL_ZONES_V7 = {
  // 1m-specific: tighter windows capturing the exact delivery minutes
  indices_1m: [
    { name: 'NY Open Impulse',   start: 13.5,  end: 14.17 }, // 9:30–10:10am ET (first 40 min)
    { name: 'NY Mid-Morning',    start: 14.5,  end: 15.5  }, // 10:30–11:30am ET
    { name: 'NY Afternoon Open', start: 17.5,  end: 18.5  }, // 1:30–2:30pm ET
  ],
  metals_1m: [
    { name: 'London Open Impulse', start: 6.5,  end: 7.5  }, // 6:30–7:30am UTC
    { name: 'London Mid',          start: 8.5,  end: 10.0 }, // 8:30–10am UTC
    { name: 'NY Open Impulse',     start: 13.5, end: 14.5 }, // NY open
  ],
  forex_1m: [
    { name: 'Asia Sweep',   start: 0,    end: 1.5  }, // liquidity sweep
    { name: 'London Open',  start: 6.5,  end: 8.0  }, // first 90 min
    { name: 'London Mid',   start: 8.5,  end: 10.0 },
    { name: 'NY Open',      start: 13.5, end: 14.5 },
    { name: 'NY Mid',       start: 15.5, end: 17.0 }, // after lunch
  ],
  // M5 windows (unchanged from v6)
  indices_M5: [
    { name: 'NY Open',      start: 13.5, end: 16   },
    { name: 'NY Afternoon', start: 17.5, end: 20   },
  ],
  metals_M5: [
    { name: 'London Open',  start:  6.5, end: 10.5 },
    { name: 'NY Open',      start: 13.5, end: 16.5 },
    { name: 'NY Afternoon', start: 17,   end: 19   },
  ],
  forex_M5: [
    { name: 'Asia KZ',      start:  0,   end:  3   },
    { name: 'London Open',  start:  6.5, end: 10.5 },
    { name: 'NY AM',        start: 12,   end: 15.5 },
    { name: 'NY Afternoon', start: 16.5, end: 19   },
  ],
  // Hard block (all timeframes)
  block: [{ name: 'NY Lunch', start: 15.5, end: 16.5 }],
};

function getAssetCategory(asset) {
  if (['ES', 'NQ', 'DAX', 'UK100'].includes(asset)) return 'indices';
  if (['XAUUSD', 'XAGUSD'].includes(asset)) return 'metals';
  if (['SOLUSDT', 'ETHUSDT', 'BTCUSD', 'WIFUSDT', 'JUPUSDT'].includes(asset)) return 'crypto';
  return 'forex';
}

function isInKillZone_v7(c, assetType, asset, timeframe = 'M5') {
  if (assetType === 'crypto') return true;
  const hour   = c.hour   !== undefined ? c.hour   : 12;
  const minute = c.minute !== undefined ? c.minute : 0;
  const time   = hour + minute / 60;

  // Hard block (always)
  for (const b of KILL_ZONES_V7.block) {
    if (time >= b.start && time < b.end) return false;
  }

  const cat    = getAssetCategory(asset);
  const suffix = timeframe === 'M1' ? '_1m' : '_M5';
  const key    = cat === 'crypto' ? null : (cat + suffix);
  const kzSet  = key ? (KILL_ZONES_V7[key] || KILL_ZONES_V7['forex_M5']) : null;

  return kzSet ? kzSet.some(kz => time >= kz.start && time < kz.end) : true;
}

function getKillZoneName_v7(c, assetType, asset, timeframe = 'M5') {
  if (assetType === 'crypto') return '24/7';
  const hour   = c.hour   !== undefined ? c.hour   : 12;
  const minute = c.minute !== undefined ? c.minute : 0;
  const time   = hour + minute / 60;

  for (const b of KILL_ZONES_V7.block) {
    if (time >= b.start && time < b.end) return b.name;
  }

  const cat    = getAssetCategory(asset);
  const suffix = timeframe === 'M1' ? '_1m' : '_M5';
  const key    = cat + suffix;
  const kzSet  = KILL_ZONES_V7[key] || KILL_ZONES_V7['forex_M5'];
  return kzSet.find(kz => time >= kz.start && time < kz.end)?.name || 'Off-hours';
}

// ─── SwingTracker (identical to v6) ─────────────────────────────────────────
class SwingTracker {
  constructor() {
    this.swingHigh   = 0;
    this.swingLow    = Infinity;
    this.equilibrium = 0;
    this.premium     = 0;
    this.discount    = Infinity;
    this.structure   = 'range';
  }
  update(candles, endIdx, lookback = 60) {
    const start = Math.max(0, endIdx - lookback);
    let sh = 0, sl = Infinity;
    for (let i = start; i <= endIdx; i++) {
      sh = Math.max(sh, candles[i].high);
      sl = Math.min(sl, candles[i].low);
    }
    this.swingHigh   = sh;
    this.swingLow    = sl;
    const rng        = sh - sl;
    this.equilibrium = sl + rng * 0.5;
    this.premium     = sl + rng * 0.75;
    this.discount    = sl + rng * 0.25;
    const last20     = candles.slice(Math.max(0, endIdx - 19), endIdx + 1);
    const firstClose = last20[0].close, lastClose = last20[last20.length - 1].close;
    this.structure   = lastClose > firstClose * 1.002 ? 'bull'
                     : lastClose < firstClose * 0.998 ? 'bear' : 'range';
  }
  isPremium(price)      { return price >= this.equilibrium; }
  isDiscount(price)     { return price <= this.equilibrium; }
  isDeepDiscount(price) { return price <= this.discount; }
  isDeepPremium(price)  { return price >= this.premium; }
}

// ─── ZoneTracker (identical to v6) ──────────────────────────────────────────
class ZoneTracker {
  constructor() { this.zones = []; }

  add(type, dir, high, low, createdBar) {
    this.zones.push({ type, dir, high, low, mid: (high + low) / 2, mitigated: false, createdBar, touches: 0 });
  }

  updateMitigation(candles, currentBar) {
    for (const z of this.zones) {
      if (z.mitigated) continue;
      const c = candles[currentBar];
      if (c.low <= z.mid && c.high >= z.mid) {
        z.mitigated = true;
        z.touches++;
      }
    }
    if (this.zones.length > 50) this.zones = this.zones.filter(z => !z.mitigated).slice(-40);
  }

  hasActiveZoneNear(price, atr, dir) {
    for (const z of this.zones) {
      if (z.mitigated) continue;
      if (z.dir !== dir) continue;
      if (Math.abs(price - z.mid) <= atr * 0.6) return true;
    }
    return false;
  }

  getZoneNear(price, atr, dir) {
    for (const z of this.zones) {
      if (z.mitigated) continue;
      if (z.dir !== dir) continue;
      if (Math.abs(price - z.mid) <= atr * 0.6) return z;
    }
    return null;
  }
}

// ─── HTF bias (v7 — timeframe-aware aggregation) ───────────────────────────
function getHTFBias(candles, idx, h1Candles = [], timeframe = 'M5') {
  // On M1: aggregate to H1 (60 bars = 1 hour)
  // On M5: aggregate to H4 (48 bars = 4 hours) — same as v6
  const AGGREGATE_BARS = timeframe === 'M1' ? 60 : 48;

  const currentTime = candles[idx]?.time;

  // If real H1 data provided — use it directly for both M1 and M5
  // (On M1, H1 is already the correct HTF; on M5, aggregate H1→H4)
  if (h1Candles.length >= 50) {
    const aligned = currentTime ? h1Candles.filter(c => c.time <= currentTime) : h1Candles;

    if (timeframe === 'M1') {
      // H1 IS the bias TF on 1m — use H1 closes directly
      const cl    = aligned.slice(-80).map(c => c.close);
      const ema20 = calcEMA(cl, Math.min(20, cl.length));
      const ema50 = calcEMA(cl, Math.min(50, cl.length));
      const last  = cl[cl.length - 1];
      if (ema20 > ema50 * 1.0005 && last > ema20) return 'bull';
      if (ema20 < ema50 * 0.9995 && last < ema20) return 'bear';
      return 'range';
    }

    // M5 path: aggregate H1 → H4
    const h4 = [];
    for (let i = 0; i <= aligned.length - 4; i += 4) {
      const slice = aligned.slice(i, i + 4);
      h4.push({
        open:  slice[0].open,
        high:  Math.max(...slice.map(c => c.high)),
        low:   Math.min(...slice.map(c => c.low)),
        close: slice[slice.length - 1].close,
      });
    }
    if (h4.length < 10) return 'range';
    const closes = h4.map(c => c.close);
    const ema20  = calcEMA(closes, Math.min(20, closes.length));
    const ema50  = calcEMA(closes, Math.min(50, closes.length));
    const last   = closes[closes.length - 1];
    if (ema20 > ema50 * 1.002 && last > ema20) return 'bull';
    if (ema20 < ema50 * 0.998 && last < ema20) return 'bear';
    return 'range';
  }

  // Fallback: aggregate raw M1/M5 candles → H1/H4
  const htf = [];
  for (let i = Math.max(0, idx - AGGREGATE_BARS * 80); i <= idx - AGGREGATE_BARS; i += AGGREGATE_BARS) {
    const slice = candles.slice(i, i + AGGREGATE_BARS);
    if (slice.length < Math.floor(AGGREGATE_BARS * 0.5)) continue;
    htf.push({
      open:  slice[0].open,
      high:  Math.max(...slice.map(c => c.high)),
      low:   Math.min(...slice.map(c => c.low)),
      close: slice[slice.length - 1].close,
    });
  }
  // Add current incomplete bar
  const lastFullStart = Math.floor(idx / AGGREGATE_BARS) * AGGREGATE_BARS;
  if (lastFullStart > 0 && lastFullStart < idx) {
    const slice = candles.slice(lastFullStart, idx + 1);
    if (slice.length >= 2) {
      htf.push({
        open:  slice[0].open,
        high:  Math.max(...slice.map(c => c.high)),
        low:   Math.min(...slice.map(c => c.low)),
        close: slice[slice.length - 1].close,
      });
    }
  }
  if (htf.length < 10) return 'range';

  const closes = htf.map(c => c.close);
  const ema20  = calcEMA(closes, Math.min(20, closes.length));
  const ema50  = calcEMA(closes, Math.min(50, closes.length));
  const last   = closes[closes.length - 1];
  if (ema20 > ema50 * 1.002 && last > ema20) return 'bull';
  if (ema20 < ema50 * 0.998 && last < ema20) return 'bear';
  return 'range';
}

// ─── Volume check (crypto only — unchanged from v6) ─────────────────────────
function isHighVolume(candles, idx, multiplier = 1.4, lookback = 20) {
  if (idx < lookback) return true;
  let sum = 0;
  for (let i = idx - lookback; i < idx; i++) sum += (candles[i].volume || 1000);
  const avg = sum / lookback;
  return (candles[idx].volume || 1000) >= avg * multiplier;
}

// ─── Displacement thresholds (v7 — timeframe-aware) ─────────────────────────
function getDisplacementThreshold(assetType, asset, timeframe = 'M5') {
  // Base thresholds (M5 calibrated — identical to v6)
  const base = (() => {
    if (assetType === 'crypto')
      return { body: 1.2, range: 1.4 };
    if (['ES', 'NQ', 'DAX', 'UK100'].includes(asset))
      return { body: 0.75, range: 0.95 };
    if (['GBPJPY', 'GBPAUD', 'EURJPY', 'CADJPY'].includes(asset))
      return { body: 0.85, range: 1.05 };
    if (['EURUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'GBPUSD', 'NZDUSD'].includes(asset))
      return { body: 0.65, range: 0.85 };
    return { body: 0.85, range: 1.05 }; // metals default
  })();

  if (timeframe === 'M1') {
    // On 1m ATR per bar ≈ ATR_M5 / √5 ≈ 45% smaller
    // Crypto: threshold HIGHER (1m crypto candles spike harder in ratio)
    // Prop: threshold LOWER (less range per bar, need lower bar to see displacement)
    if (assetType === 'crypto') {
      return { body: base.body * 1.5,  range: base.range * 1.4  };
    } else {
      return { body: base.body * 0.75, range: base.range * 0.78 };
    }
  }

  if (timeframe === 'M15') {
    return { body: base.body * 1.15, range: base.range * 1.15 };
  }

  return base; // M5 default
}

function isDisplacementCandle(c, atr, assetType, asset, timeframe = 'M5') {
  const threshold = getDisplacementThreshold(assetType, asset, timeframe);
  return Math.abs(c.close - c.open) > atr * threshold.body
      && (c.high - c.low) > atr * threshold.range;
}

// ─── V7 Order Blocks ─────────────────────────────────────────────────────────
function isBullOB_v7(candles, idx, atr, assetType, asset, timeframe = 'M5') {
  if (idx < 3) return null;
  const c0 = candles[idx];
  const c1 = candles[idx - 1];
  const c2 = candles[idx - 2];

  if (c1.close >= c1.open) return null;
  if (c0.close <= c0.open) return null;
  if (!isDisplacementCandle(c0, atr, assetType, asset, timeframe)) return null;

  const hasFVG = c0.low > c2.high && (c0.low - c2.high) > atr * 0.06;
  if (!hasFVG) return null;

  if (assetType === 'crypto') {
    if (!isHighVolume(candles, idx - 1, 1.1)) return null;
    if (!isHighVolume(candles, idx, 1.2)) return null;
  }

  return {
    type: 'BullOB', dir: 'BUY',
    high: Math.max(c1.open, c1.close),
    low:  Math.min(c1.open, c1.close),
    fvgHigh: c0.low, fvgLow: c2.high,
    limitEntry: (Math.max(c1.open, c1.close) + Math.min(c1.open, c1.close)) / 2,
  };
}

function isBearOB_v7(candles, idx, atr, assetType, asset, timeframe = 'M5') {
  if (idx < 3) return null;
  const c0 = candles[idx], c1 = candles[idx - 1], c2 = candles[idx - 2];

  if (c1.close <= c1.open) return null;
  if (c0.close >= c0.open) return null;
  if (!isDisplacementCandle(c0, atr, assetType, asset, timeframe)) return null;

  const hasFVG = c0.high < c2.low && (c2.low - c0.high) > atr * 0.06;
  if (!hasFVG) return null;

  if (assetType === 'crypto') {
    if (!isHighVolume(candles, idx - 1, 1.1)) return null;
    if (!isHighVolume(candles, idx, 1.2)) return null;
  }

  return {
    type: 'BearOB', dir: 'SELL',
    high: Math.max(c1.open, c1.close),
    low:  Math.min(c1.open, c1.close),
    fvgHigh: c2.low, fvgLow: c0.high,
    limitEntry: (Math.max(c1.open, c1.close) + Math.min(c1.open, c1.close)) / 2,
  };
}

// ─── V7 FVGs ─────────────────────────────────────────────────────────────────
function isBullFVG_v7(candles, idx, atr, assetType, asset, timeframe = 'M5') {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx - 1], c2 = candles[idx - 2];
  const gapSize = c0.low - c2.high;
  if (gapSize <= atr * 0.2) return null;
  if (!isDisplacementCandle(c1, atr, assetType, asset, timeframe) || c1.close <= c1.open) return null;
  return { type: 'BullFVG', dir: 'BUY', high: c0.low, low: c2.high, limitEntry: (c0.low + c2.high) / 2 };
}

function isBearFVG_v7(candles, idx, atr, assetType, asset, timeframe = 'M5') {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx - 1], c2 = candles[idx - 2];
  const gapSize = c2.low - c0.high;
  if (gapSize <= atr * 0.2) return null;
  if (!isDisplacementCandle(c1, atr, assetType, asset, timeframe) || c1.close >= c1.open) return null;
  return { type: 'BearFVG', dir: 'SELL', high: c2.low, low: c0.high, limitEntry: (c2.low + c0.high) / 2 };
}

// ─── ChoCH (identical to v6) ─────────────────────────────────────────────────
function detectChoCH(candles, idx, dir, lookback = 20) {
  if (idx < lookback + 2) return false;
  if (dir === 'BUY') {
    let minLow = Infinity, swingBar = -1;
    for (let k = idx - 2; k >= Math.max(0, idx - lookback); k--) {
      if (candles[k].low < candles[k - 1]?.low && candles[k].low < candles[k + 1]?.low) {
        if (candles[k].low < minLow) { minLow = candles[k].low; swingBar = k; }
      }
    }
    if (swingBar < 0) return false;
    return candles[idx].high > minLow && candles[idx - 1].high <= minLow;
  } else {
    let maxHigh = 0, swingBar = -1;
    for (let k = idx - 2; k >= Math.max(0, idx - lookback); k--) {
      if (candles[k].high > candles[k - 1]?.high && candles[k].high > candles[k + 1]?.high) {
        if (candles[k].high > maxHigh) { maxHigh = candles[k].high; swingBar = k; }
      }
    }
    if (swingBar < 0) return false;
    return candles[idx].low < maxHigh && candles[idx - 1].low >= maxHigh;
  }
}

// ─── Spatial confluence (identical to v6) ────────────────────────────────────
function spatialConfluence(entryPrice, atr, zones, dir, hasVolumeConfirm) {
  const zoneLo = entryPrice - atr * 0.5;
  const zoneHi = entryPrice + atr * 0.5;
  let score = 0;
  let obPresent = false, fvgPresent = false;

  for (const z of zones) {
    if (z.dir !== dir) continue;
    if (z.mid < zoneLo || z.mid > zoneHi) continue;
    if (z.type.includes('OB'))  { score += 18; obPresent = true; }
    if (z.type.includes('FVG')) { score += 15; fvgPresent = true; }
  }
  if (obPresent && fvgPresent) score += 22;
  if (hasVolumeConfirm) score += 10;

  const step  = entryPrice > 10000 ? 500 : entryPrice > 1000 ? 100 : entryPrice > 100 ? 10 : 1;
  const round = Math.round(entryPrice / step) * step;
  if (Math.abs(entryPrice - round) / step < 0.1) score += 8;

  return score;
}

// ─── Confluence scoring (identical to v6) ────────────────────────────────────
function confluenceScore_v7(patterns, trendAligned, inKillZone, htfAligned,
                             spatialScore, premiumDiscount, isChoCH) {
  let score = spatialScore;
  for (const p of patterns) {
    if (p.includes('OB') || p.includes('FVG')) continue;
    if (p.includes('Engulf'))  score += 8;
    if (p.includes('Star'))    score += 8;
    if (p.includes('Soldier') || p.includes('Crow')) score += 10;
    if (p.includes('Marubozu')) score += 6;
    if (p.includes('Hammer') || p.includes('Shooting')) score += 6;
    if (p.includes('Tweezer')) score += 5;
    if (p.includes('Doji'))    score += 3;
    if (p.includes('BOS'))     score += 10;
    if (p.includes('ChoCH'))   score += 14;
  }
  if (trendAligned)    score += 10;
  if (htfAligned)      score += 15;
  if (inKillZone)      score += 10;
  if (premiumDiscount) score += 12;
  if (isChoCH)         score += 8;
  return score;
}

// ─── Main v7 scan ─────────────────────────────────────────────────────────────
function scanV7(candles, assetClass = 'prop', minGrade = 'A', swings, zones,
                asset = '', h1Candles = [], timeframe = 'M5') {
  const signals  = [];
  const minScore = minGrade === 'A+' ? 45 : minGrade === 'A' ? 32 : 22;

  if (candles.length < 60) return signals;

  const endIdx = candles.length - 2; // last closed bar

  swings.update(candles, endIdx);
  zones.updateMitigation(candles, endIdx);

  const closes    = candles.map(c => c.close);
  const ema20     = calcEMA(closes.slice(0, endIdx + 1), 20);
  const ema50     = calcEMA(closes.slice(0, endIdx + 1), 50);

  // HTF bias — timeframe-aware (v7 key change)
  const htfBias = getHTFBias(candles, endIdx, h1Candles, timeframe);

  // Scan last 3 bars
  for (let i = endIdx; i >= Math.max(3, endIdx - 2); i--) {
    const c0  = candles[i];
    const atr = calcATR(candles, 14, i);

    // News spike filter
    if (c0.isNews) continue;
    if (i < candles.length - 2 && candles[i + 1]?.isNews) continue;

    // Kill zone filter (v7 — timeframe-aware)
    if (assetClass !== 'crypto' && !isInKillZone_v7(c0, assetClass, asset, timeframe)) continue;

    const fired = [];
    let dir = null, limitEntry = null, isChoCH = false;

    // OB detection (v7 — passes timeframe to displacement check)
    const bullOB = isBullOB_v7(candles, i, atr, assetClass, asset, timeframe);
    if (bullOB) {
      fired.push('Bull Order Block ⬡');
      dir = 'BUY';
      limitEntry = bullOB.limitEntry;
      zones.add('BullOB', 'BUY', bullOB.high, bullOB.low, i);
    }
    const bearOB = isBearOB_v7(candles, i, atr, assetClass, asset, timeframe);
    if (bearOB) {
      fired.push('Bear Order Block ⬡');
      if (!dir) { dir = 'SELL'; limitEntry = bearOB.limitEntry; }
      zones.add('BearOB', 'SELL', bearOB.high, bearOB.low, i);
    }

    // FVG detection (v7 — passes timeframe)
    const bullFVG = isBullFVG_v7(candles, i, atr, assetClass, asset, timeframe);
    if (bullFVG) {
      fired.push('Bull FVG ⬡');
      if (!dir) { dir = 'BUY'; limitEntry = bullFVG.limitEntry; }
      zones.add('BullFVG', 'BUY', bullFVG.high, bullFVG.low, i);
    }
    const bearFVG = isBearFVG_v7(candles, i, atr, assetClass, asset, timeframe);
    if (bearFVG) {
      fired.push('Bear FVG ⬡');
      if (!dir) { dir = 'SELL'; limitEntry = bearFVG.limitEntry; }
      zones.add('BearFVG', 'SELL', bearFVG.high, bearFVG.low, i);
    }

    // ChoCH
    if (detectChoCH(candles, i, 'BUY'))  { fired.push('ChoCH Bull ⬡'); dir = dir || 'BUY';  isChoCH = true; }
    if (detectChoCH(candles, i, 'SELL')) { fired.push('ChoCH Bear ⬡'); dir = dir || 'SELL'; isChoCH = true; }

    // Candlestick supplements
    const c1 = candles[i - 1];
    if (i >= 1 && c1.close > c1.open && c0.close < c0.open
        && Math.abs(c0.close - c0.open) > Math.abs(c1.close - c1.open) * 1.1) {
      fired.push('Bear Engulfing'); dir = dir || 'SELL';
    }
    if (i >= 1 && c1.close < c1.open && c0.close > c0.open
        && Math.abs(c0.close - c0.open) > Math.abs(c1.close - c1.open) * 1.1) {
      fired.push('Bull Engulfing'); dir = dir || 'BUY';
    }

    if (!fired.length || !dir) continue;

    // HTF bias filter
    if (assetClass !== 'crypto') {
      if (dir === 'BUY'  && htfBias === 'bear') continue;
      if (dir === 'SELL' && htfBias === 'bull') continue;
    }

    // Premium/discount filter
    if (assetClass !== 'crypto') {
      if (dir === 'BUY'  && swings.isPremium(c0.close))  continue;
      if (dir === 'SELL' && swings.isDiscount(c0.close)) continue;
    }
    const inPremiumDiscount = dir === 'BUY'
      ? swings.isDeepDiscount(c0.close)
      : swings.isDeepPremium(c0.close);

    // Local trend alignment
    if (dir === 'BUY'  && ema20 < ema50) continue;
    if (dir === 'SELL' && ema20 > ema50) continue;

    const htfAligned = (dir === 'BUY' && htfBias !== 'bear')
                    || (dir === 'SELL' && htfBias !== 'bull');

    const volConfirm = isHighVolume(candles, i, 1.3);
    const spatScore  = spatialConfluence(c0.close, atr, zones.zones, dir, volConfirm);

    const score = confluenceScore_v7(
      fired, true, isInKillZone_v7(c0, assetClass, asset, timeframe),
      htfAligned, spatScore, inPremiumDiscount, isChoCH
    );

    const grade = scoreToGrade(score);
    if (score < minScore) continue;

    const entry = limitEntry || c0.close;
    const slRaw = dir === 'BUY'
      ? Math.min(c0.low, c1?.low || c0.low) - atr * 0.08
      : Math.max(c0.high, c1?.high || c0.high) + atr * 0.08;

    const risk = Math.abs(entry - slRaw);
    if (risk <= 0 || risk / entry > 0.15) continue;

    const tp1 = dir === 'BUY' ? entry + risk       : entry - risk;
    const tp2 = dir === 'BUY' ? entry + risk * 1.5 : entry - risk * 1.5;
    const tp3 = dir === 'BUY' ? entry + risk * 2   : entry - risk * 2;

    signals.push({
      dir, entry, sl: slRaw, risk,
      tp1, tp2, tp3,
      grade, score, patterns: fired, bar: i,
      isLimit: !!limitEntry,
      htfBias, killZone: getKillZoneName_v7(c0, assetClass, asset, timeframe),
      inPremiumDiscount, timeframe,
      version: 'v7',
    });
    break;
  }
  return signals;
}

module.exports = { scanV7, SwingTracker, ZoneTracker };
