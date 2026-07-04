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
