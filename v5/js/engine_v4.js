/**
 * engine_v4.js — PatternScout v4 Signal Engine (Baseline)
 * Faithful port of current patterns.js + Signals.mqh logic for backtest comparison.
 *
 * Weaknesses (intentionally preserved for honest before/after):
 *   - Single timeframe only
 *   - Simplified OB = just engulfing, no displacement requirement
 *   - FVG = gap only, no displacement/zone context
 *   - Additive confluence scoring (no spatial check)
 *   - Market order entry at bar close
 *   - Broad session windows, not kill zones
 *   - No premium/discount gating
 *   - No zone invalidation tracking
 *   - No volume filter
 *   - No HTF bias
 */

'use strict';

// ─── EMA ─────────────────────────────────────────────────────────────────────
function calcEMA(closes, period) {
  if (closes.length < period) return closes[closes.length - 1];
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
  return ema;
}

function calcATR(candles, period, idx) {
  if (idx < period) return (candles[idx].high - candles[idx].low);
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - (candles[i-1]?.close || candles[i].open)),
      Math.abs(candles[i].low  - (candles[i-1]?.close || candles[i].open))
    );
    sum += tr;
  }
  return sum / period;
}

// ─── Candle helpers ───────────────────────────────────────────────────────────
const body  = c => Math.abs(c.close - c.open);
const isBull = c => c.close > c.open;
const isBear = c => c.close < c.open;
const wick_up   = c => c.high - Math.max(c.open, c.close);
const wick_down = c => Math.min(c.open, c.close) - c.low;
const range = c => c.high - c.low;

// ─── Grade mapping ────────────────────────────────────────────────────────────
function scoreToGrade(score) {
  if (score >= 45) return 'A+';
  if (score >= 32) return 'A';
  if (score >= 22) return 'B';
  if (score >= 12) return 'C';
  return 'D';
}

// ─── Pattern detectors ────────────────────────────────────────────────────────

function isDoji(c, atr)           { return range(c) > atr * 0.3 && body(c) / range(c) < 0.1; }
function isBullEngulf(c0, c1)     { return isBear(c1) && isBull(c0) && c0.open <= c1.close && c0.close >= c1.open && body(c0) > body(c1) * 1.1; }
function isBearEngulf(c0, c1)     { return isBull(c1) && isBear(c0) && c0.open >= c1.close && c0.close <= c1.open && body(c0) > body(c1) * 1.1; }
function isHammer(c, atr)         { return body(c) > 0 && wick_down(c) >= body(c) * 2 && wick_up(c) <= body(c) * 0.5 && range(c) > atr * 0.4; }
function isShootingStar(c, atr)   { return body(c) > 0 && wick_up(c) >= body(c) * 2 && wick_down(c) <= body(c) * 0.5 && range(c) > atr * 0.4; }
function isBullMarubozu(c, atr)   { return isBull(c) && range(c) > 0 && body(c) / range(c) > 0.85 && body(c) > atr * 0.5; }
function isBearMarubozu(c, atr)   { return isBear(c) && range(c) > 0 && body(c) / range(c) > 0.85 && body(c) > atr * 0.5; }
function isMorningStar(c0,c1,c2,atr) { return isBear(c2) && body(c2) > atr*0.5 && body(c1) < atr*0.3 && isBull(c0) && body(c0) > atr*0.5 && c0.close > (c2.open+c2.close)/2; }
function isEveningStar(c0,c1,c2,atr) { return isBull(c2) && body(c2) > atr*0.5 && body(c1) < atr*0.3 && isBear(c0) && body(c0) > atr*0.5 && c0.close < (c2.open+c2.close)/2; }
function is3WhiteSoldiers(c0,c1,c2,atr) { return isBull(c0)&&isBull(c1)&&isBull(c2)&&c0.close>c1.close&&c1.close>c2.close&&body(c0)>atr*0.4&&body(c1)>atr*0.4&&wick_down(c0)<body(c0)*0.3; }
function is3BlackCrows(c0,c1,c2,atr)    { return isBear(c0)&&isBear(c1)&&isBear(c2)&&c0.close<c1.close&&c1.close<c2.close&&body(c0)>atr*0.4&&body(c1)>atr*0.4&&wick_up(c0)<body(c0)*0.3; }
function isTweezerBottom(c0,c1,atr)     { return Math.abs(c0.low - c1.low) < atr*0.05 && isBull(c0); }
function isTweezerTop(c0,c1,atr)        { return Math.abs(c0.high - c1.high) < atr*0.05 && isBear(c0); }
function isInsideBar(c0,c1)             { return c0.high <= c1.high && c0.low >= c1.low; }

