/**
 * Signals_v7.mqh — PatternScout v7 ICT + Candlestick Signal Engine for MetaTrader 5
 * Adds 1-minute calibrations for displacement, HTF bias, and kill zones.
 */

#ifndef SIGNALS_V7_MQH
#define SIGNALS_V7_MQH

#include <Arrays/ArrayObj.mqh>
#include <GenericArrayClass.mqh>

enum ENUM_ASSET_CLASS {
  CLASS_PROP_INDICES = 0,
  CLASS_PROP_METALS  = 1,
  CLASS_PROP_FOREX   = 2,
  CLASS_CRYPTO       = 3
};

struct PriceSignal {
  string   asset;
  datetime barTime;
  ENUM_ORDER_TYPE direction;
  double   entry;
  double   stopLoss;
  double   takeProfit1;
  double   takeProfit3;
  double   risk;
  string   pattern;
  double   confluenceScore;
  string   htfBias;
  string   grade;
  int      tradeBar;
};

struct DisplacementThreshold {
  double bodyMultiplier;
  double rangeMultiplier;
};

string GetAssetClassCategory(const string &asset) {
  if (StringFind(asset, "ES", 0) >= 0 || StringFind(asset, "NQ", 0) >= 0 ||
      StringFind(asset, "DAX", 0) >= 0 || StringFind(asset, "UK100", 0) >= 0)
    return "indices";
  if (StringFind(asset, "XAU", 0) >= 0 || StringFind(asset, "XAG", 0) >= 0)
    return "metals";
  if (StringFind(asset, "BTC", 0) >= 0 || StringFind(asset, "ETH", 0) >= 0 ||
      StringFind(asset, "SOL", 0) >= 0 || StringFind(asset, "WIF", 0) >= 0 ||
      StringFind(asset, "JUP", 0) >= 0)
    return "crypto";
  return "forex";
}

DisplacementThreshold GetDisplacementThreshold_v7(const string &asset, ENUM_TIMEFRAMES tf) {
  DisplacementThreshold t;
  string category = GetAssetClassCategory(asset);
  bool isM1 = (tf == PERIOD_M1);

  if (category == "crypto") {
    if (isM1) { t.bodyMultiplier = 1.8; t.rangeMultiplier = 2.0; }
    else      { t.bodyMultiplier = 1.2; t.rangeMultiplier = 1.4; }
    return t;
  }

  if (category == "indices") {
    if (isM1) { t.bodyMultiplier = 0.55; t.rangeMultiplier = 0.72; }
    else      { t.bodyMultiplier = 0.75; t.rangeMultiplier = 0.95; }
    return t;
  }

  if (category == "metals") {
    if (isM1) { t.bodyMultiplier = 0.65; t.rangeMultiplier = 0.82; }
    else      { t.bodyMultiplier = 0.85; t.rangeMultiplier = 1.05; }
    return t;
  }

  // Forex: split majors vs crosses
  bool isCross = (StringFind(asset, "JPY", 0) >= 0 && StringFind(asset, "USD", 0) < 0)
              || StringFind(asset, "GBPAUD", 0) >= 0 || StringFind(asset, "EURJPY", 0) >= 0
              || StringFind(asset, "CADJPY", 0) >= 0 || StringFind(asset, "GBPJPY", 0) >= 0;

  if (isCross) {
    if (isM1) { t.bodyMultiplier = 0.65; t.rangeMultiplier = 0.82; }
    else      { t.bodyMultiplier = 0.85; t.rangeMultiplier = 1.05; }
  } else {
    if (isM1) { t.bodyMultiplier = 0.50; t.rangeMultiplier = 0.65; }
    else      { t.bodyMultiplier = 0.65; t.rangeMultiplier = 0.85; }
  }
  return t;
}

bool IsInKillZone_v7(datetime barTime, const string &asset, ENUM_TIMEFRAMES tf) {
  MqlDateTime dt;
  TimeToStruct(barTime, dt);
  double currentHour = dt.hour + dt.min / 60.0;
  string category = GetAssetClassCategory(asset);
  bool m1 = (tf == PERIOD_M1);

  // Hard block
  if (currentHour >= 15.5 && currentHour < 16.5) return false;

  if (category == "crypto") return true;

  if (m1) {
    if (category == "indices") {
      return (currentHour >= 13.5 && currentHour < 14.17)
          || (currentHour >= 14.5 && currentHour < 15.5)
          || (currentHour >= 17.5 && currentHour < 18.5);
    }
    if (category == "metals") {
      return (currentHour >= 6.5 && currentHour < 7.5)
          || (currentHour >= 8.5 && currentHour < 10.0)
          || (currentHour >= 13.5 && currentHour < 14.5);
    }
    // Forex M1
    return (currentHour >= 0.0 && currentHour < 1.5)
        || (currentHour >= 6.5 && currentHour < 8.0)
        || (currentHour >= 8.5 && currentHour < 10.0)
        || (currentHour >= 13.5 && currentHour < 14.5)
        || (currentHour >= 15.5 && currentHour < 17.0);
  }

  // M5+ (v6 windows)
  if (category == "indices") {
    return (currentHour >= 13.5 && currentHour < 16.0)
        || (currentHour >= 17.5 && currentHour < 20.0);
  }
  if (category == "metals") {
    return (currentHour >= 6.5 && currentHour < 10.5)
        || (currentHour >= 13.5 && currentHour < 16.5)
        || (currentHour >= 17.0 && currentHour < 19.0);
  }
  // Forex M5+
  return (currentHour >= 0.0 && currentHour < 3.0)
      || (currentHour >= 6.5 && currentHour < 10.5)
      || (currentHour >= 12.0 && currentHour < 15.5)
      || (currentHour >= 16.5 && currentHour < 19.0);
}

