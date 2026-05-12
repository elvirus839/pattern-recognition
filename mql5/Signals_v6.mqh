/**
 * Signals_v6.mqh — PatternScout v6 ICT + Candlestick Signal Engine for MetaTrader 5
 * Implements all v5 improvements plus the 5 critical bug fixes for v6.
 *
 * Fixes applied:
 *   Bug #1: HTF Bias uses real H4 data instead of M5 EMA proxy
 *   Bug #2: Displacement thresholds calibrated per asset class (indices, metals, forex, crypto)
 *   Bug #3: Volume filter disabled for prop assets (forex/indices), kept for crypto only
 *   Bug #4: Kill zones expanded per category — indices/metals/forex each have optimized windows
 *   Bug #5: [N/A in MQL5 — handled by Python fetcher]
 */

#ifndef SIGNALS_V6_MQH
#define SIGNALS_V6_MQH

#include <Arrays/ArrayObj.mqh>
#include <GenericArrayClass.mqh>

// ─── Configuration ──────────────────────────────────────────────────────────
enum ENUM_ASSET_CLASS {
  CLASS_PROP_INDICES = 0,     // ES, NQ, DAX, UK100
  CLASS_PROP_METALS  = 1,     // XAUUSD, XAGUSD
  CLASS_PROP_FOREX   = 2,     // EUR/USD, GBP/JPY, USD/JPY, etc.
  CLASS_CRYPTO       = 3      // 24/7 markets
};

struct PriceSignal {
  string   asset;
  datetime barTime;
  ENUM_ORDER_TYPE direction;     // OP_BUY or OP_SELL
  double   entry;
  double   stopLoss;
  double   takeProfit1;
  double   takeProfit3;
  double   risk;                 // distance from entry to SL
  string   pattern;              // description of firing pattern
  double   confluenceScore;
  string   htfBias;              // "bull", "bear", or "range"
  string   grade;                // "A+", "A", "B", "C", "D"
  int      tradeBar;
};

struct DisplacementThreshold {
  double bodyMultiplier;
  double rangeMultiplier;
};

// ─── Kill Zones (v6 per-category) ──────────────────────────────────────────
struct KillZone {
  double startHour;
  double endHour;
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

DisplacementThreshold GetDisplacementThreshold(const string &asset) {
  DisplacementThreshold t;
  string category = GetAssetClassCategory(asset);
  
  if (category == "indices") {
    t.bodyMultiplier = 0.75;
    t.rangeMultiplier = 0.95;
  } else if (category == "metals") {
    t.bodyMultiplier = 0.85;
    t.rangeMultiplier = 1.05;
  } else if (category == "crypto") {
    t.bodyMultiplier = 1.2;
    t.rangeMultiplier = 1.4;
  } else {
    // Forex (majors and crosses)
    t.bodyMultiplier = 0.65;
    t.rangeMultiplier = 0.85;
  }
  return t;
}

bool IsInKillZone_v6(datetime barTime, const string &asset) {
  MqlDateTime dt;
  TimeToStruct(barTime, dt);
  double currentHour = dt.hour + dt.min / 60.0;
  string category = GetAssetClassCategory(asset);
  
  // Hard block: NY Lunch
  if (currentHour >= 15.5 && currentHour < 16.5) return false;
  
  // Category-specific kill zones
  if (category == "crypto") {
    return true;  // 24/7 trading allowed
  } else if (category == "indices") {
    return (currentHour >= 13.5 && currentHour < 16) ||
           (currentHour >= 17.5 && currentHour < 20);
  } else if (category == "metals") {
    return (currentHour >= 6.5 && currentHour < 10.5) ||
           (currentHour >= 13.5 && currentHour < 16.5) ||
           (currentHour >= 17 && currentHour < 19);
  } else {
    // Forex
    return (currentHour >= 0 && currentHour < 3) ||
           (currentHour >= 6.5 && currentHour < 10.5) ||
           (currentHour >= 12 && currentHour < 15.5) ||
           (currentHour >= 16.5 && currentHour < 19);
  }
}

// ─── HTF Bias — Real H4 computation (Bug #1) ───────────────────────────────
// Note: This is a simplified version. In production, you would:
// 1. Load historical H4 bars from iHighest/iLowest
// 2. Compute 20-EMA and 50-EMA on H4 closes
// 3. Return "bull"/"bear"/"range" based on the H4 structure
string GetHTFBias_v6(const string &symbol, ENUM_TIMEFRAMES timeframe) {
  // For M5 and below, use H4 as HTF
  if (timeframe >= PERIOD_H1) {
    timeframe = PERIOD_H4;
  } else {
    timeframe = PERIOD_H4;
  }
  
  if (Bars(symbol, timeframe) < 50) return "range";
  
  // Get closes of last 50 H4 bars
  double closes[51];
  int copied = CopyClose(symbol, timeframe, 0, 50, closes);
  if (copied < 50) return "range";
  
  // Compute 20-EMA and 50-EMA
  double ema20 = 0, ema50 = 0;
  double alpha20 = 2.0 / (20 + 1);
  double alpha50 = 2.0 / (50 + 1);
  
  ema20 = closes[49];
  ema50 = closes[49];
  for (int i = 48; i >= 0; i--) {
    ema20 = closes[i] * alpha20 + ema20 * (1 - alpha20);
    ema50 = closes[i] * alpha50 + ema50 * (1 - alpha50);
  }
  
  double last = closes[49];
  if (ema20 > ema50 * 1.002 && last > ema20) return "bull";
  if (ema20 < ema50 * 0.998 && last < ema20) return "bear";
  return "range";
}

// ─── Displacement Candle Check (Bug #2) ─────────────────────────────────────
bool IsDisplacementCandle_v6(const MqlRates &candle, double atr, const string &asset) {
  DisplacementThreshold t = GetDisplacementThreshold(asset);
  double bodySize = MathAbs(candle.close - candle.open);
  double rangeSize = candle.high - candle.low;
  return (bodySize > atr * t.bodyMultiplier) && (rangeSize > atr * t.rangeMultiplier);
}

// ─── Volume check — Crypto only (Bug #3) ───────────────────────────────────
bool IsHighVolume_v6(const string &symbol, ENUM_TIMEFRAMES timeframe, 
                      int barIndex, double multiplier = 1.4, int lookback = 20, 
                      bool isCrypto = false) {
  if (!isCrypto) return true;  // Skip volume check for prop assets
  
  if (barIndex < lookback) return true;
  
  double volumes[21];
  int copied = CopyTickVolume(symbol, timeframe, barIndex - lookback, lookback + 1, volumes);
  if (copied < lookback + 1) return true;
  
  double sumVol = 0;
  for (int i = 0; i < lookback; i++) {
    sumVol += volumes[i];
  }
  double avgVol = sumVol / lookback;
  return volumes[lookback] >= avgVol * multiplier;
}

// ─── Order Block (v6 with displacement and volume calibration) ────────────
bool IsBullOB_v6(const MqlRates &candles[], int barIndex, double atr, 
                  const string &asset) {
  if (barIndex < 3) return false;
  
  const MqlRates &c0 = candles[barIndex];     // Current (displacement)
  const MqlRates &c1 = candles[barIndex - 1]; // OB (must be bearish)
  const MqlRates &c2 = candles[barIndex - 2]; // Reference for FVG
  
  if (c1.close >= c1.open) return false;  // OB not bearish
  if (c0.close <= c0.open) return false;  // Current not bullish
  
  bool isCrypto = (GetAssetClassCategory(asset) == "crypto");
  if (!IsDisplacementCandle_v6(c0, atr, asset)) return false;
  
  double fvgGap = c0.low - c2.high;
  if (fvgGap <= atr * 0.06) return false;  // No FVG
  
  if (isCrypto) {
    if (!IsHighVolume_v6(Symbol(), Period(), barIndex - 1, 1.1, 20, true)) return false;
    if (!IsHighVolume_v6(Symbol(), Period(), barIndex, 1.2, 20, true)) return false;
  }
  
  return true;
}

bool IsBearOB_v6(const MqlRates &candles[], int barIndex, double atr, 
                  const string &asset) {
  if (barIndex < 3) return false;
  
  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];
  