// ICT patterns — simplified versions (v4 weaknesses)
function isBullFVG(c0,c1,c2,atr) { return c0.low > c2.high && (c0.low - c2.high) > atr * 0.2; }
function isBearFVG(c0,c1,c2,atr) { return c0.high < c2.low && (c2.low - c0.high) > atr * 0.2; }
// v4: OB = just engulfing (the weakness)
function isBullOB(c0,c1,atr)     { return isBullEngulf(c0,c1) && body(c0) > atr * 0.6; }
function isBearOB(c0,c1,atr)     { return isBearEngulf(c0,c1) && body(c0) > atr * 0.6; }
// v4: BOS = simple rolling high/low break
function isBullBOS(candles, idx, lookback=10) {
  if (idx < lookback) return false;
  let maxH = candles[idx-1].high;
  for (let k = idx-lookback; k < idx; k++) maxH = Math.max(maxH, candles[k].high);
  return candles[idx].high > maxH;
}
function isBearBOS(candles, idx, lookback=10) {
  if (idx < lookback) return false;
  let minL = candles[idx-1].low;
  for (let k = idx-lookback; k < idx; k++) minL = Math.min(minL, candles[k].low);
  return candles[idx].low < minL;
}

// v4 session filter — broad windows
function isActiveSession_v4(c, assetClass) {
  const h = c.hour || 12; // default to midday if no hour
  if (assetClass === 'crypto') return true;
  if (assetClass === 'indices')     return h >= 13 && h <= 16;
  // default: metals/forex
  return (h >= 7 && h <= 10) || (h >= 13 && h <= 16);
}

// ─── Confluence scoring (v4 — additive, no spatial check) ────────────────────
function confluenceScore_v4(patterns, trendAligned, inSession, atr, avgAtr, nearRound) {
  let score = 0;
  let hasICT = false, hasCandlestick = false;
  let hasOB = false, hasFVG = false;

  for (const p of patterns) {
    if (p.includes('Order Block')) { score += 14; hasOB = true; hasICT = true; }
    else if (p.includes('FVG'))    { score += 12; hasFVG = true; hasICT = true; }
    else if (p.includes('BOS'))    { score += 10; hasICT = true; }
    else if (p.includes('Disp'))   { score += 9;  hasICT = true; }
    else if (p.includes('Liq'))    { score += 11; hasICT = true; }
    else if (p.includes('Engulf')) { score += 10; hasCandlestick = true; }
    else if (p.includes('Soldier') || p.includes('Crow')) { score += 12; hasCandlestick = true; }
    else if (p.includes('Star'))   { score += 10; hasCandlestick = true; }
    else if (p.includes('Marubozu')){ score += 8; hasCandlestick = true; }
    else if (p.includes('Hammer') || p.includes('Shooting')) { score += 8; hasCandlestick = true; }
    else if (p.includes('Tweezer')){ score += 7; hasCandlestick = true; }
    else if (p.includes('Doji'))   { score += 4; hasCandlestick = true; }
    else score += 5;
  }
  if (hasICT && hasCandlestick) score += 12;
  if (hasOB && hasFVG)          score += 8;
  if (trendAligned) score += 10;
  if (inSession)    score += 8;
  if (atr > avgAtr * 1.3) score += 4;
  if (nearRound)    score += 6;
  return score;
}

