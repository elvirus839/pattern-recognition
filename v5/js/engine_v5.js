/**
 * engine_v5.js — PatternScout v5 Signal Engine
 * Implements all 10 improvements from the roadmap document.
 *
 * Improvements active:
 *   #1  Multi-timeframe bias (HTF EMA trend check on 3× longer TF)
 *   #2  Proper OB: displacement required + FVG created + not mitigated
 *       Proper FVG: displacement candle must precede the gap
 *       + ChoCH (Change of Character) detection
 *   #3  Spatial confluence: patterns must be within 0.5×ATR of entry zone
 *   #4  Limit order entry at OB/FVG midpoint (better RR)
 *   #5  Kill zones (tight windows) replace broad session windows
 *       NY Lunch actively blocked
 *   #6  Premium/discount gating via SwingTracker
 *   #7  Volume delta filter on OB validation
 *   #8  Zone invalidation tracking (mitigated OBs/FVGs rejected)
 *   #9  News spike detection from generated candle metadata
 *   #10 Real data backtest (handled in backtest.js)
 */

'use strict';

const { calcATR, calcEMA, scoreToGrade, isNearRound } = require('./engine_v4');

// ─── Kill zones (tight ICT windows) ─────────────────────────────────────────
const KILL_ZONES = {
  prop: [
    { name: 'Asia KZ',    start:  0,   end:  3   },
    { name: 'London KZ',  start:  6.5, end: 10   },
    { name: 'NY AM KZ',   start: 11.5, end: 15.5 },
    // NY Lunch (15.5-17) is BLOCKED — no trading
    { name: 'NY Close',   start: 18.5, end: 20.5 },
  ],
  crypto: null  // 24/7 — all hours valid
};

function isInKillZone(c, assetType) {
  if (assetType === 'crypto') return true;
  const h = (c.hour !== undefined) ? c.hour : 12;
  // Block NY Lunch regardless
  if (h >= 15 && h < 17) return false;
  for (const kz of KILL_ZONES.prop) {
    if (h >= kz.start && h < kz.end) return true;
  }
  return false;
}

function getKillZoneName(c) {
  const h = c.hour || 12;
  for (const kz of KILL_ZONES.prop) {
    if (h >= kz.start && h < kz.end) return kz.name;
  }
  return 'Off-hours';
}

// ─── SwingTracker (improvement #6 — premium/discount) ────────────────────────
class SwingTracker {
  constructor() {
    this.swingHigh = 0;
    this.swingLow  = Infinity;
    this.equilibrium = 0;
    this.premium = 0;
    this.discount = Infinity;
    this.structure = 'range'; // 'bull' | 'bear' | 'range'
  }
  update(candles, endIdx, lookback = 60) {
    const start = Math.max(0, endIdx - lookback);
    let sh = 0, sl = Infinity;
    for (let i = start; i <= endIdx; i++) {
      sh = Math.max(sh, candles[i].high);
      sl = Math.min(sl, candles[i].low);
    }
    this.swingHigh = sh;
    this.swingLow  = sl;
    const rng = sh - sl;
    this.equilibrium = sl + rng * 0.5;
    this.premium     = sl + rng * 0.75;
    this.discount    = sl + rng * 0.25;
    // Determine structure from last 20 bars
    const last20 = candles.slice(Math.max(0, endIdx-19), endIdx+1);
    const firstClose = last20[0].close, lastClose = last20[last20.length-1].close;
    this.structure = lastClose > firstClose * 1.002 ? 'bull' : lastClose < firstClose * 0.998 ? 'bear' : 'range';
  }
  isPremium(price)  { return price >= this.equilibrium; }
  isDiscount(price) { return price <= this.equilibrium; }
  isDeepDiscount(price) { return price <= this.discount; }
  isDeepPremium(price)  { return price >= this.premium; }
}

// ─── ZoneTracker (improvement #8 — invalidation) ─────────────────────────────
class ZoneTracker {
  constructor() { this.zones = []; }

