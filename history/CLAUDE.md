# PatternScout — Claude Code Handover

## What this project is

A trading signal engine that evolved through 9 versions, backtested on real OHLCV data
(Binance + Yahoo Finance). Built for two use cases:
1. **Chrome extension** — pattern detection overlay on TradingView / exchange charts
2. **MetaTrader 5 EA** — automated trading with drawdown protection

---

## Current state (March 2026)

### The system to trade on demo: v6
v6 is the production-ready engine. It beat all other versions on real data.
Do NOT use v7, v8, or v9 for live/demo trading yet.

### Version history
| Version | What changed | Status |
|---|---|---|
| v4 | Baseline ICT patterns (OB, FVG, BOS) | Baseline only |
| v5 | 10 improvements: HTF bias, spatial confluence, kill zones, PropTP | Bug in HTF proxy |
| v6 | Fixed 5 v5 bugs: real H4 aggregation, asset thresholds, volume filter crypto-only | **USE THIS** |
| v7 | 1m timeframe attempt | Failed — data too short |
| v8 | 2-TF architecture (M5 zone + 1m entry) | Incomplete data |
| v9 | Volume Profile + ADX regime + 5 binary gates | Research only — needs 18+ months data |

---

## File locations

```
v5/
  js/
    engine_v4.js        ← READ ONLY (baseline)
    engine_v5.js        ← READ ONLY (benchmark)
    engine_v6.js        ← PRODUCTION ENGINE — use this
    engine_v7.js        ← READ ONLY (failed experiment)
    engine_v8.js        ← READ ONLY (incomplete)
    engine_v9.js        ← RESEARCH (do not trade)
    backtest_real.js    ← Main backtest runner
    datagen.js          ← Synthetic data generator (not used for real backtests)
  data_pipeline/
    fetch_data.py       ← Downloads M5 + H1 data (Binance + Yahoo)
    fetch_data_v2.py    ← Downloads M1 data (OANDA + Polygon + Yahoo chunked)
    data/
      *_M5.csv          ← 60-90 days M5 per asset
      *_H1.csv          ← 1 year H1 per asset
      *_M1.csv          ← 1m data (crypto: 90d, forex: 60d)
  mql5/
    MarketProfiles_v5.mqh   ← Symbol database, kill zones, session profiles
    Signals_v5.mqh          ← v5 pattern engine (MQL5)
    Signals_v6.mqh          ← v6 pattern engine (MQL5) ← USE THIS
    Signals_v7.mqh          ← v7 (1m) MQL5
    Signals_v8.mqh          ← v8 (2-TF) MQL5
    Signals_v9.mqh          ← v9 research MQL5
    PatternScoutEA.mq5      ← Main EA (attach to MT5 chart)
  mql5_ea/
    RiskManager.mqh         ← Drawdown guardian, circuit breakers
    TradeEngine.mqh         ← Order execution, partial close, BE move
```

---

## v6 backtest results (real data, 3 months)

### Prop assets — best performers
| Asset | PF | WR | MaxDD | Trades | Notes |
|---|---|---|---|---|---|
| NQ | 1.40 | 64.3% | 2.00% | 14 | Low frequency but best metrics |
| XAGUSD | 1.318 | 57.7% | 2.97% | 26 | Cleanest DD |
| GBPJPY | 1.231 | 55.9% | 6.35% | 59 | Best balance |
| XAUUSD | 1.219 | 55.6% | 5.43% | 36 | Benefited from ATH run |
| ES | 1.300 | 58.3% | 1.99% | 12 | Too few trades |

### Crypto assets — best performers
| Asset | PF | WR | MaxDD | Trades | Notes |
|---|---|---|---|---|---|
| JUPUSDT | 1.522 | 57.6% | 7.77% | 720 | Most statistically robust |
| WIFUSDT | 1.506 | 57.8% | 9.57% | 322 | High conviction |
| SOLUSDT | 1.205 | 53.8% | 19.2% | 1403 | Too high DD for prop |

### Hard avoids
- EURUSD: sub-1.0 PF across all versions on real data
- GBPUSD: same
- BTCUSD/ETHUSDT: high DD
- SOLUSDT: 19% MaxDD too risky for prop challenges

---

## Demo account plan

### Prop (FTMO / MyFundedFX)
- Assets: **GBPJPY M5** + **XAUUSD M5**
- Sessions: London Open 07:00–09:30 UTC + NY Open 13:30–15:30 UTC only
- Risk: 0.75% per trade
- Daily stop: self-imposed 3% (firm limit is usually 5%)
- Max trades: 6 per day across both assets
- Stop session: after 2 consecutive losses

### Crypto
- Asset: **JUPUSDT M5**
- Risk: 1% per trade
- Max trades: 6 per day
- Run 24/7 but pay attention during London + NY hours

---

## Immediate next task (do this before demo)

### Add long/short split to backtest report

The backtest currently doesn't separate BUY vs SELL signal performance.
Before going live we need to know if GBPJPY's edge comes from both directions
or just one. This is important because:
- XAUUSD Jan–Mar 2026 was almost entirely long (ATH run) — we don't know short performance
- ES Feb–Mar 2026 had a -10% selloff — v6 only got 12 trades, suggesting shorts are being missed

**Add to `calcMetrics()` in `backtest_real.js`:**
```javascript
const longTrades  = trades.filter(t => t.dir === 'BUY');
const shortTrades = trades.filter(t => t.dir === 'SELL');
const longPF  = longTrades.length >= 5
  ? Math.abs(longTrades.filter(t=>t.rMultiple>0).reduce((s,t)=>s+t.rMultiple,0)) /
    Math.abs(longTrades.filter(t=>t.rMultiple<=0).reduce((s,t)=>s+t.rMultiple,0)||1)
  : null;
const shortPF = shortTrades.length >= 5
  ? Math.abs(shortTrades.filter(t=>t.rMultiple>0).reduce((s,t)=>s+t.rMultiple,0)) /
    Math.abs(shortTrades.filter(t=>t.rMultiple<=0).reduce((s,t)=>s+t.rMultiple,0)||1)
  : null;
// Add to return object: longTrades.length, shortTrades.length, longPF, shortPF
```

