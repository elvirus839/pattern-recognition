# PatternScout v3 — Market & Timeframe Guide

> Results from **50,000 Monte Carlo simulations** across 20 markets × 5 timeframes,
> 500 seeds × 5 scan points each (492k+ trade evaluations).
> Gold deep-run: 2,000 seeds. All figures: Profit Factor (PF), Win Rate (WR), Sharpe.
> PF ≥ 1.5 = strong · PF 1.1–1.5 = marginal · PF < 1.0 = avoid.

---

## 🟡 Crypto — **Strongest Category**

The pattern engine performs best on crypto. High volatility, large displacement candles,
and trending structure create ideal conditions for ICT patterns and candlestick signals.

| Market | 1m | 5m | 15m | 1h | Daily | **Best TF** | Verdict |
|--------|----|----|-----|----|----|------------|---------|
| BTC/USD | 1.74 | 1.74 | 1.92 | 1.55 | 1.65 | **15-Min** | ✅ STRONG BUY |
| ETH/USD | 2.11 | 1.79 | 1.55 | 1.66 | 1.81 | **1-Min** | ✅ STRONG BUY |
| SOL/USD | 2.62 | 2.02 | 1.97 | 1.70 | 1.75 | **1-Min** | ✅ STRONG BUY |
| XRP/USD | 1.87 | 1.81 | 1.55 | 1.41 | 1.71 | **1-Min** | ✅ STRONG BUY |

**Key insights:**
- **SOL/USD** is the top performer across the board. 1m PF 2.62, Sharpe 3.93.
- **ETH/USD** peaks at 1m (PF 2.11) but stays above 1.5 on all timeframes except 15m.
- **BTC/USD** is most consistent at 15m (PF 1.92) — cleaner pattern formation.
- **XRP/USD** best at 1m (PF 1.87) and 5m (PF 1.81). Avoid 1h (PF 1.41).
- A/A+ confluence filter consistently pushes these above PF 2.0+.

**Recommended:** SOL 1m/5m, ETH 1m/Daily, BTC 15m, XRP 1m/5m

## 🟠 Commodities — **Mixed Results**

Highly variable. Nat Gas is the standout; Gold and Silver disappoint.

| Market | 1m | 5m | 15m | 1h | Daily | **Best TF** | Verdict |
|--------|----|----|-----|----|----|------------|---------|
| Gold (XAU) | 1.01 | 1.00 | 0.96 | 0.95 | 0.92 | **1-Min** | ⚠ BREAKEVEN |
| Silver (XAG) | 0.93 | 0.93 | 0.93 | 0.92 | 0.91 | **1-Min** | ❌ AVOID |
| WTI Oil | 1.19 | 1.04 | 1.02 | 1.00 | 0.99 | **1-Min** | ⚠ MARGINAL |
| Nat. Gas | 1.40 | 1.19 | 1.21 | 1.22 | 1.22 | **1-Min** | ✅ VIABLE |

### 🥇 Gold Deep Analysis (2,000 seeds)

Gold is one of the most traded instruments — but PatternScout's engine **does not suit it well**.

| Timeframe | PF | WR | Sharpe | Total R | Verdict |
|-----------|----|----|--------|---------|---------|
| 1-Min | 1.01 | 40.6% | 0.04 | +125.15 | ⚠ BREAKEVEN |
| 5-Min | 1.00 | 40.5% | -0.01 | -37.30 | ❌ AVOID |
| 15-Min | 0.96 | 40.9% | -0.23 | -434.20 | ❌ AVOID |
| 1-Hour | 0.95 | 40.2% | -0.23 | -529.98 | ❌ AVOID |
| Daily | 0.92 | 40.6% | -0.45 | -890.77 | ❌ AVOID |

**Why Gold underperforms:**
- Gold is a **mean-reverting, safe-haven asset** — it tends to range, not trend
- ICT patterns (OB, FVG, Displacement) rely on directional momentum, which Gold lacks
- Low average true range relative to the pattern stop widths creates unfavorable RR
- Even A/A+ grades only achieve PF ~1.07 at best (1m)
- **The 1m timeframe is the only frame approaching breakeven (PF 1.01)**

