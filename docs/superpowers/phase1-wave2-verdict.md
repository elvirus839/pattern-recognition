# Phase 1 — Wave 2 Research Verdict (2026-07-04)

## Outcome

**No config advances. The Apr–Jun 2026 holdout stays sealed.**

Wave 2 ran the pre-registered program (plan: `docs/superpowers/plans/2026-07-04-phase1-wave2.md`): 36 configs (EMA {10/40, 20/50, 50/200} × brackets {2/2/2, 3/3/3, trail} × gates {none, volexp} × TF {H1, H4}) over the full 36-asset universe, judged per class against ≥5-seed matched null floors, with two pre-registered validation paths. The user mandate "different strategies per asset are fine" was implemented as Path B — per-asset config selection on a train window, judged once on a held-back test window.

The decisive result is the out-of-sample one:

- **Path B (train → test, the honest test): FAIL.** Pooled TEST net PF 0.982 (n=479). Classes: crypto 0.992, fx-metals 0.908, stocks 0.883 — all fail. Indices 1.126 "passes" but is a 2-asset concentration (STOXX50 + CAC40, same config) with SPX500 (0.29) and NAS100 (0.45) far below breakeven in the same class — not an advancement under any honest reading.
- **Train→test collapse is severe:** median TRAIN net 1.688 → median TEST net 0.927; 22/36 per-asset selections fall below breakeven out-of-sample. Giving each asset its pick of 36 configs is a machine for manufacturing in-sample edge — measured and confirmed here.
- **The screen and Path A looked spectacular and mean nothing by themselves:** 48 class-level screen passes, 40 surviving Path A split-half (final review recount; an earlier draft said 41). Path A splits the SAME window the screen selected on (both halves participated in selection), so its 85% hold-rate is in-sample persistence, not validation. Documented as a designed-in weakness of Path A; Path B is the binding test.

Everything was independently verified: a separate agent re-derived all 216 null floors, all 432 screen verdicts, all Path A/B numbers from the raw per-trade CSVs with independent code — zero mismatches (`.superpowers/sdd/wave2-verification-report.md`). Artifact checks: no pooled-PF single-asset domination in the top passers (leave-one-out holds), mark-to-close exits ≤1.9% of trades, entry counts identical across brackets as required, and **zero of 274,818 trades fill or exit at/after 2026-04-01** — the holdout is airtight.

## Null-floor headline (why matched nulls saved us again)

Trail exits capture drift: random entries with a 2R trail on H4 stocks run gross PF up to **1.74 (META), 1.35 (GOOG)** — net ABOVE 1.0. On the TEST window, XAUUSD H1-trail random entries net 1.26–1.50 (gold run). Any fixed-PF threshold would have "passed" dozens of drift-capture configs. Per-asset seed spreads (5 seeds) are in `wave2_analysis.json` (`seedSpreads`).

Full tables: `wave2_analysis.json` + archived summaries in `docs/superpowers/phase0-results/wave2/` (36 config summaries, `nulls.log`, `wave2_testnulls.log`).

## What wave 2 actually taught

1. **The wave-1 ema_trend lead did not re-derive as a tradeable effect.** On the full universe with honest OOS separation, generic EMA-cross trend following nets ≈ its costs. Wave-1's "first null-beating gross" was real but not robust.
2. **One genuine OOS signal worth carrying forward:** the European-index cluster. STOXX50 TEST net 1.906 (gross 2.012 vs matched TEST null 1.064) and CAC40 1.688 (1.777 vs 0.955) — both beat their own drift-adjusted nulls, same config (`ema20_50-H1-trail-volexp`), and DAX40/FTSE100 selections also tested >1 (small n). US indices simultaneously failed hard. n≈50 combined — a hypothesis, strictly.
3. **volexp gate has value, D1 regime gate stays dead.** volexp variants dominate their `none` twins in most surviving cells (opposite of wave-1's D1 gate, which lost 12/12).
4. **Trail ≥ fixed brackets for trend entries in-sample, but the null floor rises with it** — most of trail's apparent edge is drift the null also captures.
5. **Per-asset selection needs multi-fold discipline.** A single train/test split with 36 choices per asset overfits; anything of this shape must chain several folds (wave-3 design).
6. **FTSE100 H1** was generated from its M5 data (Dukascopy H1 gap, `run_wave2_ftse.sh` supplement); its null lines appear twice in `wave2_nulls.log` (byte-identical duplicates from a double-launched supplement — verified harmless, means unchanged).

## Multiple-comparisons accounting

36 configs × 4 classes = 144 class-level screen shots (plus 36×36 per-asset train selections in Path B). The screen produced 48 passes exactly as chance + shared-entry correlation would allow; the pre-registered OOS gates (Path B pooled net, per class) are what refused them. The reported EU-index lead is best-of-many and carries that caveat explicitly into wave 3.

## Wave-3 trigger

The user pre-authorized wave 3 on a no-advancement outcome ("take the liberty to figure out what works — we need profitable strategies before platform build"). Wave-3 pre-registration: `docs/superpowers/plans/2026-07-04-phase1-wave3.md` — written and committed BEFORE any wave-3 computation, per protocol. Its two arms:

1. **Rolling-origin walk-forward re-analysis of the existing wave-2 trade archive** (no new simulation): chained folds, selection frozen per fold on prior data only, judged on the union of all OOS folds — kills the single-split luck factor that Path B still allowed.
2. **EU-index trail-volexp focused re-derivation** across all four European indices with fold-chained OOS and matched nulls.

Holdout remains sealed until something passes a full multi-fold OOS screen.
