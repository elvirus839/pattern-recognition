# PatternScout → 24/7 Trading Platform — Design

**Date:** 2026-07-03
**Status:** Draft — awaiting user approval
**Scope of this spec:** Phase 0 (truth pass) and Phase 1 (strategy core rebuild) in full detail; Phases 2–4 (engine, webapp, live connectors) as decomposition outline, each getting its own spec later.

---

## 1. Context

The repo contains a 9-version ICT signal engine (order blocks, FVG, HTF bias, kill zones) with a Node backtest harness, a stub MQL5 EA, and a Python data pipeline. Project docs claim v6 is "production-ready, validated on real data" (PF 1.2–1.5 across prop + crypto assets).

A full-codebase recon (2026-07-03, 8 parallel readers) found the validation does not hold:

| # | Finding | Impact |
|---|---------|--------|
| 1 | Cost formula bug (`backtest_real.js:157`, stray `*0.0001`) | All backtests effectively frictionless; marginal PFs (1.2–1.3) may be < 1.0 net of real costs |
| 2 | Limit entries assumed filled without touch validation | Optimistic bias on every zone-based trade |
| 3 | PropTP simulated as 50% @1R + 50% @2R (hardcoded), not the documented 50/30/20 @1R/1.5R/2R | Published numbers correspond to a different exit model than the spec/EA |
| 4 | HTF bias lookahead: H1 bars (open-timestamped) filtered by `time <= now` | Up to ~55 min of future data in the bias on every scan |
| 5 | Weekend filter drops Sat/Sun bars for 24/7 crypto (~28% of data) | Distorted crypto results, price teleports across artificial gaps |
| 6 | ES/NQ data mixes SPY/QQQ ETF prices (M5) with index prices (H1/D1) | HTF spatial logic compares incompatible units |
| 7 | v6 scoring gate vacuous for non-crypto (context bonuses 35 ≥ A threshold 32); zones duplicated 3×; mitigated zones still score; output depends on call cadence | The "confluence grading" layer does almost nothing; engine repaints |
| 8 | MQL5 EA is a non-trading, non-compiling stub; risk/execution layers exist only in old zips | No live execution path exists today |
| 9 | Data ends 2026-03-17 (~108 days stale); backtest window is a single 90-day regime | Edge never tested out-of-sample or across regimes |

**Conclusion:** v6's edge is *unproven, not disproven*. The detector concepts survived two engine versions and two asset classes — worth rescuing. Everything else gets rebuilt.

**Honest framing (constraint on all phases):** no system guarantees prop-firm passes or consistent profit. The deliverable is: measured, net-of-cost, out-of-sample-validated expectancy + strict risk control + reliable execution. If validation shows no net edge, the correct output is "do not trade this" plus a research loop — not a prettier dashboard.

## 2. Goals and non-goals

**Goals (whole project):**
1. Establish, with sound methodology, whether the strategy family has net-of-cost edge, per asset, per direction, per market regime — on years of data, not 90 days.
2. Rebuild the strategy + backtest core into typed, tested, reusable packages that later run unchanged in a 24/7 engine.
3. Build a private-server webapp (config, monitoring, kill switch) around that engine — paper first, then live: prop firm via MT5 first, crypto CEX second.
4. Keep an auditable trail: every result reproducible from pinned data + config hash.

**Non-goals (for now):**
- On-chain/DEX trading — deferred until prop + CEX run well (user decision).
- ML/model-based strategies — out of scope until the rule-based core is validated.
- The old Chrome extension — untouched, read-only.
- Fixing v7/v8/v9 research engines — v9 ideas are ported selectively into the new core instead.

## 3. Decisions already made

