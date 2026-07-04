/**
 * engine_v9f.js — fork of engine_v9.js for the "truth pass" (Task 2).
 *
 * This is a fork, not a redesign: engine_v9.js itself is READ-ONLY and must
 * never be edited; the fix below lives only in this file. All of v9's other
 * known quirks (dead regime gate, mislabeled failCounts, etc.) are preserved
 * exactly as in engine_v9.js — they affect diagnostics, not signal honesty.
 *
 * Change vs. engine_v9.js (exactly one, localized to scanV9's volume-profile
 * call):
 *   Closed-bar volume profile — `scanV9` treats `idx = candles.length - 2` as
 *   the signal bar (the last CLOSED bar; `candles[candles.length - 1]`, i.e.
 *   `idx + 1`, is the still-forming/next bar present in the window only for
 *   fill simulation downstream, same convention as v6/v6f). Every other
 *   indicator in this file is correctly bounded at `idx` (calcATR, calcEMA,
 *   calculateADX, detectSwingStructure, classifyRegime, detectWyckoff,
 *   detectImbalances, getHTFBias all slice up to `idx + 1` exclusive-of-
 *   future). The one exception was `calculateVolumeProfile(candles,
 *   vpLookback, 150)`, called with the FULL window; internally it does
 *   `candles.slice(-lookback)`, which slices from the end of the *whole*
 *   array — i.e. it includes bar `idx + 1`, one bar of data the signal bar
 *   could not have known about. That bar's high/low/volume could shift the
 *   POC/VAH/VAL used to gate and price BUY/SELL range-reversion entries.
 *   Fixed by passing `candles.slice(0, idx + 1)` instead of `candles`, so
 *   `.slice(-lookback)` inside `calculateVolumeProfile` anchors at `idx`,
 *   matching every other indicator in the file.
 *
 * Original engine_v9.js header (kept for provenance):
 * engine_v9.js — PatternScout v9
 * Hybrid Volume Profile + Regime Filter system.
 *
 * Keeps: kill zones, HTF bias, premium/discount.
 * Replaces: OB/FVG scoring stack with volume profile + regime + binary gates.
 */

'use strict';

const { calcATR, calcEMA } = require('./engine_v4');

const KILL_ZONES_V9 = {
  indices: [
    { start: 13.5, end: 16 },
    { start: 17.5, end: 20 },
  ],
  metals: [
    { start: 5, end: 10.5 },
    { start: 12, end: 17 },
    { start: 18.5, end: 21 },
  ],
  forex: [
    { start: 0, end: 3 },
    { start: 6.5, end: 10.5 },
    { start: 12, end: 15.5 },
    { start: 16.5, end: 19 },
  ],
  block: [{ start: 15.5, end: 16.5 }],
};

function getAssetCategoryV9(asset) {
  if (['ES', 'NQ', 'DAX', 'UK100'].includes(asset)) return 'indices';
  if (['XAUUSD', 'XAGUSD'].includes(asset)) return 'metals';
  if (['SOLUSDT', 'ETHUSDT', 'BTCUSD', 'WIFUSDT', 'JUPUSDT'].includes(asset)) return 'crypto';
  return 'forex';
}

function isInKillZoneV9(candle, assetType, asset) {
  if (assetType === 'crypto') return true;
  const hour = candle.hour !== undefined ? candle.hour : 12;
  const minute = candle.minute || 0;
  const time = hour + minute / 60;

  for (const blocked of KILL_ZONES_V9.block) {
    if (time >= blocked.start && time < blocked.end) return false;
  }

  const category = getAssetCategoryV9(asset);
  const zones = KILL_ZONES_V9[category] || KILL_ZONES_V9.forex;
  return zones.some(zone => time >= zone.start && time < zone.end);
}

