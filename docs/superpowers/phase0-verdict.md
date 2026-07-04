# Phase 0 Verdict — v6 truth pass (2026-07-04)

## Headline

**The v6 engine's signals carry no tradeable edge. Its published edge was an artifact of four simulator bugs.** Across 36 assets, ~615,000–622,000 simulated trades, and up to 6.5 years of data (all market regimes), v6's gross profit factor (before costs) sits at 0.66–0.93. Crypto — the vast majority of trades — sits at or below a matched random-entry null baseline (0.74–0.84 gross at the same 1-ATR stop); non-crypto shows a small, consistent residual above null (XAUUSD +0.04, SPX500 +0.06–0.13, NVDA +0.07 gross) with a loosely replicating trend-regime pattern (XAUUSD/SPX500/STOXX50 trend-regime gross > 1.0). After realistic costs, every asset, every direction, and every regime is deeply unprofitable, and the CLAUDE.md demo plan (GBPJPY + XAUUSD prop, JUPUSDT crypto) is **refuted**: do not trade v6 on demo or live, on any venue, in any configuration. The non-crypto trend-regime residual is a documented lead for Phase 1's regime-conditional trend-following candidate — not proof of edge.

The infrastructure built for this verdict (honest harness, multi-year data pipeline, regime tagging, null-baseline discipline) is the durable output. Phase 1 is a strategy research program on that infrastructure — not a port of v6.

## Why the legacy numbers were wrong

| Legacy bug | Effect on published results |
|---|---|
| Cost formula off by ~10,000× (`backtest_real.js:157`) | All results effectively frictionless |
| Limit entries assumed filled without price touching them | Free favorable fills on every zone trade |
| Exit model: hardcoded +0.5R/+2.0R credits, no TP2 leg, same-bar TP1→retrace scored as surviving | Systematic upward bias vs the documented 50/30/20 PropTP |
| HTF bias lookahead (open H1 bar included) + crypto weekends deleted (~28% of data) | Better-informed bias than live; distorted crypto trade set |

Truth-harness fixes (touch-validated fills, documented 50/30/20 exits, closed-bar HTF, weekends kept, per-asset costs, time-ordered DD, bootstrap CIs) are each unit-tested; the harness reproduces legacy's exact scan cadence so the *signal stream is identical* — only the accounting is honest.

## Frozen-window regression (Dec 2025 – Mar 2026, same data as legacy claims)

| Asset | Legacy PF | Truth gross PF | Truth net PF (taker) | Trades |
|---|---|---|---|---|
| BTCUSD | 1.203 | 0.780 | 0.055 | 2011 |
| JUPUSDT | 1.522 | 0.814 | 0.131 | 917 |
| WIFUSDT | 1.506 | 0.906 | 0.124 | 410 |
| GBPJPY | 1.231 | 0.948 | 0.259 | 59 |
| XAUUSD | 1.219 | 1.078 | 0.861 | 36 |
| XAGUSD | 1.318 | 1.386 | 1.132 | 26 |
| NQ | 1.40 | 1.848 | 1.005 | 14 |

Legacy→gross gap = fills/exits/lookahead honesty. Gross→net gap = costs. The two apparent survivors (XAGUSD, NQ) were small-sample noise: over 2022–2026, XAGUSD gross = **0.763** (692 trades), NAS100 gross = **0.701** (359 trades).

## Long-history results (gross PF / net PF, conservative costs)

- **Crypto, 15 assets, 2020→2026, 602,310 trades:** gross 0.77–0.88, net 0.08–0.27 (maker scenario net 0.19–0.44). MaxDD ≈ 100% at 1% risk. Uniform across BUY/SELL and trend-up/trend-down/range (gross 0.77–0.93 in every subgroup).
- **Forex + metals, 6 assets, 2022→2026, ~7,100 trades:** gross 0.73–0.88, net 0.14–0.39. GBPJPY 0.733 (1,228 trades).
- **Indices, 6 assets (+ SPX500/NAS100 earlier):** gross 0.66–0.92, net 0.12–0.37.
- **US stocks, 7 assets:** gross 0.77–0.91, net 0.27–0.54.

Subgroup flickers above 1.0 (XAUUSD in trends ~1.1, SPX500 longs 1.14, STOXX50 trend-up 1.43) are expected false positives across ~200 post-hoc subgroups; none replicate across assets or survive costs.