| Decision | Source |
|----------|--------|
| Strategy validation before platform build | User |
| Long, multi-regime data sample (not 90 days) | User |
| Venue priority: prop MT5 → crypto CEX → on-chain (deferred) | User |
| Hybrid path: patch old harness for a fast verdict, then clean rebuild | Default (user AFK) — confirm |
| Deployment-agnostic Docker Compose; develop + paper locally first | Default (user AFK) — confirm |
| Old code stays read-only reference; new code in new top-level dirs | Recommended |
| PropTP exits (50/30/20 + BE after TP1) retained as the baseline exit model, but re-simulated correctly | Recon: BE mechanism is a structural profit pillar (~32% of trades bank +0.5R) |
| EURUSD/GBPUSD kept only as control assets (never profitable in any version) | Prior evidence, kept as negative controls |
| Prop-firm rules are **config profiles**, not hardcoded — any firm supportable (daily/total DD, reset timezone, news blackouts, consistency rules per profile) | User (2026-07-03) |
| Crypto supports **both spot and perpetuals**, on **MiCA-compliant EU venues** via an exchange-abstraction layer (Kraken, Bybit, OKX, Coinbase class — verify current authorizations at Phase 3 build time; Binance stays data source only until licensed). Perp cost model includes funding rates | User (2026-07-03) |
| Webapp stack: Fastify + React SPA + SQLite (user has no preference; criteria = reliable and fast) | User (2026-07-03) |
| Supply-chain security policy (§10) — all package-manager commands wrapped with Socket Firewall (`sfw`) | User (2026-07-03) |

## 4. Phase map

```
Phase 0  Truth pass          patch old harness + long data → honest v6 baseline    (this spec)
Phase 1  Core rebuild        TypeScript packages: data/backtest/strategies/report  (this spec)
Phase 2  Engine + webapp     24/7 runtime, paper trading, config UI, secrets       (own spec)
Phase 3  Live connectors     MT5 bridge/EA rebuild, Binance CEX adapter            (own spec)
Phase 4  On-chain            deferred                                              (own spec)
```

Each later phase starts with its own brainstorm → spec → plan cycle, informed by the previous phase's measured results.

## 5. Phase 0 — Truth pass on the existing harness

Purpose: cheapest possible honest answer to "does v6 have edge net of friction, across regimes?" before investing in the rebuild. Also produces the regression baseline the rebuild is compared against.

### 5.1 Data acquisition (new `data_v2/` directory; old `data/` backed up, never overwritten)

- **Backup first:** copy `v5/data_pipeline/data/` → `v5/data_pipeline/data_2026q1_frozen/`. `fetch_data.py` overwrites CSVs with a rolling window; the Dec–Mar window must be preserved as the regression baseline.
- **Crypto (Binance, keyless):** full listing history M5 + H1 for BTCUSDT, ETHUSDT, SOLUSDT (2020→now), WIFUSDT, JUPUSDT (2024→now). Extends the existing paginated fetcher with date-ranged start.
- **Forex/metals/indices (Dukascopy, keyless):** M1 → resampled M5/H1 for GBPJPY, USDJPY, XAUUSD, XAGUSD, EURUSD + GBPUSD (controls), and index CFDs (USA500/USATECH) for ES/NQ — 2022→now (≥4 years where available). Solves both the stale-data and the ES/NQ unit-mismatch problems (one instrument per asset across all timeframes).
- **Integrity checks:** per file — monotonic timestamps, gap census vs expected session calendar, OHLC sanity (H ≥ max(O,C), L ≤ min(O,C)), volume presence flag. Written next to each CSV as a `.meta.json` (row count, first/last ts, sha256).
- **Regime tagging:** D1-derived regime series per asset (trend up / trend down / range, via ADX(14) + 50-day MA slope) stored once, joined into reports. Gives the "different stages of the market" split the user asked for.

### 5.2 Minimal harness patches (in place, `v5/js/`, guarded by `--fixed` flag so legacy mode remains reproducible)

1. **Costs:** replace the broken formula with a per-asset cost table (spread in price units + commission + slippage, sourced from FTMO/Binance published specs), applied on entry and exit in R units. Config file, not constants.
2. **Entry fills:** limit entries fill only if a later bar trades through the limit price within a validity window (12 bars, matching zone expiry); otherwise the signal is recorded as `unfilled`.
3. **PropTP:** implement the actual 50/30/20 @ 1R/1.5R/2R + BE-after-TP1 model; keep the old two-leg model available for comparison.
4. **HTF lookahead:** filter H1 bars by `barOpenTime + 3600 <= now` (closed bars only).
5. **Weekend filter:** apply only to non-crypto assets.
6. **Metrics:** long/short split (the pending CLAUDE.md task), net-of-cost PF, unfilled-signal count, time-ordered equity with overlap-aware exposure, per-regime segment metrics. Remove the bogus Sharpe annualization.

### 5.3 Deliverable