// ─── Main v4 scan ─────────────────────────────────────────────────────────────
function scanV4(candles, assetClass = 'prop', minGrade = 'A') {
  const signals = [];
  const minScore = minGrade === 'A+' ? 45 : minGrade === 'A' ? 32 : 22;

  const closes = candles.map(c => c.close);
  const ema20  = calcEMA(closes, 20);
  const ema50  = calcEMA(closes, 50);
  const uptrend = ema20 > ema50;

  // Average ATR for vol filter
  let sumAtr = 0;
  const lookback = Math.min(20, candles.length - 1);
  for (let i = candles.length - 1 - lookback; i < candles.length - 1; i++)
    sumAtr += calcATR(candles, 14, i);
  const avgAtr = sumAtr / lookback;

  // Scan last 3 closed bars (skip index 0 = current forming)
  for (let i = candles.length - 2; i >= Math.max(1, candles.length - 4); i--) {
    const c0 = candles[i];
    const c1 = candles[i-1] || c0;
    const c2 = candles[i-2] || c1;
    const atr = calcATR(candles, 14, i);

    const fired = [];
    let dir = null;

    // Candlestick patterns
    if (isBullEngulf(c0,c1))           { fired.push('Bull Engulfing'); dir = 'BUY'; }
    if (isBearEngulf(c0,c1))           { fired.push('Bear Engulfing'); dir = dir || 'SELL'; }
    if (isMorningStar(c0,c1,c2,atr))   { fired.push('Morning Star');  dir = 'BUY'; }
    if (isEveningStar(c0,c1,c2,atr))   { fired.push('Evening Star');  dir = dir || 'SELL'; }
    if (isHammer(c0,atr))              { fired.push('Hammer');         dir = dir || 'BUY'; }
    if (isShootingStar(c0,atr))        { fired.push('Shooting Star');  dir = dir || 'SELL'; }
    if (isBullMarubozu(c0,atr))        { fired.push('Bull Marubozu'); dir = dir || 'BUY'; }
    if (isBearMarubozu(c0,atr))        { fired.push('Bear Marubozu'); dir = dir || 'SELL'; }
    if (is3WhiteSoldiers(c0,c1,c2,atr)){ fired.push('3 White Soldiers'); dir = 'BUY'; }
    if (is3BlackCrows(c0,c1,c2,atr))   { fired.push('3 Black Crows');    dir = dir || 'SELL'; }
    if (isTweezerBottom(c0,c1,atr))    { fired.push('Tweezer Bottom');  dir = dir || 'BUY'; }
    if (isTweezerTop(c0,c1,atr))       { fired.push('Tweezer Top');     dir = dir || 'SELL'; }
    if (isDoji(c0,atr))                { fired.push('Doji'); }

    // ICT patterns
    if (i >= 2) {
      if (isBullFVG(c0,c1,c2,atr))    { fired.push('Bull FVG ⬡');       dir = dir || 'BUY'; }
      if (isBearFVG(c0,c1,c2,atr))    { fired.push('Bear FVG ⬡');       dir = dir || 'SELL'; }
      if (isBullOB(c0,c1,atr))        { fired.push('Bull Order Block ⬡'); dir = 'BUY'; }
      if (isBearOB(c0,c1,atr))        { fired.push('Bear Order Block ⬡'); dir = dir || 'SELL'; }
      if (isBullBOS(candles, i))       { fired.push('BOS ⬡'); dir = dir || 'BUY'; }
      if (isBearBOS(candles, i))       { fired.push('BOS ⬡'); dir = dir || 'SELL'; }
    }

    if (!fired.length || !dir) continue;

    // Trend filter (v4: simple EMA20/50)
    if (dir === 'BUY'  && ema20 < ema50) continue;
    if (dir === 'SELL' && ema20 > ema50) continue;

    // v4 session filter
    if (!isActiveSession_v4(c0, assetClass)) continue;

    const trendAligned = (dir === 'BUY') ? uptrend : !uptrend;
    const inSession = isActiveSession_v4(c0, assetClass);
    const nearRound = isNearRound(c0.close);
    const score = confluenceScore_v4(fired, trendAligned, inSession, atr, avgAtr, nearRound);
    const grade = scoreToGrade(score);
    if (score < minScore) continue;

    // v4: entry at close, SL at candle low/high
    const entry = c0.close;
    const slRaw = dir === 'BUY'
      ? Math.min(c0.low, c1.low) - atr * 0.1
      : Math.max(c0.high, c1.high) + atr * 0.1;

    const risk = Math.abs(entry - slRaw);
    if (risk <= 0 || risk / entry > 0.15) continue;

    signals.push({
      dir, entry, sl: slRaw, risk,
      tp1: dir === 'BUY' ? entry + risk : entry - risk,
      tp2: dir === 'BUY' ? entry + risk * 1.5 : entry - risk * 1.5,
      tp3: dir === 'BUY' ? entry + risk * 2   : entry - risk * 2,
      grade, score, patterns: fired, bar: i,
      version: 'v4'
    });
    break; // one signal per scan
  }
  return signals;
}

function isNearRound(price) {
  const step = price > 10000 ? 500 : price > 1000 ? 100 : price > 100 ? 10 : price > 10 ? 1 : 0.1;
  return Math.abs(price % step) / step < 0.05 || Math.abs(price % step - step) / step < 0.05;
}

module.exports = { scanV4, calcATR, calcEMA, scoreToGrade, isNearRound };