**Add to HTML report table** — new columns after each asset:
- `Long PF / Short PF`
- `Long count / Short count`

### Fix HTF bias lag (misses trend reversals)

The H4 EMA crossover is too slow. ES missed most of the Feb selloff.
Add a fast-flip override in `getHTFBias()` in `engine_v6.js`:

```javascript
// After computing ema20, ema50, last (last H4 close):
// Fast flip: 3 consecutive H4 closes declining vs prior 3
const last3  = h4.slice(-3).map(c => c.close);
const prior3 = h4.slice(-6, -3).map(c => c.close);
if (last3.length >= 3 && prior3.length >= 3) {
  const avgLast  = last3.reduce((a,b)=>a+b,0) / 3;
  const avgPrior = prior3.reduce((a,b)=>a+b,0) / 3;
  // Early bear flip: declining even if EMA hasn't crossed yet
  if (avgLast < avgPrior * 0.997 && ema20 >= ema50) return 'bear';
  // Early bull flip: recovering even if EMA hasn't crossed yet
  if (avgLast > avgPrior * 1.003 && ema20 <= ema50) return 'bull';
}
```

**Mirror this fix in `Signals_v6.mqh`** → `GetHTFBias_v6()` function.

After both changes, re-run `node backtest_real.js` and check:
1. ES trade count should increase (more short signals caught during Feb selloff)
2. GBPJPY long/short split visible for the first time
3. XAUUSD should be confirmed as almost entirely long (which means caution on demo if Gold reverses)

---

## v9 — continue as parallel research (DO NOT trade)

v9 (Volume Profile + ADX regime + 5 binary gates) is architecturally correct
but needs 18–24 months of data to produce statistically meaningful results.
The 5-gate system fires on ~0.4% of bars (0.35^5) which gives ~4 signals per
asset per 90 days — not enough to measure edge.

Continue running v9 in paper-trade mode alongside v6 on demo.
After 6 months, compare paper v9 vs live v6 to decide whether to switch.

### v9 remaining issues (do not fix until more data is available)
- GBPJPY, GBPUSD, USDJPY, EURUSD still generating 0 signals
  Root cause: HTF bias returning 'range' + direction generation not triggering
  The fix (relaxed htfBias gate) was applied but imbalance gate is now the main blocker
- Most common gate failure has shifted from 'regime' to 'atValue' and 'imbalance'
- WIF: 75.9% transition regime — ADX thresholds may need further lowering for degen crypto

---

## How to run the backtest

```bash
# Full 13-asset run
cd v5/js
node backtest_real.js

# Single asset (faster)
node backtest_real.js --asset=GBPJPY

# With debug output for a specific asset
node backtest_real.js --asset=GBPJPY --debug=GBPJPY

# Download fresh data first
cd ../data_pipeline
python fetch_data.py           # M5 + H1 (no keys needed)
python fetch_data_v2.py        # M1 (OANDA token + Polygon key optional)
```

---

## MT5 EA setup

Files to install: copy all `.mqh` and `.mq5` files into `MQL5/Experts/PatternScout/`
Compile: `PatternScoutEA.mq5` in MetaEditor (F7)

For prop challenge:
- Attach to **GBPJPY M5** chart
- Include `Signals_v6.mqh` (not v5, not v9)
- Set `InpMaxDailyDD = 4.5`, `InpMaxTotalDD = 9.0`
- Set `InpRiskPerTrade = 0.75`
- Set `InpMaxOpenTrades = 2`
- Enable: Allow Algo Trading in MT5 toolbar

---

## Key decisions already made (don't revisit without new data)

1. **v6 is the system to trade** — confirmed across 3 independent real-data runs
2. **v9 needs more data** — 5-gate is too restrictive for 90-day windows
3. **EURUSD/GBPUSD are excluded** — never broke PF 1.0 on real data across any version
4. **SOLUSDT excluded from prop** — 19% MaxDD too high for funded challenges
5. **1m timeframe (v7) abandoned** — Yahoo Finance only gives 7-day M1 windows for prop assets
   (OANDA free practice account or Polygon.io free key needed to fix this)
6. **PropTP model stays** — 50% at 1R, 30% at 1.5R, 20% at 2R, BE after TP1
   This is hardcoded into the profitable results; do not change

---

## Tech stack

- **Backtest**: Node.js (no dependencies beyond built-in fs, path)
- **Data fetch**: Python (yfinance, requests, pandas)
- **MT5 EA**: MQL5
- **Chrome extension**: Vanilla JS + CSS (no framework)
- **Report**: Static HTML generated by backtest_real.js

---

## Context from the full research conversation

This project started as a PatternScout Chrome extension (v3) detecting ICT patterns
on chart platforms. It evolved into a full backtesting system over a long conversation
with Claude (claude.ai). The conversation covered:
- Monte Carlo simulation (492k+ trades on synthetic data)
- Real OHLCV backtest pipeline (Binance + Yahoo Finance)
- 9 engine versions with before/after comparisons
- Prop firm challenge compatibility (5% daily DD, 10% total DD)
- Decision to trade v6 on demo while developing v9 as research

The full backtest output files are in `/mnt/user-data/outputs/` but may not be
accessible in this environment. Re-run `node backtest_real.js` to regenerate.