One report (HTML + JSON): v6 legacy-mode vs fixed-mode on the frozen Dec–Mar window (isolates the effect of each fix), and fixed-mode on the full long history with per-regime and long/short splits, per asset. Verdict language: which assets/directions/regimes retain net edge, with trade counts and bootstrap 95% CIs on PF.

**Explicitly evidence, not a decision gate:** the rebuild proceeds regardless; Phase 0 calibrates expectations and priorities.

## 6. Phase 1 — Core rebuild (TypeScript)

New top-level `platform/` workspace (npm workspaces, Node 22, TypeScript strict, vitest). Old JS stays untouched.

```
platform/
  packages/
    core/         bar/series types, indicators (EMA, ATR, ADX, swings),
                  session clock (exchange calendars, DST-aware kill zones),
                  asset registry (config-driven: costs incl. perp funding,
                  sessions, thresholds, market type spot|perp|cfd)
    data/         fetchers (binance, dukascopy, yahoo fallback), CSV/Parquet cache,
                  integrity + resampling (M1→M5→H1→H4, clock-aligned)
    backtest/     event-driven simulator, walk-forward splitter,
                  Monte Carlo bootstrap, metrics, per-regime attribution
    strategies/   IStrategy interface + implementations (below)
    report/       static HTML: equity curves, long/short, regime, CI tables
  apps/
    cli/          fetch / backtest / walkforward / report commands
```

### 6.1 Contracts (the seams that matter)

- `IStrategy`: `onBar(ctx) → Signal[]` where `ctx` exposes only closed bars up to `endIdx` (lookahead impossible by construction: the simulator hands out an immutable window view, never the full array), plus persistent per-asset strategy state managed by the runtime (zones/swings update every bar — kills the call-cadence repaint bug).
- `Signal`: `{dir, orderType: market|limit, entry, sl, tpModel, validityBars, tags[]}` — tags carry pattern/gate diagnostics for attribution.
- Simulator fill semantics: limit fills require touch; conservative intrabar ordering (SL before TP); both-touched bars counted and reported as ambiguity rate; spread applied side-correctly; gap-through-SL fills at open, not SL price.
- Every run outputs `{configHash, dataHash, trades.csv, metrics.json, report.html}` — reproducible and diffable.

### 6.2 Strategies