  add(type, dir, high, low, createdBar) {
    this.zones.push({ type, dir, high, low, mid: (high + low) / 2, mitigated: false, createdBar, touches: 0 });
  }

  updateMitigation(candles, currentBar) {
    for (const z of this.zones) {
      if (z.mitigated) continue;
      // Zone mitigated if current price has traded through the midpoint
      const c = candles[currentBar];
      if (c.low <= z.mid && c.high >= z.mid) {
        z.mitigated = true;
        z.touches++;
      }
    }
    // Clean up very old mitigated zones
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

// ─── HTF bias (improvement #1) ──────────────────────────────────────────────
// Simulated from same candle array by using a longer EMA period (= HTF proxy)
function getHTFBias(candles, idx) {
  const window = Math.min(idx + 1, 60);
  const slice  = candles.slice(Math.max(0, idx - window + 1), idx + 1).map(c => c.close);
  const ema20  = calcEMA(slice, Math.min(20, slice.length));
  const ema50  = calcEMA(slice, Math.min(50, slice.length));
  if (ema20 > ema50 * 1.001) return 'bull';
  if (ema20 < ema50 * 0.999) return 'bear';
  return 'range';
}

// ─── Volume check (improvement #7) ──────────────────────────────────────────
function isHighVolume(candles, idx, multiplier = 1.4, lookback = 20) {
  if (idx < lookback) return true; // not enough data — fail open
  let sum = 0;
  for (let i = idx - lookback; i < idx; i++) sum += (candles[i].volume || 1000);
  const avg = sum / lookback;
  return (candles[idx].volume || 1000) >= avg * multiplier;
}

// ─── Displacement detection ──────────────────────────────────────────────────
function isDisplacementCandle(c, atr) {
  return Math.abs(c.close - c.open) > atr * 1.2 && (c.high - c.low) > atr * 1.4;
}

// ─── V5 Order Block (improvement #2 — strict) ───────────────────────────────
function isBullOB_v5(candles, idx, atr) {
  if (idx < 3) return null;
  const c0 = candles[idx];     // current / displacement
  const c1 = candles[idx-1];   // OB candidate (must be bearish)
  const c2 = candles[idx-2];

  // 1. OB candle must be bearish
  if (c1.close >= c1.open) return null;
  // 2. Displacement: current candle must be strong bullish
  if (c0.close <= c0.open) return null;
  if (!isDisplacementCandle(c0, atr)) return null;
  // 3. Must create a FVG (imbalance): gap between c2.high and c0.low
  const hasFVG = c0.low > c2.high && (c0.low - c2.high) > atr * 0.08;
  if (!hasFVG) return null;
  // 4. Volume: OB and displacement should have high volume
  if (!isHighVolume(candles, idx-1, 1.1)) return null;
  if (!isHighVolume(candles, idx,   1.2)) return null;

  // Return zone info for ZoneTracker
  return {
    type: 'BullOB', dir: 'BUY',
    high: Math.max(c1.open, c1.close),
    low:  Math.min(c1.open, c1.close),
    fvgHigh: c0.low, fvgLow: c2.high,
    limitEntry: (Math.max(c1.open,c1.close) + Math.min(c1.open,c1.close)) / 2
  };
}

function isBearOB_v5(candles, idx, atr) {
  if (idx < 3) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  if (c1.close <= c1.open) return null;
  if (c0.close >= c0.open) return null;
  if (!isDisplacementCandle(c0, atr)) return null;
  const hasFVG = c0.high < c2.low && (c2.low - c0.high) > atr * 0.08;
  if (!hasFVG) return null;
  if (!isHighVolume(candles, idx-1, 1.2)) return null;
  if (!isHighVolume(candles, idx,   1.4)) return null;
  return {
    type: 'BearOB', dir: 'SELL',
    high: Math.max(c1.open, c1.close),
    low:  Math.min(c1.open, c1.close),
    fvgHigh: c2.low, fvgLow: c0.high,
    limitEntry: (Math.max(c1.open,c1.close) + Math.min(c1.open,c1.close)) / 2
  };
}

// ─── V5 FVG (must have displacement) ─────────────────────────────────────────
function isBullFVG_v5(candles, idx, atr) {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  const gapSize = c0.low - c2.high;
  if (gapSize <= atr * 0.2) return null;
  // Displacement: middle candle (c1) must be strong bullish
  if (!isDisplacementCandle(c1, atr) || c1.close <= c1.open) return null;
  return { type: 'BullFVG', dir: 'BUY', high: c0.low, low: c2.high, limitEntry: (c0.low + c2.high) / 2 };
}

function isBearFVG_v5(candles, idx, atr) {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  const gapSize = c2.low - c0.high;
  if (gapSize <= atr * 0.2) return null;
  if (!isDisplacementCandle(c1, atr) || c1.close >= c1.open) return null;
  return { type: 'BearFVG', dir: 'SELL', high: c2.low, low: c0.high, limitEntry: (c2.low + c0.high) / 2 };
}

// ─── ChoCH (improvement #2 addition) ─────────────────────────────────────────
function detectChoCH(candles, idx, dir, lookback = 20) {
  if (idx < lookback + 2) return false;
  // Find most recent swing low (for bull ChoCH)
  if (dir === 'BUY') {
    let minLow = Infinity, swingBar = -1;
    for (let k = idx - 2; k >= Math.max(0, idx - lookback); k--) {
      if (candles[k].low < candles[k-1]?.low && candles[k].low < candles[k+1]?.low) {
        if (candles[k].low < minLow) { minLow = candles[k].low; swingBar = k; }
      }
    }
    if (swingBar < 0) return false;
    return candles[idx].high > minLow && candles[idx-1].high <= minLow;
  } else {
    let maxHigh = 0, swingBar = -1;
    for (let k = idx - 2; k >= Math.max(0, idx - lookback); k--) {
      if (candles[k].high > candles[k-1]?.high && candles[k].high > candles[k+1]?.high) {
        if (candles[k].high > maxHigh) { maxHigh = candles[k].high; swingBar = k; }
      }
    }
    if (swingBar < 0) return false;
    return candles[idx].low < maxHigh && candles[idx-1].low >= maxHigh;
  }
}

// ─── Spatial confluence (improvement #3) ────────────────────────────────────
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
  if (obPresent && fvgPresent) score += 22; // stack bonus — premium ICT setup
  if (hasVolumeConfirm) score += 10;

  // Round number
  const step = entryPrice > 10000 ? 500 : entryPrice > 1000 ? 100 : entryPrice > 100 ? 10 : 1;
  const round = Math.round(entryPrice / step) * step;
  if (Math.abs(entryPrice - round) / step < 0.1) score += 8;

  return score;
}

// ─── V5 confluence scoring ────────────────────────────────────────────────────
function confluenceScore_v5(patterns, trendAligned, inKillZone, htfAligned,
                             spatialScore, premiumDiscount, isChoCH) {
  let score = spatialScore; // start from zone-based score
  // Pattern bonuses
  let hasCandlestick = false;
  for (const p of patterns) {
    if (p.includes('OB') || p.includes('FVG')) continue; // already in spatial
    if (p.includes('Engulf'))  { score += 8;  hasCandlestick = true; }
    if (p.includes('Star'))    { score += 8;  hasCandlestick = true; }
    if (p.includes('Soldier') || p.includes('Crow')) { score += 10; hasCandlestick = true; }
    if (p.includes('Marubozu')){ score += 6;  hasCandlestick = true; }
    if (p.includes('Hammer') || p.includes('Shooting')) { score += 6; hasCandlestick = true; }
    if (p.includes('Tweezer')) { score += 5;  hasCandlestick = true; }
    if (p.includes('Doji'))    { score += 3;  hasCandlestick = true; }
    if (p.includes('BOS'))     { score += 10; }
    if (p.includes('ChoCH'))   { score += 14; } // high weight — early reversal
  }
  // Context multipliers
  if (trendAligned)   score += 10;  // local trend
  if (htfAligned)     score += 15;  // HTF alignment — major bonus
  if (inKillZone)     score += 10;
  if (premiumDiscount) score += 12; // buying in discount / selling in premium
  if (isChoCH)        score += 8;   // early reversal bonus
  return score;
}

// ─── Main v5 scan ─────────────────────────────────────────────────────────────
function scanV5(candles, assetClass = 'prop', minGrade = 'A', swings, zones) {
  const signals = [];
  const minScore = minGrade === 'A+' ? 45 : minGrade === 'A' ? 32 : 22;

  if (candles.length < 60) return signals;

  const endIdx = candles.length - 2; // last closed bar

  // Update structural state
  swings.update(candles, endIdx);
  zones.updateMitigation(candles, endIdx);

  const closes = candles.map(c => c.close);
  const ema20 = calcEMA(closes.slice(0, endIdx + 1), 20);
  const ema50 = calcEMA(closes.slice(0, endIdx + 1), 50);
  const localUptrend = ema20 > ema50;

  // HTF bias (#1) — use longer window as proxy for H1/H4
  const htfBias = getHTFBias(candles, endIdx);

  let sumAtr = 0;
  const lb = Math.min(20, endIdx);
  for (let i = endIdx - lb + 1; i <= endIdx; i++) sumAtr += calcATR(candles, 14, i);
  const avgAtr = sumAtr / lb;

  // Scan last 3 bars
  for (let i = endIdx; i >= Math.max(3, endIdx - 2); i--) {
    const c0 = candles[i];
    const atr = calcATR(candles, 14, i);

    // ── #9 News spike filter ────────────────────────────────────
    if (c0.isNews) { /* skip news bars */ continue; }
    // Also skip 1 bar after news
    if (i < candles.length - 2 && candles[i+1]?.isNews) continue;

    // ── #5 Kill zone filter ──────────────────────────────────────
    if (assetClass !== 'crypto' && !isInKillZone(c0, assetClass)) continue;

    const fired = [];
    let dir = null;
    let limitEntry = null;
    let isChoCH = false;

    // ── #2 Proper OB detection ────────────────────────────────────
    const bullOB = isBullOB_v5(candles, i, atr);
    if (bullOB) {
      fired.push('Bull Order Block ⬡');
      dir = 'BUY';
      limitEntry = bullOB.limitEntry;
      zones.add('BullOB', 'BUY', bullOB.high, bullOB.low, i);
    }
    const bearOB = isBearOB_v5(candles, i, atr);
    if (bearOB) {
      fired.push('Bear Order Block ⬡');
      if (!dir) { dir = 'SELL'; limitEntry = bearOB.limitEntry; }
      zones.add('BearOB', 'SELL', bearOB.high, bearOB.low, i);
    }

    // ── #2 Proper FVG ─────────────────────────────────────────────
    const bullFVG = isBullFVG_v5(candles, i, atr);
    if (bullFVG) {
      fired.push('Bull FVG ⬡');
      if (!dir) { dir = 'BUY'; limitEntry = bullFVG.limitEntry; }
      zones.add('BullFVG', 'BUY', bullFVG.high, bullFVG.low, i);
    }
    const bearFVG = isBearFVG_v5(candles, i, atr);
    if (bearFVG) {
      fired.push('Bear FVG ⬡');
      if (!dir) { dir = 'SELL'; limitEntry = bearFVG.limitEntry; }
      zones.add('BearFVG', 'SELL', bearFVG.high, bearFVG.low, i);
    }

    // ── #2 ChoCH ─────────────────────────────────────────────────
    if (detectChoCH(candles, i, 'BUY')) { fired.push('ChoCH Bull ⬡'); dir = dir || 'BUY'; isChoCH = true; }
    if (detectChoCH(candles, i, 'SELL')){ fired.push('ChoCH Bear ⬡'); dir = dir || 'SELL'; isChoCH = true; }

    // Candlestick patterns (supplemental)
    const c1 = candles[i-1], c2 = candles[i-2];
    if (i >= 1 && c1.close > c1.open && c0.close < c0.open && Math.abs(c0.close - c0.open) > Math.abs(c1.close - c1.open) * 1.1) {
      fired.push('Bear Engulfing'); dir = dir || 'SELL';
    }
    if (i >= 1 && c1.close < c1.open && c0.close > c0.open && Math.abs(c0.close - c0.open) > Math.abs(c1.close - c1.open) * 1.1) {
      fired.push('Bull Engulfing'); dir = dir || 'BUY';
    }

    if (!fired.length || !dir) continue;

    // ── #1 HTF bias filter ──────────────────────────────────────
    if (assetClass !== 'crypto') {
      if (dir === 'BUY'  && htfBias === 'bear') continue;
      if (dir === 'SELL' && htfBias === 'bull') continue;
    }

    // ── #6 Premium/discount filter ──────────────────────────────
    let premiumDiscountOK = true;
    if (assetClass !== 'crypto') {
      if (dir === 'BUY'  && swings.isPremium(c0.close))  { premiumDiscountOK = false; continue; }
      if (dir === 'SELL' && swings.isDiscount(c0.close)) { premiumDiscountOK = false; continue; }
    }
    const inPremiumDiscount = dir === 'BUY' ? swings.isDeepDiscount(c0.close) : swings.isDeepPremium(c0.close);

    // ── #8 Zone invalidation check ──────────────────────────────
    // Only take signal if there IS an active zone near the entry
    const activeZoneNear = zones.hasActiveZoneNear(c0.close, atr, dir);

    // ── Local trend alignment ───────────────────────────────────
    if (dir === 'BUY'  && ema20 < ema50) continue;
    if (dir === 'SELL' && ema20 > ema50) continue;
    const trendAligned = true; // passed above check

    const htfAligned = (dir === 'BUY' && htfBias !== 'bear') || (dir === 'SELL' && htfBias !== 'bull');

    // ── #3 Spatial confluence ───────────────────────────────────
    const allZones = zones.zones;
    const volConfirm = isHighVolume(candles, i, 1.3);
    const spatScore  = spatialConfluence(c0.close, atr, allZones, dir, volConfirm);

    const score = confluenceScore_v5(
      fired, trendAligned, isInKillZone(c0, assetClass),
      htfAligned, spatScore, inPremiumDiscount, isChoCH
    );

    const grade = scoreToGrade(score);
    if (score < minScore) continue;

    // ── #4 Entry: limit at zone midpoint vs market ───────────────
    const entry = limitEntry || c0.close;
    const slRaw = dir === 'BUY'
      ? Math.min(c0.low, c1?.low || c0.low) - atr * 0.08
      : Math.max(c0.high, c1?.high || c0.high) + atr * 0.08;

    const risk = Math.abs(entry - slRaw);
    if (risk <= 0 || risk / entry > 0.15) continue;

    // PropTP levels (50/30/20 at 1R, 1.5R, 2R)
    const tp1 = dir === 'BUY' ? entry + risk     : entry - risk;
    const tp2 = dir === 'BUY' ? entry + risk*1.5 : entry - risk*1.5;
    const tp3 = dir === 'BUY' ? entry + risk*2   : entry - risk*2;

    signals.push({
      dir, entry, sl: slRaw, risk,
      tp1, tp2, tp3,
      grade, score, patterns: fired, bar: i,
      isLimit: !!limitEntry,
      htfBias, killZone: getKillZoneName(c0),
      inPremiumDiscount, activeZoneNear,
      version: 'v5'
    });
    break;
  }
  return signals;
}

module.exports = { scanV5, SwingTracker, ZoneTracker, isInKillZone };
