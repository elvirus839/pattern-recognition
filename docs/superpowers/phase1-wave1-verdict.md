# Phase 1 — Wave 1 Research Verdict (2026-07-04)

## Outcome

**No config advances.** Under the pre-registered rule (gross PF > matched null + 0.10 on ≥ 4/6 assets AND pooled net PF > 1.0), the best candidate — `ema_trend`, no regime gate, flat 2R bracket — passes the gross screen (4/6) but fails pooled net (0.943 < 1.0). All other 11 configs fail the gross screen outright. The Apr–Jun 2026 holdout remains untouched.

This is the protocol working, not a failure: wave 1 was two generic entry families with fixed a-priori parameters, screened honestly. It produced the campaign's first null-beating gross signal and a precise wave-2 hypothesis.

## Setup

- Screen: 6 assets (BTCUSDT, SOLUSDT, GBPJPY, XAUUSD, SPX500, NVDA), H1 bars, asset history start (crypto 2020→, others 2022→) through 2026-03-31 (`--end` gated; holdout untouched), conservative costs, window=0.
- 12 configs: {ema_trend(20/50), donchian(20)} × brackets {1,1.5,2 | 2,2,2 | 1.5,2.5,4} × gate {none, trend}; stop = 2×ATR14 for all.
- Matched nulls: same TF/stop/bracket/costs/end, 3,000 random entries, seeds 42+1337 (floors below are two-seed averages).
- One measurement casualty first pass: a CLI parsing bug (`arg()` truncating values at inner `=`) zeroed stop distances — caught because results were absurd, fixed (`c78f5e1`, +17 tests incl. CLI-level integration), all candidates rerun. The wave-1 numbers below are from the fixed rerun.

## Null floors (gross PF, matched geometry)

| Bracket | BTC | SOL | GBPJPY | XAU | SPX500 | NVDA |
|---|---|---|---|---|---|---|
| 1/1.5/2 | 0.883 | 0.882 | 0.925 | 0.887 | 0.838 | 0.972 |
| 2/2/2 | 0.989 | 0.928 | 0.994 | 0.993 | 0.949 | 1.031 |
| 1.5/2.5/4 | 0.960 | 0.915 | 0.987 | 0.993 | 0.928 | 1.053 |

(Note how much higher these floors sit than Phase 0's M5 1-ATR floors — stop width and TF move the floor, which is why fixed PF thresholds are banned.)

## Best config vs its null: ema_trend?stopatr=2, no gate, bracket 2/2/2

| Asset | Gross PF | Null | Δ | Net PF | Trades | MaxDD |
|---|---|---|---|---|---|---|
| BTCUSDT | 0.910 | 0.989 | −0.08 ✗ | 0.752 | 908 | 85% |
| SOLUSDT | 1.139 | 0.928 | +0.21 ✓ | 1.024 | 793 | 39% |
| GBPJPY | 1.115 | 0.994 | +0.12 ✓ | 1.005 | 437 | 31% |
| XAUUSD | 1.080 | 0.993 | +0.09 ✗ | 1.000 | 405 | 20% |
| SPX500 | 1.134 | 0.949 | +0.19 ✓ | 1.061 | 417 | 28% |
| NVDA | 1.322 | 1.031 | +0.29 ✓ | 1.266 | 111 | 14% |

Pooled (all 6): gross 1.063, **net 0.943** → rule fails. Pooled ex-BTC: net 1.034 — reported for information only; post-hoc asset exclusion does not satisfy a pre-registered rule.

## Findings

1. **First null-beating gross signal of the campaign.** EMA(20/50) cross with a plain 2R bracket beats its matched null on 4/6 assets, consistent in direction with Phase 0's non-crypto trend-regime residual. Every asset except BTC is gross ≥ 1.08, and net ≥ 1.00 on four (XAUUSD 0.9999).
2. **The D1-regime gate destroys value** (fewer trades, lower PF in 12/12 on pooled gross and net): the regime classifier lags H1 entries too much. Volatility/structure filters at entry TF are the better wave-2 direction.
3. **Donchian(20) is above null on only 3/6 assets** (below the +0.10 gross-screen bar in this form; gated variants statistically empty).
4. **Bracket geometry matters more than entry family expected:** 2/2/2 dominates the PropTP-style 1/1.5/2 for trend entries (the 1R-partial + BE amputates the right tail these entries need).
5. **BTC is systematically the worst asset for this signal family** (also true in Phase 0). A crypto-specific structure difference (24/7 chop?) worth study, not exclusion.
6. **Multiple comparisons.** The reported lead is best-of-12 across 6 assets, not a single pre-specified test: 12 configs were screened, and with that many independent shots, one of them clearing a 4/6 gross screen by chance alone is entirely plausible. The pre-registered pooled-net rule is the guard against exactly this — and it's the rule this config failed (0.943 < 1.0). Wave 2 must therefore treat the `ema_trend` result as a hypothesis to re-derive on independent data (the full-universe, per-class screen below), not as an established effect.

## Wave-2 program (pre-registered before any new run)

1. Re-screen `ema_trend` ± parameter neighbors (10/40, 20/50, 50/200) with bracket {2/2/2, 3/3/3, trail-when-built} on the FULL 36-asset universe, H1 and H4, same `--end` gate, matched nulls, rule: gross > null + 0.10 on ≥ 60% of assets per class AND pooled net > 1.0 per class (crypto/fx-metals/indices/stocks judged separately — the class, not the cherry-picked asset, is the unit).
2. Volatility-expansion filter at entry TF (ATR percentile) instead of the lagging D1 regime gate.
3. Maker-scenario costs as sensitivity (unchanged primary = conservative).
4. Walk-forward becomes mandatory the moment any parameter is tuned (wave-2 introduces parameter variation).
5. Holdout stays sealed until a config passes a full wave-2 screen.
6. Null floors must be computed from ≥5 seeds or pooled-trades CIs, not 2-seed averages — the 2-seed floors used here showed per-asset spreads up to 0.175 gross PF (SOLUSDT, bracket 2/2/2), which is larger than several of the gross Δs the screen is deciding on.
7. `backtest_truth.js` now warns loudly (does not block) when a legacy engine (v4/v5/v6f/v9f) is run on a non-M5 `--tf` — none of these engines have ever been calibrated or tested off M5, and none get a real HTF feed in that mode. Wave-2 work uses `strategy:` engines exclusively and is unaffected, but keep this guard in mind if any lineage engine is ever re-run on H1/H4 data.