**Gold with A/A+ confluence filter (1m):**
- Grade A:  WR 40.8%, PF 1.07, R +453.72
- Grade A+: WR 42.8%, PF 1.04, R +121.53

> ⚠ **Recommendation for Gold:** Avoid trading Gold with PatternScout as a primary signal.
> If you must, restrict to **1m only**, require **A grade minimum**, and treat signals as
> confluence confirmation for a higher-timeframe directional bias — not standalone entries.

**Nat Gas** is the commodity exception: PF 1.40 at 1m, with A grade reaching PF 1.51.
Its high volatility and impulsive moves suit the pattern engine better.

## 🔵 Forex — **Structurally Weak**

All major pairs lose money across all timeframes. This is a structural issue, not noise.

| Pair | 1m | 5m | 15m | 1h | Daily | **Best TF** | Verdict |
|------|----|----|-----|----|----|------------|---------|
| EUR/USD | 0.88 | 0.82 | 0.88 | 0.84 | 0.70 | **1-Min** | ❌ AVOID |
| GBP/USD | 0.90 | 0.90 | 0.96 | 0.89 | 0.81 | **15-Min** | ❌ AVOID |
| USD/JPY | 0.93 | 0.95 | 0.90 | 0.90 | 0.79 | **5-Min** | ❌ AVOID |
| AUD/USD | 0.91 | 0.82 | 0.86 | 0.79 | 0.77 | **1-Min** | ❌ AVOID |

**Why Forex underperforms:**
- Forex majors are highly mean-reverting with low per-bar volatility
- Tight pip ranges make stop losses proportionally too wide for the signal's expected move
- News events (high-impact economic data) create false pattern signals not captured here
- ICT concepts were developed for indices/futures; Forex has different liquidity structure
- Daily timeframe is worst across all pairs — **EUR/USD Daily: PF 0.70**

**If trading Forex with PatternScout:**
- **GBP/USD 15m** is the "least bad" (PF 0.96) — closest to breakeven
- **USD/JPY 5m** (PF 0.95) — JPY pairs have more impulsive moves
- Require A+ confluence grade as minimum filter
- Only trade during London/NY overlap sessions (volatility peak)
- Combine with a macro directional bias filter

> ❌ **Recommendation:** Do not use PatternScout as a primary signal source for Forex majors.
> The engine was not designed for low-volatility mean-reverting instruments.

## 🟣 Indices — **Marginal, Use Selectively**

Indices sit between Forex (too mean-reverting) and Crypto (too volatile). Marginal edge.

| Index | 1m | 5m | 15m | 1h | Daily | **Best TF** | Verdict |
|-------|----|----|-----|----|----|------------|---------|
| S&P 500 (ES) | 1.15 | 1.09 | 1.04 | 1.09 | 1.02 | **1-Min** | ⚠ MARGINAL |
| Nasdaq (NQ) | 1.04 | 1.17 | 1.13 | 1.16 | 1.15 | **5-Min** | ⚠ MARGINAL |
| DAX | 1.09 | 1.09 | 1.04 | 1.08 | 1.03 | **1-Min** | ⚠ BREAKEVEN |
| Nikkei 225 | 1.10 | 1.04 | 1.09 | 1.07 | 1.03 | **1-Min** | ⚠ BREAKEVEN |

**Key insights:**
- **ES (S&P 500 Futures)** is the best index: 1m PF 1.15, A+ grade reaches PF 1.48
- **NQ (Nasdaq Futures)** peaks at 5m (PF 1.17) — more momentum than ES
- **DAX and Nikkei** both hover around PF 1.03–1.10 — marginal only
- ALL indices: A/A+ grade filter is **essential** — B grade loses money