- **S1 — ICT core (rescued v6):** OB + FVG displacement detectors (validated concepts, exact ATR-multiple tables carried over), fixed HTF H4 bias (clock-aligned aggregation, closed bars only, EMA20/50 + 0.2% band + v9-style fast-flip override), DST-aware kill zones, premium/discount gate, PropTP 50/30/20 + BE. The vacuous additive scoring is **replaced by explicit binary gates + per-gate telemetry** (v9's best idea); zone lifecycle rebuilt (every-bar mitigation, tested vs traded-through states, mitigated zones excluded from confluence).
- **S2 — S1 + regime switch:** v9's ADX + swing-structure regime classifier gates S1 to trend regimes and optionally flips to range-reversion (fade to volume-profile POC, crypto only where real volume exists). Fixes v9's volume-profile lookahead and forex-dead-volume bugs before porting.
- **B0 — Controls:** EMA-cross trend follower, Donchian breakout, and buy-and-hold — cheap baselines every candidate must beat on the same data, costs, and risk model.

### 6.3 Validation protocol (the actual point of the phase)

1. **Splits:** calibration window (oldest ~60% of data) / validation (next ~20%) / untouched holdout (most recent ~20%, includes Apr–Jun 2026 which no engine version has ever seen).
2. **Walk-forward:** rolling 6-month train → 2-month test across the full sample; parameters chosen only on train segments.
3. **Monte Carlo:** trade-order bootstrap → 95% CI on PF and MaxDD; prop-rule compliance checked at the 95th percentile DD, not the point estimate.
4. **Acceptance criteria per asset (to qualify for paper trading in Phase 2):** net-of-cost PF ≥ 1.15 with CI lower bound > 1.0 on ≥ 200 trades (crypto) / ≥ 60 trades (prop, pooled across walk-forward tests), MC 95th-percentile MaxDD within prop limits (daily 5% / total 10% with self-imposed 3%/9% buffers), edge present in holdout, beats B0 controls risk-adjusted.
5. **Regression:** S1 must reproduce patched-v6 Phase 0 trades on the frozen window within documented divergences (each divergence explained by a named bug fix).

### 6.4 Testing & error handling

- Unit tests with golden fixtures for every indicator and detector (hand-built candle sequences with known OB/FVG outcomes).
- Property tests: simulator never reads past `endIdx` (instrumented window view throws); determinism (same input+config → identical trades).
- Data layer: corrupt/gappy CSVs fail loudly with the gap census; no silent defaults (the `volume || 1000` class of bug is banned — missing data is typed as missing).

## 7. Phase 2+ outline (own specs later)

- **Phase 2 — Engine + webapp:** long-running Node engine hosting the same `IStrategy` code on live candle feeds; paper-trade ledger; risk manager (port the archived RiskManager semantics: 4-state OK/REDUCE/DAILY_HALT/EMERGENCY) driven by **prop-firm rule profiles** — a config schema covering daily/total DD limits and their measurement basis (balance vs equity), daily-reset timezone, news blackout windows, consistency rules, max positions/lots, weekend-hold policy — with shipped presets (FTMO-style, MyFundedFX-style) and user-editable custom profiles so any firm is supportable; webapp (Fastify + React SPA, SQLite; config, dashboards, kill switch) behind auth; secrets encrypted at rest, API keys withdrawal-disabled, keys never rendered back to the browser. Docker Compose.
- **Phase 3 — Live connectors:** MT5 execution (decide then: signal-bridge EA over local socket vs full MQL5 port — bridge favored; the archived TradeEngine's minRR gate conflicts with TP1=1R and gets fixed); crypto CEX adapter behind an exchange-abstraction interface supporting **spot and perpetuals** on **MiCA-compliant EU venues** (candidates as of design date: Kraken, Bybit, OKX, Coinbase, Crypto.com — re-verify authorizations and EU perp availability at build time), idempotent order handling, funding-rate accounting for perps.
- **Phase 4 — On-chain:** deferred; separate risk/security review (key custody, MEV, venue selection) before any design.

## 8. Risks

| Risk | Mitigation |
|------|-----------|
| Edge doesn't survive costs | That's a *result*, not a failure — Phase 0/1 exist to find out before money/time goes into the platform; research loop (gate ablation, S2 regimes, exit-model variants) is the fallback path |
| Dukascopy/Binance history gaps | Integrity census + per-segment exclusion rather than silent gaps |
| Overfitting during "optimization" | Walk-forward only; holdout touched once; controls must be beaten; every tuned constant lives in config with provenance |
| Old vs new engine divergence hides bugs | Phase 0 regression baseline + named-divergence discipline |
| Prop-firm rule nuances (news blackouts, consistency rules, weekend holds) | Encoded in Phase 2 risk manager per firm; validated against firm docs before live |

## 9. Resolved questions (user, 2026-07-03)

1. Hybrid path + Docker-agnostic deployment defaults: **confirmed**.
2. Prop firm target: **any** — rules become config profiles with shipped presets (see Phase 2 outline).
3. Crypto: **spot and perpetuals both**, on MiCA-compliant EU venues; Binance remains a data source only unless/until MiCA-licensed. Funding-rate costs enter the Phase 1 config schema for perp-market backtests.
4. Webapp stack: no user preference; criteria are reliability and speed. Default confirmed: Fastify + React SPA, SQLite.

## 10. Supply-chain and dependency policy (applies to every phase)

User-mandated and non-negotiable:

- **Every package-manager command runs through Socket Firewall:** `sfw npm install …`, `sfw npx …` (and `sfw pip …` for Python tooling). If `sfw` is not installed or fails open, stop and surface it — do not fall back to bare npm.
- **Minimal dependency tree.** Prefer zero-dependency solutions and the Node standard library; every new dependency needs a stated reason in the commit that adds it. The current backtester has no runtime deps — keep that bar for `core`/`backtest`/`strategies`.
- **Exact version pinning** (no `^`/`~`) and committed lockfiles; upgrades are deliberate, reviewed diffs.
- **`--ignore-scripts` by default** for installs; lifecycle scripts enabled only case-by-case with justification.
- Live-money packages (Phase 2/3: engine, connectors, webapp) additionally get a dependency review pass before each release: `sfw`/audit clean, no unexpected maintainer changes on critical deps.