string GetHTFBias_v7(const string &sym, ENUM_TIMEFRAMES tf) {
  ENUM_TIMEFRAMES biasTf;
  if (tf == PERIOD_M1) {
    biasTf = PERIOD_H1;
  } else if (tf == PERIOD_M5 || tf == PERIOD_M15) {
    biasTf = PERIOD_H4;
  } else {
    biasTf = PERIOD_D1;
  }

  if (Bars(sym, biasTf) < 50) return "range";

  double closes[51];
  int copied = CopyClose(sym, biasTf, 0, 50, closes);
  if (copied < 50) return "range";

  double ema20 = closes[49], ema50 = closes[49];
  double alpha20 = 2.0 / (20 + 1);
  double alpha50 = 2.0 / (50 + 1);

  for (int i = 48; i >= 0; i--) {
    ema20 = closes[i] * alpha20 + ema20 * (1 - alpha20);
    ema50 = closes[i] * alpha50 + ema50 * (1 - alpha50);
  }

  double last = closes[49];
  if (ema20 > ema50 * 1.002 && last > ema20) return "bull";
  if (ema20 < ema50 * 0.998 && last < ema20) return "bear";
  return "range";
}

bool IsDisplacementCandle_v7(const MqlRates &c, double atr, const string &asset, ENUM_TIMEFRAMES tf) {
  DisplacementThreshold t = GetDisplacementThreshold_v7(asset, tf);
  double body = MathAbs(c.close - c.open);
  double range = c.high - c.low;
  return (body > atr * t.bodyMultiplier) && (range > atr * t.rangeMultiplier);
}

bool IsHighVolume_v7(const string &symbol, ENUM_TIMEFRAMES timeframe,
                     int barIndex, double multiplier = 1.4, int lookback = 20,
                     bool isCrypto = false) {
  if (!isCrypto) return true;
  if (barIndex < lookback) return true;

  double volumes[21];
  int copied = CopyTickVolume(symbol, timeframe, barIndex - lookback, lookback + 1, volumes);
  if (copied < lookback + 1) return true;

  double sumVol = 0;
  for (int i = 0; i < lookback; i++) sumVol += volumes[i];
  double avgVol = sumVol / lookback;
  return volumes[lookback] >= avgVol * multiplier;
}

bool IsBullOB_v7(const MqlRates &candles[], int barIndex, double atr,
                 const string &asset, ENUM_TIMEFRAMES tf) {
  if (barIndex < 3) return false;

  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];

  if (c1.close >= c1.open) return false;
  if (c0.close <= c0.open) return false;

  bool isCrypto = (GetAssetClassCategory(asset) == "crypto");
  if (!IsDisplacementCandle_v7(c0, atr, asset, tf)) return false;

  double fvgGap = c0.low - c2.high;
  if (fvgGap <= atr * 0.06) return false;

  if (isCrypto) {
    if (!IsHighVolume_v7(Symbol(), Period(), barIndex - 1, 1.1, 20, true)) return false;
    if (!IsHighVolume_v7(Symbol(), Period(), barIndex, 1.2, 20, true)) return false;
  }

  return true;
}

bool IsBearOB_v7(const MqlRates &candles[], int barIndex, double atr,
                 const string &asset, ENUM_TIMEFRAMES tf) {
  if (barIndex < 3) return false;

  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];

  if (c1.close <= c1.open) return false;
  if (c0.close >= c0.open) return false;

  bool isCrypto = (GetAssetClassCategory(asset) == "crypto");
  if (!IsDisplacementCandle_v7(c0, atr, asset, tf)) return false;

  double fvgGap = c2.low - c0.high;
  if (fvgGap <= atr * 0.06) return false;

  if (isCrypto) {
    if (!IsHighVolume_v7(Symbol(), Period(), barIndex - 1, 1.1, 20, true)) return false;
    if (!IsHighVolume_v7(Symbol(), Period(), barIndex, 1.2, 20, true)) return false;
  }

  return true;
}

bool IsBullFVG_v7(const MqlRates &candles[], int barIndex, double atr,
                  const string &asset, ENUM_TIMEFRAMES tf) {
  if (barIndex < 2) return false;

  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];

  double gap = c0.low - c2.high;
  if (gap <= atr * 0.2) return false;

  if (!IsDisplacementCandle_v7(c1, atr, asset, tf) || c1.close <= c1.open) return false;
  return true;
}

bool IsBearFVG_v7(const MqlRates &candles[], int barIndex, double atr,
                  const string &asset, ENUM_TIMEFRAMES tf) {
  if (barIndex < 2) return false;

  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];

  double gap = c2.low - c0.high;
  if (gap <= atr * 0.2) return false;

  if (!IsDisplacementCandle_v7(c1, atr, asset, tf) || c1.close >= c1.open) return false;
  return true;
}

double GetATR(const string &symbol, ENUM_TIMEFRAMES timeframe, int period = 14) {
  double atrValues[1];
  if (CopyBuffer(iATR(symbol, timeframe, period), 0, 0, 1, atrValues) <= 0)
    return 0;
  return atrValues[0];
}

#endif // SIGNALS_V7_MQH
