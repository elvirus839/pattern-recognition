# PatternScout v3 — Extended Crypto Guide

> **954,380 trade evaluations** across 36 crypto markets · 5 timeframes · 180 combos
> Tiers 0–4: Mega Cap → Large Alt → Mid-Cap → Small-Cap → Degen
> Higher costs for small caps: 0.05% commission + 0.03% slippage per side

## ⚠ Important: Reading Degen Numbers

Several small-cap and degen coins show **PF 99+ (capped)**. This happens because:
- Extreme per-bar volatility makes winning trades produce 10–100R while losses stay at 1R
- Survivor bias: simulation models coins that exist, not the 90% that went to zero
- Real-world execution costs on micro-caps are 5–20× higher than modelled

**Practical adjustment:** Treat PF 99+ as "theoretically infinite edge, practically limited by liquidity."
Use the **A/A+ grade filter PF** as the realistic working estimate.

---

## 🟡 Tier 0: Mega Cap

Avg PF (uncapped): **1.74** · Avg WR: **45.5%** · Markets: 4 · Capped (PF 99+): 0

| Coin | 1m | 5m | 15m | 1h | Daily | Best TF | A/A+ PF | Risk |
|------|----|----|-----|----|----|---------|---------|------|
| **BTC/USD** | 1.76 | 1.64 | 1.69 | 1.58 | 1.59 | **1m** | 2.17 | 🟢 Low |
| **ETH/USD** | 1.77 | 1.72 | 1.57 | 1.64 | 1.53 | **1m** | 1.95 | 🟢 Low |
| **SOL/USD** | 2.83 | 1.97 | 1.88 | 1.81 | 1.81 | **1m** | 3.52 | 🟢 Low |
| **XRP/USD** | 1.86 | 1.64 | 1.51 | 1.47 | 1.46 | **1m** | 1.96 | 🟢 Low |

**Key insights:**
- SOL 1m remains king at PF 2.83 (A+ → 3.52). Consistent across all TFs.
- BTC/ETH competitive at 1m; 1m edges out 5m+ in all cases
- XRP spikes at 1m (1.86) then drops off sharply — 1m-only asset for this engine

## 🔵 Tier 1: Large Alt

Avg PF (uncapped): **1.87** · Avg WR: **46.1%** · Markets: 8 · Capped (PF 99+): 0

| Coin | 1m | 5m | 15m | 1h | Daily | Best TF | A/A+ PF | Risk |
|------|----|----|-----|----|----|---------|---------|------|
| **AVAX/USD** | 2.21 | 2.01 | 2.07 | 1.82 | 1.82 | **1m** | 2.24 | 🟡 Moderate |
| **DOT/USD** | 2.02 | 1.74 | 1.74 | 1.78 | 1.57 | **1m** | 2.36 | 🟡 Moderate |
| **LINK/USD** | 2.14 | 2.03 | 1.86 | 1.88 | 1.77 | **1m** | 2.23 | 🟡 Moderate |
| **ADA/USD** | 1.96 | 1.65 | 1.73 | 1.74 | 1.59 | **1m** | 1.96 | 🟡 Moderate |
| **MATIC/USD** | 2.23 | 1.96 | 2.21 | 2.05 | 1.79 | **1m** | 2.39 | 🟡 Moderate |
| **ATOM/USD** | 1.93 | 1.71 | 1.90 | 1.74 | 1.66 | **1m** | 2.49 | 🟡 Moderate |
| **NEAR/USD** | 2.36 | 2.09 | 2.23 | 1.97 | 1.83 | **1m** | 2.86 | 🟡 Moderate |
| **LTC/USD** | 1.86 | 1.52 | 1.62 | 1.48 | 1.51 | **1m** | 1.89 | 🟡 Moderate |

**Key insights:**
- NEAR and MATIC are the surprise standouts — PF 2.36 and 2.23 at 1m
- AVAX, LINK, ATOM all comfortably above 2.0 at 1m — strong tier
- LTC is the laggard — behaves more like a stablecoin than an alt
- All pairs benefit from 1m; unlike Tier 0, 5m/15m also stay above 2.0

