/**
 * Signals_v8.mqh — PatternScout v8 2-TF model for MT5
 * M5 zone detection + M1 trigger entry.
 */

#ifndef SIGNALS_V8_MQH
#define SIGNALS_V8_MQH

#include "Signals_v6.mqh"

struct V8Zone {
  bool     active;
  int      dir;          // ORDER_TYPE_BUY / ORDER_TYPE_SELL
  double   zoneHigh;
  double   zoneLow;
  double   zoneMid;
  double   m5SL;
  double   m5Entry;
  double   m5TP1;
  double   m5TP3;
  string   grade;
  string   pattern;
  datetime createdTime;
  int      expiresM5Bars;
};

bool PriceInZone(const V8Zone &z, double bid, double ask) {
  double px = (bid + ask) * 0.5;
  return (px >= z.zoneLow && px <= z.zoneHigh);
}

bool Check1mTrigger(const string &sym, const V8Zone &z, string &triggerName) {
  MqlRates bars[3];
  int got = CopyRates(sym, PERIOD_M1, 0, 3, bars);
  if (got < 3) return false;

  MqlRates c = bars[1];
  MqlRates p = bars[2];
  double body = MathAbs(c.close - c.open);
  double range = c.high - c.low;
  if (range <= 0) return false;

  bool bull = c.close > c.open;
  bool bear = c.close < c.open;

  if (z.dir == ORDER_TYPE_BUY) {
    if (p.close < p.open && bull && c.close > p.open) {
      triggerName = "1m Bull Engulf";
      return true;
    }

    double lw = MathMin(c.open, c.close) - c.low;
    double uw = c.high - MathMax(c.open, c.close);
    if (body > 0 && lw >= body * 1.8 && uw < body * 0.4) {
      triggerName = "1m Hammer";
      return true;
    }

    if (bull && (body / range) > 0.75) {
      triggerName = "1m Bull Push";
      return true;
    }
  }

  if (z.dir == ORDER_TYPE_SELL) {
    if (p.close > p.open && bear && c.close < p.open) {
      triggerName = "1m Bear Engulf";
      return true;
    }

    double uw = c.high - MathMax(c.open, c.close);
    double lw = MathMin(c.open, c.close) - c.low;
    if (body > 0 && uw >= body * 1.8 && lw < body * 0.4) {
      triggerName = "1m Shooting Star";
      return true;
    }

    if (bear && (body / range) > 0.75) {
      triggerName = "1m Bear Push";
      return true;
    }
  }

  return false;
}

void DeactivateZone(V8Zone &z) {
  z.active = false;
}

// Placeholder: wire your existing M5 structural scanner here.
int UpdateM5Zones(const string &sym, V8Zone &zones[]) {
  // Keep intentionally lightweight in this header.
  // EA can populate zones using existing v6 OB/FVG logic and this struct.
  return ArraySize(zones);
}

#endif // SIGNALS_V8_MQH
