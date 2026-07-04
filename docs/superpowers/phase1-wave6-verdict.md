# Phase 1 — Wave 6 Verdict: Premium/Discount Range Context (2026-07-05)

## Question

"With the strategies we fixed, does trading within monthly/weekly/daily ranges make a difference?" — plus the user's ladder refinement (range period one step above entry TF: M15→H4, H4→W).

## Result (paired folds vs the frozen candidates' archived baselines)

Baselines cross-check exactly against the two prior independent verifications (crypto 1.238/n=422; stocks per-fold 1.19/1.19/1.26/1.06/1.46) — the new ctx plumbing changed nothing with `range` unset (sentinel exact, suite 159/159).

### Crypto EMA candidate (trend entries): the filter HURTS — all three range TFs

| range | pooled net (base 1.238) | retention | folds improved |
|---|---|---|---|
| D | 0.693 | 5% | 2/5 |
| W (ladder) | 1.174 | 13% | 2/5 |
| M | 0.890 | 46% | 0/5 |

As predicted from wave-1's D1-gate result: trend-following entries occur in premium by construction (EMA crosses up after price has run); demanding discount deletes exactly the trades that work. **Do not add range filters to the crypto candidate.**

### Stocks FVG candidate (retracement entries): quality UP, frequency DOWN — no verdict flip under the pre-registered rule

| range | pooled net (base 1.204) | retention | folds improved |
|---|---|---|---|
| H4 (ladder) | **1.424** | 21% | 3/5 |
| D | **1.382** | 31% | **4/5** |
| W | 1.208 | 43% | 3/5 |
| M | 1.090 | 48% | 1/5 |

The pre-registered POSITIVE verdict requires ≥50% trade retention — none qualifies, so the binding answer is "no material difference" (H4/D/W) and "hurts" (M). But the raw structure is real and consistent: for the retracement strategy, tighter/faster ranges improve per-trade quality monotonically (H4 +0.22 PF, D +0.18 with 4/5 folds improving, still n≈700–1100 trades), while the monthly range is too stale to mean anything. The user's ladder intuition is **directionally supported for retracement entries and refuted for trend entries.**

## Disposition (protocol-honest)

- The retention rule exists to stop "filter deletes the sample" claims; it binds. The frozen candidates stay frozen.
- `fvg_fill + range=D` (and the H4 ladder cell) are promoted to **parallel paper variants** for Phase 2 — explicitly allowed by the prereg ("may run as a parallel paper variant, must not replace the frozen candidates"). Forward paper data decides, since no holdout remains.
- One more comparison acknowledged: 7 paired cells; the D-cell's 4/5-fold improvement is the strongest and still post-hoc relative to the wave-5 selection.

Artifacts: `truth_report/wave6/`, `wave6_analysis.json`, analyzer `truth/wave6_analyze.js`; range machinery commits 095cdb1 + 8b3f9da (159/159 tests).

---

## Wave 6b — discarded strategies inside the range structure (2026-07-05)

All four pre-registered directional predictions confirmed (paired folds, same rule):

| Family (type) | Class | Best range cell | Baseline → filtered net | Verdict |
|---|---|---|---|---|
| liq_sweep (reversal) | stocks M15 | **H4 (ladder): POSITIVE** | 1.194 → 1.215, 4/5 folds, 77% retention | improves ✓ (as predicted) |
| liq_sweep (reversal) | fx H1 | W: POSITIVE | 0.936 → 0.950, 3/5, 67% | improves ✓ — still net-dead |
| ob_retest (retracement) | stocks H1 | **D: POSITIVE — 1.068 → 1.311, improves 5/5 folds, 61% retention** | | improves ✓✓ (strongest cell of the wave) |
| ob_retest (retracement) | fx H1 kz | W: 1.060 → 1.165 (4/5) but 44% retention; D hurts | | mixed ✓ |
| ema_trend (trend) | fx H1 | both hurt | 1.080 → 0.956 (W) | worsens ✓ (as predicted) |
| donchian (breakout) | fx H1 | both hurt | 0.882 → 0.737 (W) | worsens ✓ |
| donchian (breakout) | stocks H1 | D range → **zero trades in 4 years** | | maximal contradiction ✓ (breakouts are never in discount) |

**Mechanism now measured twice, from both sides: premium/discount range context systematically improves counter-trend entries (reversal/retracement) and systematically destroys with-trend entries (trend/breakout) — 6/6 family-class cells in the predicted direction.**

**Does it help fx?** Directionally yes (both fx counter-trend families improve), materially no: fx stays under water after costs in every cell (best pooled net 1.165 on n=190, sub-bar retention; gross barely clears 1 anywhere). The fx cost floor, not the entry logic, remains the binding constraint. fx verdict unchanged: no strategy.

**New paper-variant (meets the full pre-registered POSITIVE bar):** `ob_retest?range=D`, H1 trail, US stocks — net 1.311, improves all 5 folds, retention 61%. Joins the Phase-2 parallel-paper roster (no holdout remains; forward data decides). Secondary observation (post-hoc, no selection discipline): the discarded `liq_sweep-M15-trail` stocks baseline is itself net 1.194 over 2,810 trades full-window — worth a paper slot as an observation-only variant.

Artifacts: `truth_report/wave6b/`, `wave6b_analysis.json` (gross PFs included for the fx cost-floor question); range param extended to liq_sweep/ob_retest/donchian in 17ac500 (168/168 tests, sentinel exact).
