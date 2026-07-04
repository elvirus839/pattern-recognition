# Phase 2 — Paper-Trading Platform Design (2026-07-05)

## Purpose

Run the validated strategy roster forward on live/delayed market data, 24/7, with honest paper execution, and present results in a private dashboard. This is the confirmation stage the backtests cannot provide: every candidate is a directional 3-month confirmation at best, and the only clean sample growth is forward. No real money, no exchange keys, no MT5 in this phase. Live-venue adapters (Phase 3) and MT5/prop export (Phase 2b) start only after paper validates.

## User decisions (recorded 2026-07-05)

| Decision | Choice |
|---|---|
| Web stack | Minimal deps: node:http + vanilla JS + hand-rolled SVG. **Zero npm runtime dependencies.** |
| Stocks feed | Delayed OK: periodic Dukascopy pulls (same source as backtests) |
| Access | localhost only (127.0.0.1); SSH tunnel for remote |
| Risk defaults | 0.5% per trade, 6% max simultaneous open risk (adjustable in UI) |

Standing constraints inherited from the campaign: sfw wrapping for any package command (none anticipated — zero deps); legacy files read-only; frozen candidates must not be modified; gap-through stops must fill at market open (final-review requirement); live-vs-backtest divergence tracking is a launch requirement; no secrets exist in this phase (both feeds are public/keyless) so no key storage is built yet — deliberately deferred until Phase 3 needs it.

## Strategy roster (frozen; configs verbatim from the research archive)

| # | Name | Engine string | TF | Bracket | Assets | Tag | Risk |
|---|---|---|---|---|---|---|---|
| 1 | crypto-ema | `strategy:ema_trend?fast=20&slow=50&stopatr=2&gate=volexp` | H4 | 3,3,3 | 15 crypto (Binance USDT pairs) | candidate | 0.50% |
| 2 | stocks-ema-A | per-asset slugs from `v5/js/wave3_holdout_selections.json` (`A:stocks`) | per-asset | per-asset | 7 US stocks | candidate | 0.50% |
| 3 | stocks-fvg | `strategy:fvg_fill` | M15 | trail | 7 US stocks | candidate | 0.50% |
| 4 | stocks-fvg-rangeD | `strategy:fvg_fill?range=D` | M15 | trail | 7 US stocks | variant | 0.25% |
| 5 | stocks-fvg-rangeH4 | `strategy:fvg_fill?range=H4` | M15 | trail | 7 US stocks | variant | 0.25% |
| 6 | stocks-ob-rangeD | `strategy:ob_retest?range=D` | H1 | trail | 7 US stocks | variant | 0.25% |
| 7 | stocks-liq | `strategy:liq_sweep` | M15 | trail | 7 US stocks | observation | 0.10% |

Each roster entry runs as an isolated paper book (own equity series, $10,000 nominal start) so strategies never contaminate each other's stats; a combined view aggregates them. fx-metals and indices are deliberately absent (research verdict: abstain).

## Architecture

New top-level `platform/` (CommonJS, Node built-ins only, `node --test platform/test/*.test.js`):

```
platform/
  engine/
    main.js         daemon entrypoint: load roster+state, start feeds, tick loop
    roster.json     the table above, machine-readable
    feeds/
      binance.js    REST /api/v3/klines poller (public, keyless); closed-bar detection
      dukascopy.js  periodic pull via the existing tools/fetch script into data_live/;
                    loads new completed M5 bars, resamples M15/H1/H4 (truth/load.resampleBars)
    barstore.js     per-asset/TF rolling bar windows (cap 512, matching --window=512)
    host.js         per roster-entry strategy instances via truth/engines.getEngine;
                    feeds windows, collects signals; cooldown=6 bars (harness parity)
    exec.js         incremental paper execution: entry at next bar open after signal bar;
                    ladder (3,3,3 semantics incl. BE + same-bar rules) and trail exits,
                    conservative intrabar ordering — IDENTICAL rules to truth/exits.js
                    with ONE registered difference: a bar OPENING beyond the stop fills
                    at the open (gap realism), not at the stop price
    book.js         per-strategy paper book: equity, 0.5%/0.25%/0.1% sizing on current
                    book equity, open positions, realized/unrealized
    riskgate.js     global caps: 6% max simultaneous open risk across books,
                    per-class cap 4%, per-asset max 1 position per strategy
    journal.js      append-only JSONL event log (bar/signal/fill/exit/equity/error)
                    + atomic snapshot.json every N events; restart = snapshot + replay
    divergence.js   weekly job: replay the week's bars through the same strategy
                    modules offline and diff signals/fills/PF vs the live book;
                    emits a divergence report event (backtest-parity watchdog)
  server/
    http.js         node:http on 127.0.0.1:8420; serves web/ statics + JSON API:
                    GET /api/state /api/books /api/equity/:book /api/trades/:book
                    /api/divergence /api/roster ; POST /api/config (risk sliders,
                    strategy pause/resume) — no auth (localhost only), no secrets
  web/
    index.html, app.js, charts.js (hand-rolled SVG equity/DD charts), style.css
  test/             node:test suites (see Testing)
  run.md            ops notes: start/stop, Windows service via schtasks, log rotation
```

