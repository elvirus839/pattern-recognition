# Phase 1 — Wave 3 Verdict: Walk-Forward + Holdout Unseal (2026-07-04)

## Outcome

**Two candidates survive the full pre-registered chain** (screen → rolling walk-forward → sealed-holdout confirmation). This is the campaign's first result that is allowed to reach paper trading. It is NOT a proven edge — the holdout is 3 months and thin — but every gate it passed was written down before it was run.

| Cell | Walk-forward (5 folds) | Holdout Apr–Jun 2026 | Verdict |
|---|---|---|---|
| **Mode B crypto** — `ema20_50-H4-333-volexp`, one config for all 15 crypto assets | pooled OOS net 1.238, 3/5 folds > 1 | net **2.278**, gross 2.420 vs matched null 1.022, n=42 | **CONFIRMED (candidate)** |
| **Mode A stocks** — per-asset configs (AAPL/NVDA/META H1; MSFT/TSLA/AMZN H4-trail; GOOG H1-trail) | pooled OOS net 1.209, 3/5 folds > 1 | net **2.151**, covered gross 2.099 vs null 0.906 (79% coverage), n=38 | **CONFIRMED (candidate)** |
| Mode A crypto | 1.117, 4/5 | net 0.917; gross 1.015 BELOW null 1.144 | INCONCLUSIVE |
| Mode A indices | 1.138, 4/5 | net 0.579 | REFUTED |
| Mode B fxmetals | 1.113, 3/5 (knife-edge) | net 0.572 | REFUTED |
| Mode B stocks | 1.036, 3/5 (GOOG-fragile) | net 2.699 but 0% null coverage | INCONCLUSIVE (capped by amendment) |

Arm 2 (EU-index `ema20_50-H1-trail-volexp` stability): **FAILED** — pooled 0.925, above water in only F5. The wave-2 STOXX50/CAC40 lead was window-local. Hypothesis closed.

## Chain of custody

- Wave-3 plan pre-registered before any computation (`docs/superpowers/plans/2026-07-04-phase1-wave3.md`, commit `b876d9d`); one amendment (holdout null-coverage mechanics, direction-neutral) documented in-place before floors were read.
- Walk-forward: pure re-analysis of the wave-2 archive (no new simulation); selection per fold uses only pre-fold fills. Independently verified — 0 mismatches across 1200+ values (`.superpowers/sdd/wave3-verification-report.md`).
- Holdout selections frozen and committed (`3f387ab`, `wave3_holdout_selections.json`) BEFORE any post-2026-04-01 data was evaluated. Unsealed once, for the six passing cells only.
- Holdout judgment independently verified to full float precision, including selection-argmax spot-checks, zero fillTime leakage, and hand PF sums: A:stocks up/dn = 45.3191/21.0649; B:crypto = 52.3313/22.9735 (`.superpowers/sdd/wave3-holdout-verification.md`).
- Sensitivity: dropping the single largest trade — B:crypto 2.278→2.149, A:stocks 2.151→1.687. Neither confirmation flips.

## Honest caveats (all load-bearing for what happens next)

1. **Samples are thin.** 42 and 38 trades over 3 months; per-asset counts 0–14; several 99-cap cells (all-winner assets with 1–3 trades). Directional, not proof.
2. **Recency was weak before the holdout was strong.** Both confirmed cells were net-losing over Jul-2025→Mar-2026 (B:crypto 0.878, A:stocks 0.732) and then very strong in Apr–Jun 2026. That is high regime-variance, not steady edge. Expect drawdown stretches measured in quarters.
3. **A:stocks null coverage is 79%** — H4 stock geometries cannot support a matched null in a 3-month window (128 bars); the uncovered trades include its 99-cap winners.
4. **Menu bias remains.** The 36-config menu was fixed by wave-2's design; fold-chaining removes single-split luck, not menu-level selection. 8 binding cells were tested; 2 confirmed — plausible under edge, not impossible under luck.
5. **B:crypto is the structurally stronger candidate:** one config (`ema20_50-H4-333-volexp`) chosen identically in ALL five folds and in the frozen final selection, 100% null coverage, holdout beats its null by 1.4×, and it survives single-trade removal comfortably.

## Consequence — what the bot gets

Per the user's directive (per-asset/per-class strategies allowed; profitable strategies gate the platform build):

- **Trade candidate #1 (paper):** crypto class, `strategy:ema_trend?fast=20&slow=50&stopatr=2&gate=volexp`, H4, bracket 3/3/3, all 15 crypto assets, conservative-taker cost assumptions.
- **Trade candidate #2 (paper):** stocks class, per-asset frozen selections from `wave3_holdout_selections.json` (A:stocks entry).
- **Everything else stays research.** fx-metals and indices have NO surviving strategy — the bot should not trade them yet (abstention is a position).
- **Phase 2 (platform build) is now justified**: the paper-trading engine is the genuine next confirmation step — 3-month holdout confirmation is too thin to fund; live-paper forward data is the only way to grow the sample without contaminating anything.

## Final-review caveats (2026-07-04, `.superpowers/sdd/final-review-w2w3.md` — Ready, 0 Critical / 4 Important)

1. **Gap-through stops are booked at the stop price** (ladder and trail alike) — optimistic through opening gaps. Matched nulls share the bias where covered, but absolute PFs are inflated, most for A:stocks' 8 null-uncovered H4 trades. **Phase 2 requirement: the paper engine must fill gapped stops at the market open price, not the stop price.**
2. The holdout coverage amendment was eligibility-expanding in form (committed with the unseal, though the freeze-committed judge yields identical verdicts); an exhaustive flip-trace found no defensible parameterization that turns any refuted/inconclusive cell into CONFIRMED.
3. The wave-3 walk-forward is weak-form pre-registration (its 3-of-5 fold rule was outcome-decisive and written after wave-2 results were known); the sealed holdout was the sole strong gate — it held, and it is now spent.
4. Trust ordering: **B:crypto > A:stocks**. A:stocks additionally rests on the coverage threshold, the gap-optimistic uncovered trades, and one 9.8R GOOG trade — paper-trade it with correspondingly smaller size/expectations.

Result archives: `docs/superpowers/phase0-results/wave3/` (analysis JSONs, holdout runs' summaries, null logs, verdict JSON).
