# Phase 1 — Waves 4+5 Verdict: M15, ICT Primitives, and the Audacity Challenge Math (2026-07-05)

## Direct answers to the user's questions

### "15-min charts don't work?"
**Measured: no — for everything we tested.** Wave 4 ran 12 ema_trend configs on M15 for the 6 fx-metals: Mode A walk-forward pooled OOS net **0.894** (1/5 folds above water); Mode B could not find even one config with class-level train net > 1.0. Cost drag at M15 is 0.15–0.25R per trade (vs ~0.05R on H1) — it eats every candidate. Exception discovered in wave 5: M15 **works for US stocks with FVG fills** (below) because stock CFD/share costs per 2×ATR(M15) stop are proportionally small.

### "Do ICT / SMC concepts work?" (wave 5: 24 configs × 36 assets, isolated primitives, honest fills/costs/nulls, walk-forward)
- **Raw, unselected:** every primitive loses money everywhere — liq_sweep / ob_retest / fvg_fill pooled 0.84–0.87 net over 70k–220k trades. As blanket signals: **no**.
- **Order-block retests: no** (pooled OOS 0.955 even after walk-forward selection). The fx cell (`ob_retest-H1-trail-kz`) was the campaign's first stable fx selection (picked in all 5 folds, WF 1.060) and then **REFUTED on holdout (net 0.423)** — fx stays a graveyard in every family we've tried.
- **Liquidity sweeps: no general edge** (1.063 pooled, only stocks-flavored; fx 0.846).
- **Kill zones: no** — kz-gated pooled OOS 0.973 vs ungated 0.998. Helps fx slightly, hurts crypto/indices. (Consistent with Phase 0: kill zones were part of the refuted v5/v6 bundles.)
- **FVG fills: yes, narrowly — US stocks only.** `fvg_fill-M15-trail-none` on the 7 stocks: WF B:stocks 1.183 (4/5 folds), and this config's own pooled-stocks OOS is **>1 in 5/5 folds** (1.193/1.188/1.259/1.061/1.465). Holdout (weakened gate, declared): **CONFIRMED — net 1.401, gross 1.586 vs matched null 1.421, n=381, 100% coverage.** Verified independently to full precision; survives leave-one-out per asset (worst 1.251) and top-3 outlier-trade removal (1.244); net edge over the null's own net +0.145; ~1.3 trades per active stock-day, median hold ~23h — retail-executable. Caveats: drift-flattered quarter (the null itself netted 1.256), MSFT contribution ≈ pure drift, TSLA/GOOG below their nulls.
- **Confluence:** untested by design (components first, per prereg). With one surviving primitive, a wave-6 prereg may test confluence around FVG-on-stocks only.

### "Can I pass the Audacity Capital Ability Challenge?"
Rules (verify in your dashboard; from Audacity's knowledge center): Phase 1 +10% target / 7.5% daily / 15% max DD (static, floor = 85% of initial); Phase 2 +5% / 5% / 10%; unlimited time; ≥4 trading days per phase; EAs allowed; MT5.

Monte Carlo (10k seeded bootstrap paths per cell, honest walk-forward OOS trade pools only, fixed-fractional sizing, static floors, `truth/prop_mc.js`):

| Pool (net PF) | risk 0.5% | risk 1% | risk 1.5% |
|---|---|---|---|
| Zero-edge baseline (rules alone) | 37.9% | 36.5% | 34.8% |
| fx-metals best WF pool (1.113 — holdout-REFUTED) | 70.5% | 54.9% | 47.1% |
| Crypto candidate (1.238, Binance costs) | 89.8% | 70.5% | 60.1% |
| Crypto candidate +0.10R CFD costs (1.088) | 64.8% | 51.0% | 43.0% |

(Cells = P(pass both phases); expected attempts ≈ 1/P. 2% risk violates the daily-DD sizing constraint.)

**Read this honestly:** the generous rules alone give ~37%. On currencies we have NO strategy with demonstrated edge — an fx-only attempt is a subsidized coin flip, not a plan. The realistic route to passing AND keeping the funded account: check whether your Audacity account offers **stock CFDs and/or crypto CFDs**. If yes, the two strongest candidates (FVG-M15-stocks, ema-H4-crypto) at 0.5–1% risk give the best defensible odds (≈2 attempts expected worst case); if it's strictly currencies, my recommendation is to hold the challenge until something fx survives a full chain — burning it now has negative expected value beyond the ~37–55% luck band.

## Chain of custody

- Preregs committed before computation: `2026-07-04-phase1-wave4-fx-m15.md` (91754e7), `2026-07-04-phase1-wave5-ict-primitives.md` (91754e7; ratified-semantics addendum 9eaccf6 pre-grid).
- ICT modules opus-reviewed pre-grid (lookahead differential probes: 0 mismatches over 13k windows; window-slide/double-fire probes clean); ratified semantics pinned by tests (suite 138/138).
- Wave-5 selections frozen+committed (e65c720) before holdout runs; all walk-forward and holdout numbers reproduced independently, 0 mismatches (`.superpowers/sdd/wave5-verification-report.md`).
- Weakened-gate caveat: the Apr–Jun window was partially exposed by wave-3's unseal (different configs/TFs — declared in both preregs).
- `prop_mc.js` is advisory decision-math (i.i.d. bootstrap — ignores regime clustering, so real-world pass odds are worse in bad quarters than the table suggests); sanity-anchored against the gambler's-ruin closed form.

## Candidate roster after five waves

1. **B:crypto** — `ema_trend 20/50, 2×ATR, 3R, volexp, H4`, 15 crypto assets (wave 3; holdout net 2.278, n=42).
2. **A:stocks** — per-asset ema portfolio (wave 3; holdout net 2.151, n=38; weakest — small n, GOOG-heavy).
3. **B:stocks-FVG** — `fvg_fill, M15, trail, no gate`, 7 US stocks (wave 5; holdout net 1.401, **n=381**, 5/5-fold consistency; statistically the best-supported).
- fx-metals: nothing survives (ema/M5/M15/H1/H4, ICT primitives, kill zones — all refuted). Indices: nothing survives.

All three are candidates pending forward paper confirmation — the Phase 2 platform's first job.