  if (c1.close <= c1.open) return false;
  if (c0.close >= c0.open) return false;
  
  bool isCrypto = (GetAssetClassCategory(asset) == "crypto");
  if (!IsDisplacementCandle_v6(c0, atr, asset)) return false;
  
  double fvgGap = c2.low - c0.high;
  if (fvgGap <= atr * 0.06) return false;
  
  if (isCrypto) {
    if (!IsHighVolume_v6(Symbol(), Period(), barIndex - 1, 1.1, 20, true)) return false;
    if (!IsHighVolume_v6(Symbol(), Period(), barIndex, 1.2, 20, true)) return false;
  }
  
  return true;
}

// ─── Fair Value Gap (v6) ─────────────────────────────────────────────────
bool IsBullFVG_v6(const MqlRates &candles[], int barIndex, double atr, 
                   const string &asset) {
  if (barIndex < 2) return false;
  
  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];
  
  double gap = c0.low - c2.high;
  if (gap <= atr * 0.2) return false;
  
  if (!IsDisplacementCandle_v6(c1, atr, asset) || c1.close <= c1.open) return false;
  
  return true;
}

bool IsBearFVG_v6(const MqlRates &candles[], int barIndex, double atr, 
                   const string &asset) {
  if (barIndex < 2) return false;
  
  const MqlRates &c0 = candles[barIndex];
  const MqlRates &c1 = candles[barIndex - 1];
  const MqlRates &c2 = candles[barIndex - 2];
  
  double gap = c2.low - c0.high;
  if (gap <= atr * 0.2) return false;
  
  if (!IsDisplacementCandle_v6(c1, atr, asset) || c1.close >= c1.open) return false;
  
  return true;
}

// ─── Utility: ATR Calculation ──────────────────────────────────────────────
double GetATR(const string &symbol, ENUM_TIMEFRAMES timeframe, int period = 14) {
  double atrValues[1];
  if (CopyBuffer(iATR(symbol, timeframe, period), 0, 0, 1, atrValues) <= 0)
    return 0;
  return atrValues[0];
}

#endif // SIGNALS_V6_MQH
