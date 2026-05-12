/**
 * Signals_v9.mqh — PatternScout v9 regime + volume profile scaffold for MT5
 */

#ifndef SIGNALS_V9_MQH
#define SIGNALS_V9_MQH

#include "Signals_v6.mqh"

struct VolumeProfile_v9 {
  double poc;
  double vah;
  double val;
  double high;
  double low;
};

VolumeProfile_v9 CalculateVolumeProfile_v9(const string sym, ENUM_TIMEFRAMES tf, int lookback = 96, int nBins = 100) {
  VolumeProfile_v9 vp;
  vp.poc = 0; vp.vah = 0; vp.val = 0; vp.high = 0; vp.low = 0;

  double highs[];
  double lows[];
  long volumes[];
  ArraySetAsSeries(highs, true);
  ArraySetAsSeries(lows, true);
  ArraySetAsSeries(volumes, true);

  if (CopyHigh(sym, tf, 1, lookback, highs) < lookback) return vp;
  if (CopyLow(sym, tf, 1, lookback, lows) < lookback) return vp;
  if (CopyTickVolume(sym, tf, 1, lookback, volumes) < lookback) return vp;

  double rangeHigh = highs[0];
  double rangeLow = lows[0];
  for (int i = 1; i < lookback; i++) {
    if (highs[i] > rangeHigh) rangeHigh = highs[i];
    if (lows[i] < rangeLow) rangeLow = lows[i];
  }
  if (rangeHigh <= rangeLow) return vp;

  double binSize = (rangeHigh - rangeLow) / nBins;
  double bins[];
  ArrayResize(bins, nBins);
  ArrayInitialize(bins, 0.0);

  for (int i = 0; i < lookback; i++) {
    int from = (int)MathFloor((lows[i] - rangeLow) / binSize);
    int to = (int)MathCeil((highs[i] - rangeLow) / binSize);
    if (from < 0) from = 0;
    if (to > nBins) to = nBins;
    if (to <= from) to = from + 1;
    double volPerBin = (double)volumes[i] / (double)(to - from);
    for (int b = from; b < to; b++) bins[b] += volPerBin;
  }

  int pocBin = 0;
  double maxVol = bins[0];
  for (int b = 1; b < nBins; b++) {
    if (bins[b] > maxVol) { maxVol = bins[b]; pocBin = b; }
  }

  double totalVol = 0;
  for (int b = 0; b < nBins; b++) totalVol += bins[b];
  double targetVol = totalVol * 0.70;
  double vaVol = bins[pocBin];
  int vaLow = pocBin;
  int vaHigh = pocBin;

  while (vaVol < targetVol) {
    double up = (vaHigh + 1 < nBins) ? bins[vaHigh + 1] : -1;
    double down = (vaLow - 1 >= 0) ? bins[vaLow - 1] : -1;
    if (up <= 0 && down <= 0) break;
    if (up >= down) { vaHigh++; vaVol += bins[vaHigh]; }
    else { vaLow--; vaVol += bins[vaLow]; }
  }

  vp.poc = rangeLow + (pocBin + 0.5) * binSize;
  vp.vah = rangeLow + (vaHigh + 1) * binSize;
  vp.val = rangeLow + vaLow * binSize;
  vp.high = rangeHigh;
  vp.low = rangeLow;
  return vp;
}

double GetADX_v9(const string sym, ENUM_TIMEFRAMES tf, int period = 14, int shift = 1) {
  int h = iADX(sym, tf, period);
  double buf[];
  ArraySetAsSeries(buf, true);
  double value = 20.0;
  if (h != INVALID_HANDLE) {
    if (CopyBuffer(h, 0, shift, 1, buf) > 0) value = buf[0];
    IndicatorRelease(h);
  }
  return value;
}

string ClassifyRegime_v9(const string sym, ENUM_TIMEFRAMES tf) {
  double adx = GetADX_v9(sym, tf, 14, 1);
  if (adx > 25.0) return "trending";
  if (adx < 20.0) return "ranging";
  return "transition";
}

bool DetectRecentImbalance_v9(const string sym, ENUM_TIMEFRAMES tf, int dir, double atr) {
  MqlRates rates[4];
  ArraySetAsSeries(rates, true);
  if (CopyRates(sym, tf, 1, 4, rates) < 4) return false;

  for (int i = 0; i < 2; i++) {
    MqlRates c0 = rates[i + 2];
    MqlRates c2 = rates[i];
    if (dir == 1 && c0.low > c2.high && (c0.low - c2.high) > atr * 0.5) return true;
    if (dir == -1 && c2.low > c0.high && (c2.low - c0.high) > atr * 0.5) return true;
  }
  return false;
}

bool CheckAllConditions_v9(const string sym, ENUM_TIMEFRAMES tf, int dir, const VolumeProfile_v9 &vp) {
  string htf = GetHTFBias_v6(sym, tf);
  if (dir == 1 && htf == "bear") return false;
  if (dir == -1 && htf == "bull") return false;

  datetime barTime = iTime(sym, tf, 1);
  if (!IsInKillZone_v6(barTime, sym)) return false;

  string regime = ClassifyRegime_v9(sym, tf);
  if (regime == "transition") return false;

  double price = iClose(sym, tf, 1);
  double atr = GetATR(sym, tf, 14);
  bool atValue = MathAbs(price - vp.poc) <= atr * 0.6
              || (dir == 1 && price <= vp.val + atr * 0.8)
              || (dir == -1 && price >= vp.vah - atr * 0.8);
  if (!atValue) return false;

  if (!DetectRecentImbalance_v9(sym, tf, dir, atr)) return false;
  return true;
}

#endif // SIGNALS_V9_MQH