function getHTFBias(candles, idx, h1Candles = []) {
  const currentTime = candles[idx]?.time;
  const alignedH1 = currentTime ? h1Candles.filter(c => c.time <= currentTime) : h1Candles;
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
    if (h4.length < 10) return 'range';
    const closes = h4.map(c => c.close);
    const ema20 = calcEMA(closes, Math.min(20, closes.length));
    const ema50 = calcEMA(closes, Math.min(50, closes.length));
    const last = closes[closes.length - 1];
    if (ema20 > ema50 * 1.002 && last > ema20) return 'bull';
    if (ema20 < ema50 * 0.998 && last < ema20) return 'bear';
    return 'range';
  }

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
  if (h4.length < 10) return 'range';
  const closes = h4.map(c => c.close);
  const ema20 = calcEMA(closes, Math.min(20, closes.length));
  const ema50 = calcEMA(closes, Math.min(50, closes.length));
  const last = closes[closes.length - 1];
  if (ema20 > ema50 * 1.002 && last > ema20) return 'bull';
  if (ema20 < ema50 * 0.998 && last < ema20) return 'bear';
  return 'range';
}

function calculateVolumeProfile(candles, lookback = 100, nBins = 100) {
  if (candles.length < lookback) return null;
  const slice = candles.slice(-lookback);
  const low = Math.min(...slice.map(c => c.low));
  const high = Math.max(...slice.map(c => c.high));
  if (!(high > low)) return null;

  const binSize = (high - low) / nBins;
  const bins = new Array(nBins).fill(0);

  for (const c of slice) {
    const vol = c.volume || 1000;
    const cLow = Math.max(c.low, low);
    const cHigh = Math.min(c.high, high);
    let binFrom = Math.floor((cLow - low) / binSize);
    let binTo = Math.ceil((cHigh - low) / binSize);
    binFrom = Math.max(0, Math.min(nBins - 1, binFrom));
    binTo = Math.max(binFrom + 1, Math.min(nBins, binTo));
    const spread = Math.max(binTo - binFrom, 1);
    const volPerBin = vol / spread;
    for (let b = binFrom; b < binTo && b < nBins; b++) bins[b] += volPerBin;
  }

  const pocBin = bins.indexOf(Math.max(...bins));
  const pocPrice = low + (pocBin + 0.5) * binSize;
  const totalVol = bins.reduce((s, v) => s + v, 0);
  const targetVol = totalVol * 0.7;
  let vaVol = bins[pocBin];
  let vaLow = pocBin;
  let vaHigh = pocBin;

  while (vaVol < targetVol) {
    const up = vaHigh + 1 < nBins ? bins[vaHigh + 1] : -1;
    const down = vaLow - 1 >= 0 ? bins[vaLow - 1] : -1;
    if (up <= 0 && down <= 0) break;
    if (up >= down) {
      vaHigh++;
      vaVol += bins[vaHigh];
    } else {
      vaLow--;
      vaVol += bins[vaLow];
    }
  }

  return {
    poc: pocPrice,
    vah: low + (vaHigh + 1) * binSize,
    val: low + vaLow * binSize,
    high,
    low,
    bins,
    binSize,
    profileLow: low,
  };
}

