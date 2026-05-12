#property strict
#include "Signals_v8.mqh"
#include "Signals_v9.mqh"

input bool InpUse1mEntry = true;
input bool InpUseV9RegimeModel = false;
input int  InpMagic = 805001;

datetime g_lastM5Bar = 0;
V8Zone g_zones[];

bool IsNewM5Bar(const string sym) {
  datetime t = iTime(sym, PERIOD_M5, 0);
  if (t == 0) return false;
  if (t != g_lastM5Bar) {
    g_lastM5Bar = t;
    return true;
  }
  return false;
}

void ExecuteTradeV8(const string sym, const V8Zone &z, const string triggerName) {
  Print("v8 trigger ", triggerName, " in zone: ", z.pattern, " on ", sym);
}

void ExecuteTradeV9(const string sym, int dir, const string regime) {
  Print("v9 signal on ", sym, " dir=", dir, " regime=", regime);
}

int OnInit() {
  ArrayResize(g_zones, 0);
  return(INIT_SUCCEEDED);
}

void OnTick() {
  string sym = _Symbol;

  if (!IsNewM5Bar(sym)) return;

  if (InpUseV9RegimeModel) {
    VolumeProfile_v9 vp = CalculateVolumeProfile_v9(sym, PERIOD_M5, 96, 100);
    string regime = ClassifyRegime_v9(sym, PERIOD_M5);
    if (regime != "transition") {
      double close1 = iClose(sym, PERIOD_M5, 1);
      if (vp.poc > 0) {
        int dir = 0;
        if (close1 <= vp.val) dir = 1;
        else if (close1 >= vp.vah) dir = -1;
        else if (close1 <= vp.poc) dir = 1;
        else if (close1 >= vp.poc) dir = -1;

        if (dir != 0 && CheckAllConditions_v9(sym, PERIOD_M5, dir, vp)) {
          ExecuteTradeV9(sym, dir, regime);
        }
      }
    }
    return;
  }

  if (InpUse1mEntry) {
    UpdateM5Zones(sym, g_zones);
    double bid = SymbolInfoDouble(sym, SYMBOL_BID);
    double ask = SymbolInfoDouble(sym, SYMBOL_ASK);

    for (int i = 0; i < ArraySize(g_zones); i++) {
      if (!g_zones[i].active) continue;
      if (!PriceInZone(g_zones[i], bid, ask)) continue;

      string trigger = "";
      if (Check1mTrigger(sym, g_zones[i], trigger)) {
        ExecuteTradeV8(sym, g_zones[i], trigger);
        DeactivateZone(g_zones[i]);
      }
    }
  }
}
