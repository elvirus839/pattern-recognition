/**
 * engine_v8.js — PatternScout v8 (Zone -> Entry architecture)
 *
 * v8 keeps structural edge on M5 via v6 logic, then refines execution on M1.
 * DO NOT modify v4/v5/v6/v7 engines; v8 composes v6.
 */

'use strict';

const { scanV6 } = require('./engine_v6');

function calcATR1m(candles, idx, period = 14) {
  if (!candles.length) return 0;
  const end = Math.max(0, Math.min(idx, candles.length - 1));
  const start = Math.max(0, end - period + 1);
  let sum = 0;
  let count = 0;
  for (let i = start; i <= end; i++) {
    sum += Math.max(0, candles[i].high - candles[i].low);
    count++;
  }
  return count ? sum / count : 0;
}

function detect1mEntryTrigger(c1m, c1mPrev, atr1m, dir) {
  if (!c1m || !c1mPrev) return null;

  const body = Math.abs(c1m.close - c1m.open);
  const range = Math.max(0, c1m.high - c1m.low);
  const isBull = c1m.close > c1m.open;
  const isBear = c1m.close < c1m.open;

  if (dir === 'BUY') {
    if (c1mPrev.close < c1mPrev.open && isBull
      && c1m.close > c1mPrev.open && body > atr1m * 0.4) {
      return { name: '1m Bull Engulf', confidence: 85 };
    }

    const lowWick = Math.min(c1m.open, c1m.close) - c1m.low;
    const upWick = c1m.high - Math.max(c1m.open, c1m.close);
    if (body > 0 && lowWick >= body * 1.8 && upWick < body * 0.4) {
      return { name: '1m Hammer', confidence: 75 };
    }

    if (isBull && range > 0 && (body / range) > 0.75 && body > atr1m * 0.5) {
      return { name: '1m Bull Push', confidence: 70 };
    }
  }

  if (dir === 'SELL') {
    if (c1mPrev.close > c1mPrev.open && isBear
      && c1m.close < c1mPrev.open && body > atr1m * 0.4) {
      return { name: '1m Bear Engulf', confidence: 85 };
    }

    const upWick = c1m.high - Math.max(c1m.open, c1m.close);
    const lowWick = Math.min(c1m.open, c1m.close) - c1m.low;
    if (body > 0 && upWick >= body * 1.8 && lowWick < body * 0.4) {
      return { name: '1m Shooting Star', confidence: 75 };
    }

    if (isBear && range > 0 && (body / range) > 0.75 && body > atr1m * 0.5) {
      return { name: '1m Bear Push', confidence: 70 };
    }
  }

  return null;
}

function deriveZoneFromSignal(signal, m5Candles) {
  const i = signal.bar;
  if (i < 2 || i >= m5Candles.length) return null;

  const c0 = m5Candles[i];
  const c1 = m5Candles[i - 1];
  const c2 = m5Candles[i - 2];
  const pats = signal.patterns || [];

  if (signal.dir === 'BUY') {
    if (pats.some(p => p.includes('Order Block'))) {
      const zoneHigh = Math.max(c1.open, c1.close);
      const zoneLow = Math.min(c1.open, c1.close);
      return { zoneHigh, zoneLow, zoneMid: (zoneHigh + zoneLow) / 2, pattern: 'M5 Bull OB' };
    }
    if (pats.some(p => p.includes('FVG'))) {
      const zoneHigh = c0.low;
      const zoneLow = c2.high;
      return { zoneHigh, zoneLow, zoneMid: (zoneHigh + zoneLow) / 2, pattern: 'M5 Bull FVG' };
    }
  } else {
    if (pats.some(p => p.includes('Order Block'))) {
      const zoneHigh = Math.max(c1.open, c1.close);
      const zoneLow = Math.min(c1.open, c1.close);
      return { zoneHigh, zoneLow, zoneMid: (zoneHigh + zoneLow) / 2, pattern: 'M5 Bear OB' };
    }
    if (pats.some(p => p.includes('FVG'))) {
      const zoneHigh = c2.low;
      const zoneLow = c0.high;
      return { zoneHigh, zoneLow, zoneMid: (zoneHigh + zoneLow) / 2, pattern: 'M5 Bear FVG' };
    }
  }

  return null;
}