Full per-asset tables: `docs/superpowers/phase0-results/*.json`; HTML + per-trade CSVs in `v5/js/truth_report/`.

## Null baseline (the decisive control)

Random entries (seeded RNG, 1-ATR stop, same PropTP ladder, exits, and cost model), 3,000 trades per asset, two seeds:

| Asset | Null gross PF | v6 gross PF |
|---|---|---|
| BTCUSDT | 0.789 / 0.839 | 0.794 |
| SOLUSDT | 0.817 | 0.825 |
| GBPJPY | 0.744 / 0.794 | 0.733 |
| XAUUSD | 0.838 | 0.877 |
| SPX500 | 0.776 | 0.885 |
| NVDA | 0.787 | 0.854 |

Two implications:
1. **v6 ≈ random where it trades most.** On crypto (97% of trades) the signal sits at or below the matched null; the small non-crypto residual (+0.04–0.13 gross) is far below what costs require. Years of engine development produced no tradeable information.
2. **The conservative floor is a strong function of stop width, not a fixed offset.** Random-entry gross PF floor ≈ 0.50 at 0.5-ATR stops, 0.74–0.84 at 1-ATR (the table above), ≈ 0.96 at 2-ATR — tighter stops surrender more of each favorable excursion to worst-case intrabar resolution (SL-before-TP, same-bar BE booking), so the gap to 1.0 shrinks as stops widen. There is no fixed "gross PF > X is genuinely strong" threshold in this harness. Every Phase-1 candidate must be judged against a null baseline **re-run with matched stop/exit geometry**, not a fixed threshold.

## Data provenance

- Binance: 15 symbols × M5+H1, 2020/listing → 2026-07-04, gapless (≤8 gaps per file over 6.5y), sha256 in `data_long/*.meta.json`.
- Dukascopy: 21 instruments × M5+H1, 2022 → 2026-07-04. One permanent gap: NVDA 2025-03 (M5). FTSE100 H1 unavailable (regime tags 'unknown' for it). Stock/index intraday "gaps" in the census = session structure, not corruption.
- Frozen Dec-25–Mar-26 window preserved untouched in `v5/data_pipeline/data/` and git history.

## Consequences for Phase 1

1. **Do not port the v6 signal.** The OB/FVG/kill-zone/confluence stack, as calibrated, is noise. Any element revived must beat the null baseline on its own.
2. **The "locked" PropTP decision is void** — it was locked on bugged evidence. Exit geometry is a first-class research variable (the BE-after-TP1 mechanic gives up large right-tail; ~50% of null trades end at -1R vs 35% at +0.5R).
3. **Cost structure dominates M5:** 0.10–0.15% round trip vs 0.2–0.5% stops = 0.3–0.5R per trade. Research must move toward higher timeframes, wider stops, maker execution, or venue/cost arbitrage — or demonstrate gross edge > 1.3 to clear M5 friction.
4. **Method is the asset:** every Phase 1 candidate runs the same gauntlet — null-relative gross edge → walk-forward → untouched holdout (Apr–Jun 2026 remains unused) → cost scenarios → CI lower bound > null. Selection across many assets/variants must budget for multiple comparisons.
5. **First candidates:** regime-conditional trend-following (B0 controls from the spec — EMA/Donchian on H1/H4/D1), which the regime tagging already supports; exit-geometry ablations on those; v9's regime classifier as a filter. All cheap to test on the now-existing infrastructure.
6. **Exit sequencing on limit fills needs tightening.** The truth exits engine credits TP1 from the pre-fill bar's high/low on limit-fill bars (3–9% of trades) — i.e. it can score a TP1 touch on the same bar the limit order filled, without ordering the touch-then-favorable-excursion sequence within that bar. This inflates v6 (and the null) if anything, so it doesn't change the verdict, but Phase 1's exit engine must sequence intrabar events strictly after the fill point.
7. **Platform phases (webapp, MT5/CEX connectors) may proceed in parallel** for paper-trading infrastructure, but nothing qualifies for live money until a strategy passes the §Phase-1 acceptance criteria in the design spec (net PF ≥ 1.15 with CI > 1.0, DD within prop limits at 95th percentile, beats controls, survives holdout).