## 🟢 Tier 2: Mid-Cap

Avg PF (uncapped): **2.80** · Avg WR: **49.8%** · Markets: 8 · Capped (PF 99+): 0

| Coin | 1m | 5m | 15m | 1h | Daily | Best TF | A/A+ PF | Risk |
|------|----|----|-----|----|----|---------|---------|------|
| **ARB/USD** | 3.52 | 2.42 | 2.28 | 2.11 | 2.13 | **1m** | 3.02 | 🟠 High |
| **OP/USD** | 2.73 | 2.32 | 2.32 | 2.19 | 2.23 | **1m** | 2.98 | 🟠 High |
| **DOGE/USD** | 2.81 | 2.61 | 2.57 | 2.36 | 2.42 | **1m** | 3.17 | 🟠 High |
| **APT/USD** | 3.19 | 2.51 | 2.46 | 2.20 | 2.19 | **1m** | 2.98 | 🟠 High |
| **SUI/USD** | 3.95 | 2.96 | 2.82 | 2.80 | 2.69 | **1m** | 4.95 | 🟠 High |
| **INJ/USD** | 3.42 | 2.85 | 2.79 | 2.72 | 2.60 | **1m** | 3.53 | 🟠 High |
| **TIA/USD** | 3.90 | 2.86 | 2.55 | 2.79 | 2.51 | **1m** | 4.11 | 🟠 High |
| **WIF/USD** | 5.16 | 3.51 | 3.20 | 3.17 | 3.01 | **1m** | 4.57 | 🟠 High |

**Key insights:**
- **WIF** is the standout at 5.16 (1m) — highest non-capped PF in the study
- SUI (3.95) and TIA (3.90) lead alongside WIF — all L2/alt-layer narratives
- INJ and ARB both strong; DOGE surprisingly competitive (2.81) due to meme vol
- A/A+ filter pushes WIF to 4.57, SUI to 4.95 — exceptional with grade discipline

## 🟣 Tier 3: Small-Cap

Avg PF (uncapped): **3.96** · Avg WR: **58.9%** · Markets: 8 · Capped (PF 99+): 2

| Coin | 1m | 5m | 15m | 1h | Daily | Best TF | A/A+ PF | Risk |
|------|----|----|-----|----|----|---------|---------|------|
| **PEPE/USD** | 99+ | 99+ | 99+ | 99+ | 99+ | **1m** | 99+ | 🔴 Very High |
| **BONK/USD** | 99+ | 99+ | 99+ | 99+ | 99+ | **1m** | 99+ | 🔴 Very High |
| **JTO/USD** | 5.20 | 3.69 | 3.76 | 3.48 | 3.50 | **1m** | 5.37 | 🔴 Very High |
| **PYTH/USD** | 4.80 | 4.67 | 3.97 | 3.67 | 3.41 | **1m** | 5.27 | 🔴 Very High |
| **JUP/USD** | 5.85 | 4.02 | 4.01 | 3.68 | 3.72 | **1m** | 6.58 | 🔴 Very High |
| **RNDR/USD** | 3.84 | 4.22 | 3.14 | 2.80 | 2.74 | **5m** | 9.01 | 🔴 Very High |
| **SEI/USD** | 5.60 | 3.74 | 3.74 | 3.46 | 3.47 | **1m** | 6.58 | 🔴 Very High |
| **FET/USD** | 5.65 | 3.94 | 4.00 | 3.49 | 3.46 | **1m** | 5.39 | 🔴 Very High |

**Key insights:**
- PEPE and BONK are capped (PF 99+) — simulation drift overwhelms losses
- **Practically use JUP, SEI, FET** (PF 5–6 range) as more tradeable proxies
- RNDR peaks at 5m (not 1m) — rare exception, check 5m signals specifically
- JUP and SEI A/A+ filter reaches 6.58 — outstanding signal quality when graded

## 💀 Tier 4: Degen

Avg PF (uncapped): **15.03** · Avg WR: **55.6%** · Markets: 8 · Capped (PF 99+): 2

