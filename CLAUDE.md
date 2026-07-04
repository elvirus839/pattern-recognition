# PatternScout — Project State (updated 2026-07-05)

> This file is the session-boot handover. The version that described v6 as
> "production-ready" was refuted by measurement in July 2026 — do not trust
> any older copy. Authoritative detail lives in `docs/superpowers/`.

## Where the project stands

**Phase 0–1 (research) COMPLETE. Phase 2 (paper platform) SPECCED, PARKED awaiting user review of the spec.**

- Every legacy engine (v4, v5, v6, v9) measured at/below random-entry null on real data (~615k+ trades). The legacy backtester was structurally broken (costs ~10,000× off, fantasy fills). Never trade or trust `backtest_real.js` results.
- A truth harness was built instead: `v5/js/backtest_truth.js` + `v5/js/truth/` (fills/exits/costs/nulls/regimes/strategies; 168 tests green via `node --test truth/test/*.test.js` from `v5/js` — glob form only on this Node).
- Six research waves ran under pre-registration discipline. Verdicts in `docs/superpowers/phase1-wave*.md`, plans in `docs/superpowers/plans/`, result archives in `docs/superpowers/phase0-results/`, execution ledger in `.superpowers/sdd/progress.md` (the recovery map — read it first when resuming work).

## The validated roster (FROZEN — do not modify)

| Book | Config | TF/bracket | Assets | Status |
|---|---|---|---|---|
| crypto-ema | `strategy:ema_trend?fast=20&slow=50&stopatr=2&gate=volexp` | H4, 3,3,3 | 15 crypto | candidate (holdout net 2.278, n=42) |
| stocks-ema-A | per-asset slugs in `v5/js/wave3_holdout_selections.json` | per-asset | 7 US stocks | candidate (2.151, n=38) |
| stocks-fvg | `strategy:fvg_fill` | M15, trail | 7 US stocks | candidate (1.401, n=381; best-supported) |
| + variants | `fvg_fill?range=D`, `fvg_fill?range=H4`, `ob_retest?range=D` (H1 trail), `liq_sweep` (observe) | | 7 US stocks | paper-only variants |

- **fx-metals and indices: NO strategy — abstain.** Every family/TF refuted (incl. ICT primitives, kill zones, M15).
- Measured mechanism: premium/discount range context helps counter-trend entries, destroys trend/breakout entries (waves 6/6b, 6/6 directional predictions confirmed).
- The Apr–Jun 2026 holdout is **SPENT**. Never re-test on it. Forward paper data is the only valid next evidence.

## Binding rules (non-negotiable)

1. Pre-registration before any research run; matched-geometry random-entry nulls (floors vary with stop/bracket/TF — fixed PF thresholds are banned).
2. Legacy files read-only: `engine_v4/5/6/9.js`, `backtest_real.js`, `data_pipeline/data/`, `real_results_cache.json`.
3. Any package command wrapped with `sfw`; exact pins; `--ignore-scripts`; lockfiles committed. Current runtime dependency count: zero (keep it that way where possible).
4. Regression sentinel after touching harness code: `node backtest_truth.js --datadir=../data_pipeline/data --assets=XAGUSD --out=truth_report/regress` must print `trades=26 netPF=1.132`.
5. Harness conventions: `--window=512 --maxbars=240 --end=<gate>`; conservative-taker costs primary; seeds {42,1337,7,2024,555}.
6. Backtest stops fill AT the stop through gaps (optimistic). The Phase-2 paper engine must fill gapped stops at the open.

## Phase 2 — next action when resuming

Spec (user decisions incorporated, committed): `docs/superpowers/specs/2026-07-05-phase2-paper-platform-design.md` — zero-dependency Node daemon reusing `truth/strategies/` modules verbatim, Binance + delayed Dukascopy feeds, crash-only JSONL journal, weekly divergence self-audit, localhost dashboard, 0.5%/6% risk defaults, golden parity test as launch gate.

**Pickup sequence:** (1) user reviews/approves the spec (or requests changes); (2) invoke `superpowers:writing-plans` for the implementation plan; (3) execute via `superpowers:subagent-driven-development`. Nothing is built under `platform/` yet.

Deferred by design: MT5/prop EA export (Phase 2b), live venue adapters + key vault (Phase 3), Audacity challenge attempt (recommendation on record: only with stock/crypto CFDs, 0.5–1% risk; fx-only = subsidized coin flip — see `docs/superpowers/phase1-wave45-verdict.md`).

## Data

- `v5/data_pipeline/data_long/` (git-ignored): Binance crypto 2020→2026-06, Dukascopy fx/indices/stocks 2022→2026-06 (M5+H1; FTSE100 H1 generated from M5). Refresh: `python fetch_long.py` (crypto) + `node tools/fetch/fetch_dukascopy.mjs`.
- `v5/data_pipeline/data/` (frozen legacy window, read-only).

## Tooling quick reference (all from `v5/js`)

- Backtest: `node backtest_truth.js --datadir=../data_pipeline/data_long --assets=... --engine="strategy:<name>?k=v" --tf=H1 --bracket=3,3,3 --maxbars=240 --window=512 --end=2026-03-31 --out=truth_report/<name>`
- Nulls: `node truth/null_baseline.js ... --stopatr=2 --bracket=trail --maxbars=240 [--start --minbars]`
- Walk-forward: `node truth/wave3_analyze.js --dir=<runs> --out=<json>`; paired range cells: `truth/wave6_analyze.js [--cells=b]`
- Prop math: `node truth/prop_mc.js --pool=<netR.json> [--zeroedge=1]`; pools via `truth/extract_pool.js`