Data flow: feeds append closed bars → barstore → host scans (signal bar = last closed, harness cadence) → riskgate approves → exec opens/manages position on subsequent bars → book+journal record → server reads in-process state; dashboard polls JSON.

## Key design rules

1. **Signal parity is sacred:** strategy modules are `require`d from `v5/js/truth/strategies/` — no copies, no ports. The engine reproduces the harness scan contract exactly (window slice ≤512, signal accepted only when `sigs[0].bar === w.length-2`, 6-bar cooldown, ctx = {regime:'unknown', atr, ranges}). Divergence.js exists to prove parity weekly.
2. **Execution realism beyond the harness:** gap-through stops fill at open (the one registered difference); everything else byte-matches truth/exits.js semantics so live-vs-backtest diffs isolate real-world effects.
3. **Crash-only design:** every state change is a journal event; restart replays snapshot+tail. Feeds are idempotent (bar keyed by openTime; duplicates ignored). The daemon may be killed at any moment without corrupting books.
4. **Delayed data is fine, lookahead is not:** a bar is only delivered once its close time is in the past AND the source confirms it (Binance: kline closed flag; Dukascopy: bars older than the last completed period). Late-arriving stock bars process in arrival order with their true timestamps; fills always occur on bars AFTER the signal bar.
5. **No secrets in this phase.** The server binds 127.0.0.1 only and stores nothing sensitive. Phase 3's key vault (encrypted at rest, withdrawal-disabled keys, never rendered to browser) is designed then, not now.
6. **Zero npm dependencies.** If that ever changes: sfw, exact pin, --ignore-scripts, committed lockfile (policy §10 of the Phase-0 spec).

## Error handling

- Feed outage: exponential backoff, `error` journal events, dashboard staleness badge per asset (bars age). Positions manage on whatever bars arrive; no synthetic bars ever.
- Clock: all timestamps UTC epoch seconds from bar data (never local wall clock for trading logic).
- Divergence alarm: if weekly replay diverges beyond fill-timing tolerance (any signal mismatch, or per-book PF drift from replay > 0.05), the dashboard shows a red banner and the journal records it — that's a bug in the engine by definition.
- Process supervision: run.md documents schtasks/`Restart=always`-style supervision; the engine itself stays single-process, no cluster.

## Testing (node:test, deterministic, no network)

1. Feed parsers on canned API payloads (Binance kline JSON, Dukascopy CSV) incl. closed-bar edge cases.
2. Exec engine: table-driven fixtures for ladder+trail incl. the gap-at-open rule, same-bar TP1-retrace, BE semantics — cross-checked against truth/exits.js outputs on the same fixtures (identical except registered gap cases).
3. **Golden parity test:** replay an archived month of real bars (crypto H4 + stocks M15 from data_long) through the engine with a sim clock; signals and fills must match a backtest_truth run of the same window exactly, except documented gap fills. This is the launch gate.
4. Journal: kill/restart property test — random kill points, state after replay equals state without kill.
5. Riskgate: cap enforcement fixtures (6% total, 4% class, 1/asset).
6. Server: API smoke on an ephemeral port; static files served; POST config round-trip.

## Success criteria

- Engine runs unattended ≥7 days with no unexplained divergence events (weekly replay clean).
- Golden parity test green in CI (the `node --test` suite).
- Dashboard shows per-book equity/DD/trades and live-vs-backtest expectation bands.
- After ~3 months of paper data: candidates re-judged with the same statistics discipline (net PF vs forward expectation; that review is pre-registered to use the same fold machinery on paper trades).

## Out of scope (explicit)

Real orders; exchange/broker keys; MT5 EA export (Phase 2b after paper validates); public network exposure; mobile; alerting beyond the dashboard (a follow-up may add a local notification hook); any strategy modification (frozen roster; research continues separately in waves).