function calculateADX(candles, period, idx) {
  if (idx < period * 2) return 20;
  const slice = candles.slice(idx - period * 2, idx + 1);
  const trs = [];
  const pdms = [];
  const ndms = [];

  for (let i = 1; i < slice.length; i++) {
    const c = slice[i];
    const p = slice[i - 1];
    const upMove = c.high - p.high;
    const downMove = p.low - c.low;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    trs.push(tr);
    pdms.push(upMove > downMove && upMove > 0 ? upMove : 0);
    ndms.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  const smooth = arr => {
    let s = arr.slice(0, period).reduce((a, b) => a + b, 0);
    const out = [s];
    for (let i = period; i < arr.length; i++) {
      s = s - s / period + arr[i];
      out.push(s);
    }
    return out;
  };

  const sTR = smooth(trs);
  const sPDM = smooth(pdms);
  const sNDM = smooth(ndms);
  const dxArr = [];
  for (let i = 0; i < sTR.length; i++) {
    if (sTR[i] === 0) {
      dxArr.push(0);
      continue;
    }
    const pdi = (sPDM[i] / sTR[i]) * 100;
    const ndi = (sNDM[i] / sTR[i]) * 100;
    const diff = Math.abs(pdi - ndi);
    const sum = pdi + ndi;
    dxArr.push(sum === 0 ? 0 : (diff / sum) * 100);
  }
  return dxArr.slice(-period).reduce((a, b) => a + b, 0) / period;
}

function detectSwingStructure(candles, idx, lookback = 20) {
  const slice = candles.slice(Math.max(0, idx - lookback), idx + 1);
  if (slice.length < 4) return 'neutral';
  const swingHighs = [];
  const swingLows = [];

  for (let i = 1; i < slice.length - 1; i++) {
    if (slice[i].high > slice[i - 1].high && slice[i].high > slice[i + 1].high) swingHighs.push(slice[i].high);
    if (slice[i].low < slice[i - 1].low && slice[i].low < slice[i + 1].low) swingLows.push(slice[i].low);
  }

  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const uptrend = swingHighs.at(-1) > swingHighs.at(-2) && swingLows.at(-1) > swingLows.at(-2);
    const downtrend = swingHighs.at(-1) < swingHighs.at(-2) && swingLows.at(-1) < swingLows.at(-2);
    if (uptrend) return 'uptrend';
    if (downtrend) return 'downtrend';
  }
  return 'mixed';
}

function classifyRegime(candles, idx, lookback = 30, asset = '') {
  const adx = calculateADX(candles, 14, idx);
  const structure = detectSwingStructure(candles, idx, lookback);

  const thresholds = (() => {
    const cryptoAssets = ['SOLUSDT', 'ETHUSDT', 'BTCUSD', 'WIFUSDT', 'JUPUSDT'];
    const indexAssets = ['ES', 'NQ', 'DAX', 'UK100'];
    if (cryptoAssets.includes(asset)) return { trending: 18, ranging: 13 };
    if (indexAssets.includes(asset)) return { trending: 25, ranging: 18 };
    return { trending: 20, ranging: 15 };
  })();

  if (adx > thresholds.trending && (structure === 'uptrend' || structure === 'downtrend')) {
    return { regime: 'trending', adx, structure };
  }
  if (adx < thresholds.ranging) {
    return { regime: 'ranging', adx, structure };
  }
  return { regime: 'transition', adx, structure };
}

function detectWyckoff(candles, idx, lookback = 100) {
  if (idx < lookback) return { phase: 'undefined', confidence: 0, note: 'insufficient' };
  const slice = candles.slice(idx - lookback, idx + 1);
  const rangeH = Math.max(...slice.map(c => c.high));
  const rangeL = Math.min(...slice.map(c => c.low));
  const range = rangeH - rangeL;
  if (range === 0) return { phase: 'undefined', confidence: 0, note: 'flat range' };

  const current = candles[idx].close;
  const position = (current - rangeL) / range;
  const vol20 = slice.slice(-20).reduce((s, c) => s + (c.volume || 1000), 0) / 20;
  const vol40 = slice.slice(-40, -20).reduce((s, c) => s + (c.volume || 1000), 0) / 20;
  const volRising = vol20 > vol40 * 1.1;
  const volFalling = vol20 < vol40 * 0.9;
  const rising = candles[idx].close > candles[Math.max(0, idx - 10)].close;
  const falling = candles[idx].close < candles[Math.max(0, idx - 10)].close;
  const structure = detectSwingStructure(candles, idx, 30);

  if (position < 0.25 && volFalling && !falling) {
    return { phase: 'accumulation', confidence: 80, note: 'Price at lows, volume drying up' };
  }
  if (position > 0.75 && volFalling && !rising) {
    return { phase: 'distribution', confidence: 80, note: 'Price at highs, volume drying up' };
  }
  if (position > 0.5 && rising && structure === 'uptrend' && volRising) {
    return { phase: 'markup', confidence: 75, note: 'Bullish markup' };
  }
  if (position < 0.5 && falling && structure === 'downtrend' && volRising) {
    return { phase: 'markdown', confidence: 75, note: 'Bearish markdown' };
  }
  return { phase: 'undefined', confidence: 40, note: 'No clear Wyckoff structure' };
}

