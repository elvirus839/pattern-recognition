/**
 * engine_v6f.js — fork of engine_v6.js for the "truth pass" (Task 7).
 *
 * This is a fork, not a redesign: Phase 0 measures v6 as it actually
 * behaves, quirks included. engine_v6.js itself is READ-ONLY and must
 * never be edited; all fixes below live only in this file.
 *
 * Changes vs. engine_v6.js (exactly two, both localized to getHTFBias):
 *   (a) Closed-bar HTF filter — H1 bars are open-timestamped, so the
 *       legacy predicate `c.time <= currentTime` includes the still-
 *       forming H1 bar, leaking up to ~55 minutes of future data into
 *       the H4 bias. Fixed to `c.time + 3600 <= currentTime` (a bar only
 *       counts once it has closed).
 *   (b) Per-hour bias memo — pure performance optimization, but ONLY for
 *       the PRIMARY path (real H4 aggregation from closed H1 bars), whose
 *       result is a pure function of the aligned H1 set and is therefore
 *       constant within a UTC hour bucket (H1 timestamps are hour-aligned).
 *       Memoized by hour bucket + H1 array length, gated behind a cheap
 *       `h1Candles.length >= 50` pre-check so the read/write never touches
 *       the FALLBACK path (H4 proxy built directly from `candles`/`idx`,
 *       taken whenever aligned H1 < 50 — including h1Candles=[], true for
 *       every crypto asset in the frozen dataset). The fallback's result
 *       can change bar-to-bar WITHIN an hour, so it always recomputes
 *       fresh — no behavior change vs. an unmemoized call in either path.
 *
 * Everything else — scoring, zone logic, kill zones, all of v6's known
 * quirks — is preserved exactly as in engine_v6.js.
 *
 * Original engine_v5.js header (kept for provenance):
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

const { calcATR, calcEMA, scoreToGrade } = require('./engine_v4');

// ─── Kill zones (v6 per-asset calibration) ─────────────────────────────────
const KILL_ZONES_V6 = {
  indices: [
    { name: 'NY Open',      start: 13.5, end: 16   },
    { name: 'NY Afternoon', start: 17.5, end: 20   },
  ],
  metals: [
    { name: 'London Open',  start:  6.5, end: 10.5 },
    { name: 'NY Open',      start: 13.5, end: 16.5 },
    { name: 'NY Afternoon', start: 17,   end: 19   },
  ],
  forex: [
    { name: 'Asia KZ',      start:  0,   end:  3   },
    { name: 'London Open',  start:  6.5, end: 10.5 },
    { name: 'NY AM',        start: 12,   end: 15.5 },
    { name: 'NY Afternoon', start: 16.5, end: 19   },
  ],
  block: [{ name: 'NY Lunch', start: 15.5, end: 16.5 }],
};

// Stocks get indices treatment (NY-session kill zones + indices displacement
// thresholds) — a documented approximation, not a bespoke equities category.
const INDICES_ASSETS = [
  'ES', 'NQ', 'DAX', 'UK100',
  'SPX500', 'NAS100', 'US30', 'DAX40', 'FTSE100', 'NIK225', 'STOXX50', 'CAC40',
  'AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'META', 'GOOG',
];

function getAssetCategory(asset) {
  if (INDICES_ASSETS.includes(asset)) return 'indices';
  if (['XAUUSD', 'XAGUSD'].includes(asset)) return 'metals';
  if (['SOLUSDT', 'ETHUSDT', 'BTCUSD', 'WIFUSDT', 'JUPUSDT'].includes(asset)) return 'crypto';
  return 'forex';
}

function isInKillZone_v6(c, assetType, asset) {
  if (assetType === 'crypto') return true;
  const hour = c.hour !== undefined ? c.hour : 12;
  const minute = c.minute || 0;
  const time = hour + minute / 60;
  for (const blocked of KILL_ZONES_V6.block) {
    if (time >= blocked.start && time < blocked.end) return false;
  }
  const category = getAssetCategory(asset);
  const zones = KILL_ZONES_V6[category] || KILL_ZONES_V6.forex;
  return zones.some(zone => time >= zone.start && time < zone.end);
}

function getKillZoneName_v6(c, assetType, asset) {
  if (assetType === 'crypto') return '24/7';
  const hour = c.hour !== undefined ? c.hour : 12;
  const minute = c.minute || 0;
  const time = hour + minute / 60;
  for (const blocked of KILL_ZONES_V6.block) {
    if (time >= blocked.start && time < blocked.end) return blocked.name;
  }
  const category = getAssetCategory(asset);
  const zones = KILL_ZONES_V6[category] || KILL_ZONES_V6.forex;
  return zones.find(zone => time >= zone.start && time < zone.end)?.name || 'Off-hours';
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

// ─── HTF bias (v6 uses real H4 aggregation) ─────────────────────────────────
// Fork changes (Task 7): closed-bar filter (a) + per-hour memo (b). See
// file header for rationale. Both changes are localized to this function.
let _biasMemoKey = null;
let _biasMemoVal = null;

function getHTFBias(candles, idx, h1Candles = []) {
  const currentTime = candles[idx]?.time;

  // (b) Per-hour memo: identical inputs within the same UTC hour bucket
  // return the cached value. Pure performance — does not change output —
  // but ONLY for the PRIMARY path below (real H4 aggregation from closed
  // H1 bars). That result depends solely on the aligned-H1 set, which is
  // constant within an hour bucket because H1 timestamps are hour-aligned.
  //
  // The FALLBACK path (H4 proxy built directly from `candles`/`idx`, taken
  // whenever aligned H1 < 50 — including h1Candles=[], true for every
  // crypto asset in the frozen dataset) recomputes from `candles[idx]` and
  // its result can change bar-to-bar WITHIN an hour. It must never read a
  // cached value nor write one — each fallback call recomputes fresh.
  const hourBucket = Math.floor(currentTime / 3600);
  const memoKey = hourBucket + ':' + (h1Candles ? h1Candles.length : 0);
  const memoEligible = !!(h1Candles && h1Candles.length >= 50); // cheap pre-gate
  if (memoEligible && memoKey === _biasMemoKey) return _biasMemoVal;

  // (a) Closed-bar filter: H1 bars are open-timestamped, so a bar only
  // counts once a full hour has elapsed since its open (`c.time + 3600`).
  const alignedH1 = currentTime
    ? h1Candles.filter(c => c.time + 3600 <= currentTime)
    : h1Candles;
  const src = alignedH1.length >= 50 ? alignedH1 : null;

  if (src) {
    const h4 = [];
    for (let i = 0; i <= src.length - 4; i += 4) {
      const slice = src.slice(i, i + 4);
      h4.push({
        open: slice[0].open,
        high: Math.max(...slice.map(c => c.high)),
        low: Math.min(...slice.map(c => c.low)),
        close: slice[slice.length - 1].close,
      });
    }
    if (h4.length < 10) { _biasMemoKey = memoKey; _biasMemoVal = 'range'; return _biasMemoVal; }
    const closes = h4.map(c => c.close);
    const ema20 = calcEMA(closes, Math.min(20, closes.length));
    const ema50 = calcEMA(closes, Math.min(50, closes.length));
    const last = closes[closes.length - 1];
    if (ema20 > ema50 * 1.002 && last > ema20) { _biasMemoKey = memoKey; _biasMemoVal = 'bull'; return _biasMemoVal; }
    if (ema20 < ema50 * 0.998 && last < ema20) { _biasMemoKey = memoKey; _biasMemoVal = 'bear'; return _biasMemoVal; }
    _biasMemoKey = memoKey; _biasMemoVal = 'range'; return _biasMemoVal;
  }

  // FALLBACK path: H4 proxy built directly from `candles`/`idx`. Its result
  // changes bar-to-bar within an hour bucket, so — unlike the primary path
  // above — it must NEVER read from or write to the memo. Every call here
  // recomputes fresh and returns a plain value (no _biasMemoKey/_biasMemoVal
  // touches). This includes the case where h1Candles.length >= 50 but the
  // aligned (closed-bar) set fell short of 50 (early-window): memoEligible
  // was true so the read above was attempted and missed, and this path
  // still must not write — the next call simply recomputes fresh too.
  const h4Bars = 48;
  const h4 = [];
  for (let i = Math.max(0, idx - h4Bars * 80); i <= idx - h4Bars; i += h4Bars) {
    const slice = candles.slice(i, i + h4Bars);
    if (slice.length < 20) continue;
    h4.push({
      open: slice[0].open,
      high: Math.max(...slice.map(c => c.high)),
      low: Math.min(...slice.map(c => c.low)),
      close: slice[slice.length - 1].close,
    });
  }
  // Add the current incomplete H4 bar (from last full H4 to current idx)
  const lastFullH4Start = Math.floor(idx / h4Bars) * h4Bars;
  if (lastFullH4Start > 0 && lastFullH4Start < idx) {
    const slice = candles.slice(lastFullH4Start, idx + 1);
    if (slice.length >= 2) {
      h4.push({
        open: slice[0].open,
        high: Math.max(...slice.map(c => c.high)),
        low: Math.min(...slice.map(c => c.low)),
        close: slice[slice.length - 1].close,
      });
    }
  }
  if (h4.length < 10) return 'range';
  const closes = h4.map(c => c.close);
  const ema20 = calcEMA(closes, Math.min(20, closes.length));
  const ema50 = calcEMA(closes, Math.min(50, closes.length));
  const last = closes[closes.length - 1];
  if (ema20 > ema50 * 1.002 && last > ema20) return 'bull';
  if (ema20 < ema50 * 0.998 && last < ema20) return 'bear';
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
function getDisplacementThreshold(assetType, asset) {
  if (assetType === 'crypto') return { body: 1.2, range: 1.4 };
  if (INDICES_ASSETS.includes(asset)) return { body: 0.75, range: 0.95 };
  if (['GBPJPY', 'GBPAUD', 'EURJPY', 'CADJPY'].includes(asset)) return { body: 0.85, range: 1.05 };
  if (['EURUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'GBPUSD', 'NZDUSD'].includes(asset)) {
    return { body: 0.65, range: 0.85 };
  }
  return { body: 0.85, range: 1.05 };
}

function isDisplacementCandle(c, atr, assetType, asset) {
  const threshold = getDisplacementThreshold(assetType, asset);
  return Math.abs(c.close - c.open) > atr * threshold.body
    && (c.high - c.low) > atr * threshold.range;
}

// ─── V6 Order Block ──────────────────────────────────────────────────────────
function isBullOB_v6(candles, idx, atr, assetType, asset) {
  if (idx < 3) return null;
  const c0 = candles[idx];     // current / displacement
  const c1 = candles[idx-1];   // OB candidate (must be bearish)
  const c2 = candles[idx-2];

  // 1. OB candle must be bearish
  if (c1.close >= c1.open) return null;
  // 2. Displacement: current candle must be strong bullish
  if (c0.close <= c0.open) return null;
  if (!isDisplacementCandle(c0, atr, assetType, asset)) return null;
  // 3. Must create a FVG (imbalance): gap between c2.high and c0.low
  const hasFVG = c0.low > c2.high && (c0.low - c2.high) > atr * 0.06;
  if (!hasFVG) return null;
  if (assetType === 'crypto') {
    if (!isHighVolume(candles, idx - 1, 1.1)) return null;
    if (!isHighVolume(candles, idx, 1.2)) return null;
  }

  // Return zone info for ZoneTracker
  return {
    type: 'BullOB', dir: 'BUY',
    high: Math.max(c1.open, c1.close),
    low:  Math.min(c1.open, c1.close),
    fvgHigh: c0.low, fvgLow: c2.high,
    limitEntry: (Math.max(c1.open,c1.close) + Math.min(c1.open,c1.close)) / 2
  };
}

function isBearOB_v6(candles, idx, atr, assetType, asset) {
  if (idx < 3) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  if (c1.close <= c1.open) return null;
  if (c0.close >= c0.open) return null;
  if (!isDisplacementCandle(c0, atr, assetType, asset)) return null;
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
    limitEntry: (Math.max(c1.open,c1.close) + Math.min(c1.open,c1.close)) / 2
  };
}

// ─── V6 FVG (must have displacement) ─────────────────────────────────────────
function isBullFVG_v6(candles, idx, atr, assetType, asset) {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  const gapSize = c0.low - c2.high;
  if (gapSize <= atr * 0.2) return null;
  // Displacement: middle candle (c1) must be strong bullish
  if (!isDisplacementCandle(c1, atr, assetType, asset) || c1.close <= c1.open) return null;
  return { type: 'BullFVG', dir: 'BUY', high: c0.low, low: c2.high, limitEntry: (c0.low + c2.high) / 2 };
}

function isBearFVG_v6(candles, idx, atr, assetType, asset) {
  if (idx < 2) return null;
  const c0 = candles[idx], c1 = candles[idx-1], c2 = candles[idx-2];
  const gapSize = c2.low - c0.high;
  if (gapSize <= atr * 0.2) return null;
  if (!isDisplacementCandle(c1, atr, assetType, asset) || c1.close >= c1.open) return null;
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

// ─── Main v6 scan ─────────────────────────────────────────────────────────────
function scanV6(candles, assetClass = 'prop', minGrade = 'A', swings, zones, asset = '', h1Candles = []) {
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

  // HTF bias (#1) — use real H4 aggregation from H1 when available
  const htfBias = getHTFBias(candles, endIdx, h1Candles);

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
    if (assetClass !== 'crypto' && !isInKillZone_v6(c0, assetClass, asset)) continue;

    const fired = [];
    let dir = null;
    let limitEntry = null;
    let isChoCH = false;

    // ── #2 Proper OB detection ────────────────────────────────────
    const bullOB = isBullOB_v6(candles, i, atr, assetClass, asset);
    if (bullOB) {
      fired.push('Bull Order Block ⬡');
      dir = 'BUY';
      limitEntry = bullOB.limitEntry;
      zones.add('BullOB', 'BUY', bullOB.high, bullOB.low, i);
    }
    const bearOB = isBearOB_v6(candles, i, atr, assetClass, asset);
    if (bearOB) {
      fired.push('Bear Order Block ⬡');
      if (!dir) { dir = 'SELL'; limitEntry = bearOB.limitEntry; }
      zones.add('BearOB', 'SELL', bearOB.high, bearOB.low, i);
    }

    // ── #2 Proper FVG ─────────────────────────────────────────────
    const bullFVG = isBullFVG_v6(candles, i, atr, assetClass, asset);
    if (bullFVG) {
      fired.push('Bull FVG ⬡');
      if (!dir) { dir = 'BUY'; limitEntry = bullFVG.limitEntry; }
      zones.add('BullFVG', 'BUY', bullFVG.high, bullFVG.low, i);
    }
    const bearFVG = isBearFVG_v6(candles, i, atr, assetClass, asset);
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
      fired, trendAligned, isInKillZone_v6(c0, assetClass, asset),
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
      htfBias, killZone: getKillZoneName_v6(c0, assetClass, asset),
      inPremiumDiscount, activeZoneNear,
      version: 'v6'
    });
    break;
  }
  return signals;
}

module.exports = {
  scanV6, SwingTracker, ZoneTracker, isInKillZone_v6, getHTFBias,
  getAssetCategory, getDisplacementThreshold,
};