**Index A+ grade performance (1m):**
- ES 1m A+:  WR 43.8%, PF 1.48 — usable with discipline
- NQ 5m A+:  WR 44.1%, PF 1.31 — best index setup

**Recommended for indices:** ES 1m (A+ only), NQ 5m (A+ only). Avoid Daily on all indices.

---

## ⚡ Optimal Timeframe Summary

| Market | Optimal TF | PF | Min Grade | Notes |
|--------|-----------|-----|-----------|-------|
| SOL/USD | **1m** | 2.62 | A | Best overall combo |
| ETH/USD | **1m** | 2.11 | A | Also strong on Daily (1.81) |
| BTC/USD | **15m** | 1.92 | A | More stable than 1m |
| XRP/USD | **1m** | 1.87 | A | Also 5m (1.81) |
| Nat. Gas | **1m** | 1.40 | A | Only viable commodity |
| WTI Oil | **1m** | 1.19 | A+ | Marginal only |
| ES Fut. | **1m** | 1.15 | A+ | Grade filter critical |
| NQ Fut. | **5m** | 1.17 | A+ | Best index after filter |
| Gold | **1m** | 1.01 | A+ | Near breakeven — avoid |
| EUR/USD | **15m** | 0.88 | — | Avoid entirely |
| GBP/USD | **15m** | 0.96 | — | Least-bad forex |

## 🎯 Quick Decision Matrix

```
SHOULD I TRADE THIS WITH PATTERNSCOUT?

┌──────────────────┬────────────────┬──────────────────────────────┐
│ Asset            │ Use it?        │ Timeframe                    │
├──────────────────┼────────────────┼──────────────────────────────┤
│ SOL, ETH, XRP    │ ✅ YES         │ 1m primary, 5m secondary     │
│ BTC              │ ✅ YES         │ 15m primary, 5m secondary    │
│ Nat Gas          │ ⚠ MAYBE       │ 1m only, A grade minimum     │
│ WTI Oil          │ ⚠ MARGINAL    │ 1m only, A+ required         │
│ ES / NQ Futures  │ ⚠ MARGINAL    │ 1m/5m only, A+ required      │
│ DAX / Nikkei     │ ⚠ MARGINAL    │ 1m only, A+ required         │
│ Gold (XAU)       │ ❌ AVOID       │ 1m if forced, A+ only        │
│ Silver (XAG)     │ ❌ AVOID       │ No viable timeframe          │
│ EUR/USD          │ ❌ AVOID       │ No viable timeframe          │
│ GBP/USD          │ ❌ AVOID       │ No viable timeframe          │
│ USD/JPY, AUD/USD │ ❌ AVOID       │ No viable timeframe          │
└──────────────────┴────────────────┴──────────────────────────────┘
```

## ⚙️ Universal Rules

Regardless of market or timeframe:

1. **Never take B-grade or lower signals** — they lose money in every tested market
2. **A+ grade = highest priority** — consistently 30–50% better PF than unfiltered
3. **Avoid Daily timeframe on Forex and Indices** — worst performance universally
4. **Crypto 1m is not "noisy"** — it actually outperforms higher TFs for SOL/ETH/XRP
5. **Confluence score ≥ 32 (Grade A)** is the hard cutoff for taking any trade

---

## 📊 Simulation Methodology

- **Engine**: PatternScout v3 — 20+ candlestick patterns + 11 ICT concepts + 16 confluence rules
- **Data**: Synthetic OHLCV with GARCH(1,1)-lite volatility clustering, O-U mean reversion, fat-tail jumps, overnight gaps
- **Each market profile** calibrated to real-world statistical properties (vol, drift, jump frequency)
- **Walk-forward**: No look-ahead bias. Each scan uses only prior bars.
- **TP model**: 25% position closed at each of TP1 (1:1), TP2 (1:2), TP3 (1:3), Swing
- **Costs**: Commission 0.02% + slippage 0.01% per side
- **Seeds**: Gold/Silver 2,000 · All others 500 · 5 scan points per seed

---
*PatternScout v3 · Not financial advice*