function detectImbalances(candles, idx, atr) {
  const imbalances = [];
  const lookback = Math.min(20, idx);

  for (let i = idx - lookback; i <= idx - 2; i++) {
    if (i < 0 || i + 2 >= candles.length) continue;
    const c0 = candles[i];
    const c2 = candles[i + 2];

    if (c0.low > c2.high && (c0.low - c2.high) > atr * 0.5) {
      imbalances.push({ dir: 'BUY', high: c0.low, low: c2.high, mid: (c0.low + c2.high) / 2, age: idx - i, filled: false });
    }
    if (c2.low > c0.high && (c2.low - c0.high) > atr * 0.5) {
      imbalances.push({ dir: 'SELL', high: c2.low, low: c0.high, mid: (c2.low + c0.high) / 2, age: idx - i, filled: false });
    }
  }

  for (const imb of imbalances) {
    const start = Math.max(0, idx - imb.age);
    const recent = candles.slice(start, idx + 1);
    const recentLow = Math.min(...recent.map(c => c.low));
    const recentHigh = Math.max(...recent.map(c => c.high));
    if (imb.dir === 'BUY' && recentLow <= imb.mid) imb.filled = true;
    if (imb.dir === 'SELL' && recentHigh >= imb.mid) imb.filled = true;
  }

  return imbalances.filter(imb => !imb.filled);
}

function checkAllConditions({ dir, htfBias, inKillZone, regime, structure, profile, imbalances, currentPrice, atr, swings, assetType, wyckoff }) {
  const conds = {};
  conds.htfBias = (() => {
    if (assetType === 'crypto') {
      return htfBias !== (dir === 'BUY' ? 'bear' : 'bull');
    }
    if (regime === 'ranging') {
      return true;
    }
    return htfBias === (dir === 'BUY' ? 'bull' : 'bear') || htfBias === 'range';
  })();
  conds.killZone = inKillZone;
  conds.regime = regime !== 'transition';

  if (profile) {
    const tol = assetType === 'crypto' ? 1.2 : 0.6;
    const nearPOC = Math.abs(currentPrice - profile.poc) <= atr * tol;
    const nearVAL = dir === 'BUY' && Math.abs(currentPrice - profile.val) <= atr * (tol + 0.3);
    const nearVAH = dir === 'SELL' && Math.abs(currentPrice - profile.vah) <= atr * (tol + 0.3);
    const inDisc = dir === 'BUY' && currentPrice < profile.val + atr * 0.5;
    const inPrem = dir === 'SELL' && currentPrice > profile.vah - atr * 0.5;
    conds.atValue = nearPOC || nearVAL || nearVAH || inDisc || inPrem;
  } else {
    conds.atValue = (dir === 'BUY' && swings.isDiscount(currentPrice)) || (dir === 'SELL' && swings.isPremium(currentPrice));
  }

  const nearImbalance = imbalances.some(imb => imb.dir === dir && Math.abs(currentPrice - imb.mid) <= atr * 1.0);
  const wyckoffConfirm = (dir === 'BUY' && wyckoff.phase === 'accumulation') || (dir === 'SELL' && wyckoff.phase === 'distribution');
  conds.imbalance = nearImbalance || wyckoffConfirm;

  const failed = Object.entries(conds).find(([, ok]) => !ok);
  return {
    pass: !failed,
    conditions: conds,
    failedAt: failed ? failed[0] : null,
    regimeMode: regime === 'ranging' ? 'rangeReversion' : 'trendFollowing',
    structure,
  };
}

