# Phase 1 — Lineage Verdict: v4, v5, v9 through the truth harness (2026-07-04)

## Conclusion

**The lineage is closed.** Every remaining engine version — v4 (baseline), v5 (10 ICT improvements), and v9f (regime/volume-profile research engine, lookahead-fixed) — shows no tradeable information under honest simulation. Combined with Phase 0's v6 verdict, all measurable versions of the PatternScout engine family (v4, v5, v6, v9) are now confirmed at or below their random-entry null floors, before costs. v7/v8 were excluded by design: they require M1 data that doesn't exist for prop assets, and M1 cost drag is strictly worse than the M5 drag that already kills everything — no outcome could change a decision.

Nobody needs to revisit these engines. The concepts (OB/FVG confluence, kill zones, 5-gate regime filtering) were measured, not just doubted.

## Results (gross PF / net PF, conservative costs)

### Long history (crypto 2020→, prop 2022→, screening-grade sample sizes)

| Engine | Crypto (5 assets) | FX+metals (4) | Indices (2) | Total trades |
|---|---|---|---|---|
| v4 | 0.81–0.88 / 0.10–0.33 | 0.84–0.88 / 0.23–0.46 | 0.84–0.85 / 0.43–0.47 | ~279,000 long-run (293k incl. frozen) |
| v5 | 0.80–0.86 / 0.08–0.26 | 0.73–0.77 / 0.10–0.28 | 0.73–0.75 / 0.26–0.27 | ~190,000 |
| v9f | 0.59–0.70 / 0.04–0.12 | 0.58–0.85 / 0.05–0.17 | 0.71 / 0.17–0.22 | ~8,700 |

Reference: Phase 0's M5 1-ATR null floor is 0.74–0.84 gross; v4's stops run ~1–1.5 ATR (median GBPJPY stop 0.13 JPY), where the interpolated floor is higher still. Read: v4 ≈ null, v5 ≈ null-or-below, **v9f distinctly below null — its gates select entries that are worse than random**.

### Frozen window (Dec 2025 – Mar 2026, legacy-comparable)

- v4: matches legacy trade-count ballpark (hundreds–thousands per asset); gross 0.73–0.94 with only ES/NQ (195/197 trades) above 1.0 at 1.12/1.13 — refuted by their own long runs (0.84–0.85).
- v5: gross 0.38–1.53 (ES 0.383 on 15 trades); the flickers (NQ 1.53 on 17 trades, XAGUSD 1.31 on 46) are the same small-sample noise Phase 0 documented for v6 — all die on 2022–2026 data.
- v9f: **still produces 0 forex signals** (GBPJPY/USDJPY/EURUSD/GBPUSD) on the frozen window, confirming the legacy "0 signals" diagnosis wasn't the lookahead bug; tiny counts elsewhere (8–72), gross 0.40–1.18.

## Notes

- v9f = engine_v9 with exactly one change: the volume profile no longer reads the bar after the signal bar (`engine_v9f.js`, commit `dcad8c5`). Its other design flaws (dead regime gate, an imbalance fill-check that is provably always true — documented in `.superpowers/sdd/task-2-report.md`) were deliberately left as-is: this measures v9 as designed.
- Track A ran without `--end` gating (the flag didn't exist yet when runs launched); these are dead engines, so holdout contamination is irrelevant to future decisions — noted for completeness.
- Full per-asset tables: `docs/superpowers/phase0-results/lineage/*.json`; per-trade CSVs in `v5/js/truth_report/lineage_*/`.

## Consequence

The only live research lead in this repo is the one wave 1 produced (`docs/superpowers/phase1-wave1-verdict.md`): simple trend-following entries with symmetric 2R brackets, which beat their matched nulls gross on 4/6 screening assets — something no engine version ever did.
