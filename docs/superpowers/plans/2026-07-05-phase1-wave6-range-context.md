# Phase 1 Wave 6 — Pre-Registration: HTF Range Context (Premium/Discount) on the Fixed Candidates (2026-07-05)

> Written before any wave-6 computation. Trigger: user question — "with the strategies we fix, does trading within monthly, weekly and daily ranges make any difference?"

## Hypothesis under test

ICT premium/discount conditioning: relative to the PRIOR COMPLETED period's high–low range (daily / weekly / monthly), allow BUY signals only when the signal bar's close is below the range midpoint (discount) and SELL signals only when above it (premium). Question: does this filter improve the two class-level confirmed candidates?

Prior evidence cuts both ways and is declared: HTF context gates have universally hurt trend entries here (wave-1 D1 regime gate 12/12 worse; v6 H4 bias dead), so the expectation for the EMA candidate is negative; the FVG candidate is a retracement entry where a discount/premium filter is at least mechanically coherent.

## Mechanics (fixed a priori)

- New `truth/ranges.js`: for each bar, the prior completed calendar day / ISO week (Mon–Sun) / calendar month high–low, computed once per asset from the full primary series (UTC boundaries; a period is "completed" when the bar's timestamp is past its end; assets with session gaps simply use the bars that exist). Exposed to strategies through the harness `ctx` (same pattern as `ctx.regime`/`ctx.atr`) — window-size independent, no lookahead (only completed periods).
- New independent strategy param `range=D|W|M` (orthogonal to `gate`) in `ema_trend` and `fvg_fill`: after direction is determined, BUY requires close < mid(prior range), SELL requires close > mid. Bars with no completed prior period (series start) → signal suppressed. Loud validation of the param value.
- No other parameter changes. No new selection. The candidates stay EXACTLY as frozen; wave 6 only measures the filtered variants beside them.

## Grid (8 runs + existing baselines)

> **Amendment (2026-07-05, pre-run):** the user proposed a TF ladder — the range period should sit one step above the entry TF (M5→H1, M15→H4, H1→D, H4→W, D→M). Added `range=H4` (prior completed UTC 4-hour bucket) so the ladder cell exists for the M15 candidate. The user-predicted "ladder cells" are marked below; the other cells measure whether the ladder beats its neighbors.

1. Crypto candidate `strategy:ema_trend?fast=20&slow=50&stopatr=2&gate=volexp` H4 3,3,3 × `range` ∈ {D, **W (ladder)**, M} — 15 crypto assets.
2. Stocks candidate `strategy:fvg_fill` M15 trail × `range` ∈ {**H4 (ladder)**, D, W, M} — 7 US stocks.
Baselines = the ungated candidate runs already archived (wave-2 `ema20_50-H4-333-volexp`, wave-5 `fvg_fill-M15-trail-none`). Flags identical (`--window=512 --maxbars=240 --end=2026-03-31`, conservative costs).

## Judgment (pre-registered)

Paired fold comparison, walk-forward folds F1–F5 (fixed configs — no selection step): per candidate and per range TF, pooled class net PF per fold vs the baseline's same-fold net.

- "Makes a difference (positive)": pooled all-fold net improves AND ≥3/5 folds improve AND the filtered variant keeps ≥50% of baseline trade count (a filter that deletes the sample proves nothing).
- "Hurts": pooled net worsens.
- Otherwise: no material difference.

Geometry (tf/stop/bracket/maxbars) is unchanged, so existing matched null floors continue to apply as context. **No holdout exists for wave 6** (spent in wave 3, weakened gate spent in waves 4–5) — declared: any positive result is a forward-paper hypothesis only and must NOT replace the frozen candidates; it may run as a parallel paper variant in Phase 2.

## Multiple comparisons

6 variants × 2 candidates' classes = 6 paired tests, no selection. Reported as-is with the paired structure carrying the inference. (Amended to 7 with the ladder H4 cell.)

---

## Wave 6b addendum (2026-07-05, pre-run): discarded strategies inside the range structure

User question: "how do the discarded strategies behave in the range structure?" — a direct test of the wave-6 mechanism claim (range context helps retracement/reversal entries, hurts trend/breakout entries). If the mechanism is real, it must generalize to strategies we discarded, in the predicted DIRECTIONS:

Predictions registered before running: liq_sweep (reversal) IMPROVES; ob_retest (retracement) IMPROVES; donchian (breakout control) WORSENS; ema_trend on fx (trend) WORSENS. fx cells stay net-dead regardless (cost floor) — direction of change is the test there, not profitability.

Mechanics: the same `range=` block added to `liq_sweep`, `ob_retest`, `donchian` (mirroring the ema_trend/fvg_fill implementation, one pinning test each). Same paired-fold judgment as wave 6.

Grid (10 variants; baselines from wave-5/wave-2 archives, donchian baselines run fresh):
- liq_sweep M15-trail stocks × {H4, D}; liq_sweep H1-trail fx × {D, W}
- ob_retest H1-trail-kz fx × {D, W}; ob_retest H1-trail-none stocks × {D, W}
- ema_trend 20/50 H1-333-none fx × {D, W} (baseline = wave-2 archive)
- donchian(20) H1-333-none: fresh baselines fx + stocks, × {D, W} each

No holdout exists; outcomes are mechanism evidence and (at best) paper-variant hypotheses. Classes judged separately (fx, stocks).