function initV9Stats(zones) {
  if (!zones.v9Stats) {
    zones.v9Stats = {
      totalBars: 0,
      regimeBars: { trending: 0, ranging: 0, transition: 0 },
      failCounts: { htfBias: 0, killZone: 0, regime: 0, atValue: 0, imbalance: 0 },
      signalModes: { trendFollowing: 0, rangeReversion: 0 },
      wyckoffSignals: 0,
      totalSignals: 0,
    };
  }
  return zones.v9Stats;
}

function pushV9Debug(zones, entry) {
  if (!zones.v9Debug) zones.v9Debug = [];
  zones.v9Debug.push(entry);
  if (zones.v9Debug.length > 200) zones.v9Debug.shift();
}

function scanV9(candles, assetClass, minGrade, swings, zones, asset, h1Candles = []) {
  const signals = [];
  if (candles.length < 120) return signals;

  const idx = candles.length - 2;
  const c = candles[idx];
  const atr = calcATR(candles, 14, idx);
  if (!(atr > 0)) return signals;

  const stats = initV9Stats(zones);
  stats.totalBars++;

  swings.update(candles, idx);

  const { regime, adx, structure } = classifyRegime(candles, idx, 30, asset);
  stats.regimeBars[regime] = (stats.regimeBars[regime] || 0) + 1;
  if (regime === 'transition') {
    stats.failCounts.regime++;
    pushV9Debug(zones, {
      bar: idx,
      time: c.time,
      close: c.close,
      regime,
      adx: +adx.toFixed(2),
      structure,
      htfBias: 'n/a',
      inKillZone: null,
      directions: [],
      failedAt: 'regime',
    });
    return signals;
  }

  const htfBias = getHTFBias(candles, idx, h1Candles);
  const inKillZone = isInKillZoneV9(c, assetClass, asset);
  const skipKillZone = assetClass === 'crypto';
  if (!skipKillZone && !inKillZone) {
    stats.failCounts.killZone++;
    pushV9Debug(zones, {
      bar: idx,
      time: c.time,
      close: c.close,
      regime,
      adx: +adx.toFixed(2),
      structure,
      htfBias,
      inKillZone,
      directions: [],
      failedAt: 'killZone',
    });
    return signals;
  }

  const vpLookback = (() => {
    const cryptoAssets = ['SOLUSDT', 'ETHUSDT', 'BTCUSD', 'WIFUSDT', 'JUPUSDT'];
    const indexAssets = ['ES', 'NQ'];
    if (cryptoAssets.includes(asset)) return 288;
    if (indexAssets.includes(asset)) return 78;
    return 120;
  })();
  // Fork fix (Task 2): only bars <= idx (the signal bar) may contribute —
  // `candles` still contains idx+1 (next/forming bar, kept for downstream
  // fill simulation), so slice it off before the profile's internal
  // `.slice(-lookback)` anchors at the array end.
  const profile = calculateVolumeProfile(candles.slice(0, idx + 1), vpLookback, 150);
  const imbalances = detectImbalances(candles, idx, atr);
  const wyckoff = detectWyckoff(candles, idx, 100);

  const directions = [];
  if (regime === 'trending') {
    if (htfBias === 'bull' || htfBias === 'range') {
      if (swings.isDiscount(c.close) && structure !== 'downtrend') directions.push('BUY');
    }
    if (htfBias === 'bear' || htfBias === 'range') {
      if (swings.isPremium(c.close) && structure !== 'uptrend') directions.push('SELL');
    }
    if (!directions.length) stats.failCounts.atValue++;
  } else if (regime === 'ranging' && profile) {
    if (c.close <= profile.val + atr * 0.5) directions.push('BUY');
    if (c.close >= profile.vah - atr * 0.5) directions.push('SELL');
    if (!directions.length) stats.failCounts.atValue++;
  } else if (!profile) {
    stats.failCounts.atValue++;
  }

  if (!directions.length) {
    pushV9Debug(zones, {
      bar: idx,
      time: c.time,
      close: c.close,
      regime,
      adx: +adx.toFixed(2),
      structure,
      htfBias,
      inKillZone,
      directions: [],
      failedAt: 'directions',
    });
  }

  for (const dir of directions) {
    const check = checkAllConditions({
      dir,
      htfBias,
      inKillZone,
      regime,
      structure,
      profile,
      imbalances,
      currentPrice: c.close,
      atr,
      swings,
      assetType: assetClass,
      wyckoff,
    });

    if (!check.pass) {
      if (check.failedAt && stats.failCounts[check.failedAt] !== undefined) stats.failCounts[check.failedAt]++;
      pushV9Debug(zones, {
        bar: idx,
        time: c.time,
        close: c.close,
        regime,
        adx: +adx.toFixed(2),
        structure,
        htfBias,
        inKillZone,
        directions: [dir],
        failedAt: check.failedAt,
        conditions: check.conditions,
      });
      continue;
    }

    let entry;
    let sl;
    let tp1;
    let tp2;
    let tp3;

    if (check.regimeMode === 'rangeReversion' && profile) {
      entry = c.close;
      sl = dir === 'BUY' ? profile.val - atr * 0.5 : profile.vah + atr * 0.5;

      const riskPreview = Math.abs(entry - sl);
      const pocDist = Math.abs(entry - profile.poc);
      const rr = riskPreview > 0 ? pocDist / riskPreview : 0;
      if (rr > 3.0 || rr < 0.8) continue;

      tp1 = profile.poc;
      tp2 = profile.poc;
      tp3 = dir === 'BUY'
        ? profile.poc + (profile.poc - entry) * 0.15
        : profile.poc - (entry - profile.poc) * 0.15;
    } else {
      entry = c.close;
      sl = dir === 'BUY'
        ? Math.min(...candles.slice(Math.max(0, idx - 3), idx + 1).map(x => x.low)) - atr * 0.1
        : Math.max(...candles.slice(Math.max(0, idx - 3), idx + 1).map(x => x.high)) + atr * 0.1;
      const riskPreview = Math.abs(entry - sl);
      tp1 = dir === 'BUY' ? entry + riskPreview : entry - riskPreview;
      tp2 = dir === 'BUY' ? entry + riskPreview * 1.5 : entry - riskPreview * 1.5;
      tp3 = dir === 'BUY' ? entry + riskPreview * 2 : entry - riskPreview * 2;
    }

    const risk = Math.abs(entry - sl);
    if (risk <= 0 || risk / entry > 0.15) continue;

    stats.totalSignals++;
    stats.signalModes[check.regimeMode]++;
    if (wyckoff.phase !== 'undefined') stats.wyckoffSignals++;

    signals.push({
      dir,
      entry,
      sl,
      tp1,
      tp2,
      tp3,
      risk,
      grade: 'A',
      score: 100,
      patterns: [`RegimeMode:${check.regimeMode}`, `Wyckoff:${wyckoff.phase}`, `ADX:${adx.toFixed(0)}`],
      bar: idx,
      regime,
      adx,
      wyckoffPhase: wyckoff.phase,
      htfBias,
      conditions: check.conditions,
      regimeMode: check.regimeMode,
      profilePOC: profile?.poc,
      version: 'v9',
    });
    pushV9Debug(zones, {
      bar: idx,
      time: c.time,
      close: c.close,
      regime,
      adx: +adx.toFixed(2),
      structure,
      htfBias,
      inKillZone,
      directions: [dir],
      failedAt: null,
      conditions: check.conditions,
      signal: true,
    });
    break;
  }

  return signals;
}

module.exports = {
  scanV9,
  calculateVolumeProfile,
  classifyRegime,
  detectWyckoff,
  detectImbalances,
  checkAllConditions,
  calculateADX,
};