function detectM5Zones(m5Candles, assetClass, minGrade, swings, zones, asset, h1Candles = []) {
  if (!zones.v8ActiveZones) zones.v8ActiveZones = [];
  const activeZones = zones.v8ActiveZones;

  const currentBar = m5Candles.length - 2;
  const kept = activeZones.filter(z => z.active && (currentBar - z.createdBar) <= z.expiresAfter);
  zones.v8ActiveZones = kept;

  const sigs = scanV6(m5Candles, assetClass, minGrade, swings, zones, asset, h1Candles);
  if (!sigs.length) return zones.v8ActiveZones;

  const sig = sigs[0];
  if (!(sig.grade === 'A' || sig.grade === 'A+')) return zones.v8ActiveZones;

  const zoneInfo = deriveZoneFromSignal(sig, m5Candles);
  if (!zoneInfo) return zones.v8ActiveZones;

  const exists = zones.v8ActiveZones.some(z =>
    z.active && z.createdBar === sig.bar && z.dir === sig.dir
    && Math.abs(z.zoneMid - zoneInfo.zoneMid) < (sig.risk * 0.2)
  );
  if (exists) return zones.v8ActiveZones;

  zones.v8ActiveZones.push({
    dir: sig.dir,
    zoneHigh: Math.max(zoneInfo.zoneHigh, zoneInfo.zoneLow),
    zoneLow: Math.min(zoneInfo.zoneHigh, zoneInfo.zoneLow),
    zoneMid: zoneInfo.zoneMid,
    m5Entry: sig.entry,
    m5SL: sig.sl,
    m5TP1: sig.tp1,
    m5TP3: sig.tp3,
    grade: sig.grade,
    pattern: zoneInfo.pattern,
    createdBar: sig.bar,
    expiresAfter: 12,
    active: true,
  });

  return zones.v8ActiveZones;
}

function scanV8(m5Candles, m1Candles, assetClass, minGrade, swings, zones, asset, h1Candles = []) {
  const signals = [];
  if (!m5Candles.length || !m1Candles.length) return signals;

  const m5Zones = detectM5Zones(m5Candles, assetClass, minGrade, swings, zones, asset, h1Candles);
  if (!m5Zones.length) return signals;

  for (const zone of m5Zones) {
    if (!zone.active) continue;

    const zoneCreated = m5Candles[zone.createdBar];
    if (!zoneCreated) continue;

    const relevantM1 = m1Candles.filter(c => c.time >= zoneCreated.time);
    if (relevantM1.length < 3) continue;

    for (let i = 1; i < relevantM1.length; i++) {
      const c = relevantM1[i];
      const cp = relevantM1[i - 1];
      const globalIdx = m1Candles.findIndex(x => x.time === c.time);
      if (globalIdx < 1) continue;

      const atr1m = calcATR1m(m1Candles, globalIdx, 14) || Math.max(1e-9, zone.zoneHigh - zone.zoneLow);
      const inMidBand = Math.abs(c.close - zone.zoneMid) <= atr1m * 0.5;
      const inZone = zone.dir === 'BUY'
        ? (c.low <= zone.zoneHigh && c.low >= zone.zoneLow - (zone.zoneHigh - zone.zoneLow) * 0.3)
        : (c.high >= zone.zoneLow && c.high <= zone.zoneHigh + (zone.zoneHigh - zone.zoneLow) * 0.3);

      if (!inZone || !inMidBand) continue;

      const trigger = detect1mEntryTrigger(c, cp, atr1m, zone.dir);
      if (!trigger) continue;

      const entry = c.close;
      const sl = zone.dir === 'BUY' ? (zone.m5SL - atr1m * 0.05) : (zone.m5SL + atr1m * 0.05);
      const risk = Math.abs(entry - sl);
      if (risk <= 0 || risk / entry > 0.15) continue;

      signals.push({
        dir: zone.dir,
        entry,
        sl,
        risk,
        tp1: zone.dir === 'BUY' ? entry + risk : entry - risk,
        tp2: zone.dir === 'BUY' ? entry + risk * 1.5 : entry - risk * 1.5,
        tp3: zone.dir === 'BUY' ? entry + risk * 2 : entry - risk * 2,
        grade: zone.grade,
        score: trigger.confidence,
        patterns: [zone.pattern, trigger.name],
        bar: globalIdx,
        time: c.time,
        is1mEntry: true,
        zonePattern: zone.pattern,
        triggerPattern: trigger.name,
        m5ZoneMid: zone.zoneMid,
        version: 'v8',
      });

      zone.active = false;
      break;
    }

    if (signals.length) break;
  }

  return signals;
}

module.exports = {
  scanV8,
  detectM5Zones,
  detect1mEntryTrigger,
};