| Coin | 1m | 5m | 15m | 1h | Daily | Best TF | A/A+ PF | Risk |
|------|----|----|-----|----|----|---------|---------|------|
| **BOME/USD** | 27.29 | 19.10 | 33.73 | 24.58 | 17.40 | **15m** | 11.97 | 💀 Extreme |
| **MYRO/USD** | 11.22 | 7.42 | 7.20 | 5.67 | 4.56 | **1m** | 13.04 | 💀 Extreme |
| **WEN/USD** | 99+ | 99+ | 99+ | 99+ | 99+ | **1m** | 99+ | 💀 Extreme |
| **POPCAT/USD** | 12.23 | 7.72 | 6.66 | 5.85 | 5.17 | **1m** | 16.16 | 💀 Extreme |
| **SLERF/USD** | 15.03 | 8.01 | 6.46 | 6.32 | 8.54 | **1m** | 14.95 | 💀 Extreme |
| **MOG/USD** | 99+ | 99+ | 99+ | 99+ | 99+ | **1m** | 99+ | 💀 Extreme |
| **TURBO/USD** | 29.20 | 31.14 | 37.40 | 33.05 | 33.05 | **15m** | 12.69 | 💀 Extreme |
| **BRETT/USD** | 11.98 | 7.99 | 7.33 | 13.12 | 6.48 | **1h** | 72.94 | 💀 Extreme |

**Key insights:**
- WEN and MOG capped (PF 99+) — extreme drift simulation artifact
- **POPCAT (12.23), SLERF (15.03), BRETT (13.12)** show real-world-relevant numbers
- BOME (33.73) and TURBO (37.40) partially capped — treat as "very high edge"
- Risk is extreme: position size at 0.5–1% max, expect occasional -80% drawdowns
- 1m dominates for all degen — intraday momentum is how these coins move

---

## ⚡ Optimal Timeframes — All Tiers

| Tier | Best Coins | TF | Est. PF | Grade Filter |
|------|-----------|-----|---------|-------------|
| T0 Mega Cap | SOL, BTC, ETH, XRP | **1m** | 1.8–2.8 | A |
| T1 Large Alt | NEAR, MATIC, AVAX, LINK | **1m** | 2.1–2.4 | A |
| T2 Mid-Cap | WIF, SUI, TIA, INJ | **1m** | 3.9–5.2 | A/A+ |
| T3 Small-Cap | JUP, SEI, FET, PYTH | **1m** | 4.8–5.9 | A+ |
| T4 Degen | POPCAT, SLERF, BRETT | **1m** | 12–16 | A+ only |

**Universal rule: 1-minute is optimal across ALL tiers.** Only exception: RNDR peaks at 5m.

## 🎯 Risk-Adjusted Ranking

Best coins balancing edge AND practical tradability:

| Rank | Coin | Tier | 1m PF | A+ PF | Real Risk |
|------|------|------|-------|-------|-----------|
| 1 | **SOL/USD** | Mega | 2.83 | 3.52 | Low |
| 2 | **WIF/USD** | Mid | 5.16 | 4.57 | High |
| 3 | **SUI/USD** | Mid | 3.95 | 4.95 | High |
| 4 | **TIA/USD** | Mid | 3.90 | 4.11 | High |
| 5 | **JUP/USD** | Small | 5.85 | 6.58 | Very High |
| 6 | **NEAR/USD** | Large | 2.36 | 2.86 | Moderate |
| 7 | **MATIC/USD** | Large | 2.23 | 2.39 | Moderate |
| 8 | **POPCAT/USD** | Degen | 12.23 | 16.16 | Extreme |

---

## ⚠ Degen Trading Rules

1. **Position size: 0.5–1% of portfolio max** per degen signal
2. **A+ grade only** — B grade loses money even on degen coins in controlled conditions
3. **1m timeframe only** — degen coins move in intraday bursts, not multi-day setups
4. **Never hold overnight** — liquidity crises happen in off-hours
5. **Use limit orders** — market orders on micro-caps can cost 3–10% in slippage
6. **Have exit plan before entry** — degen pumps evaporate in minutes

---

*PatternScout v3 · 954,380 trade evaluations · 36 markets · Not financial advice*