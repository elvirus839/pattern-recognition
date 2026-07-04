# Phase 0 archived results — run provenance

Each `*.json` in this directory is a verbatim copy of `summary.json` from the
corresponding `v5/js/truth_report/<name>/` output directory (produced by
`writeReport()` in `v5/js/truth/report.js`). All commands below are run from
`v5/js/` against `backtest_truth.js`. `[--costs=truth/costs_maker.json]`
denotes the maker-scenario variant (same trades, alternate cost model) —
omit that flag for the primary conservative (all-taker) scenario.

## frozen.json / frozen_maker.json

```
node backtest_truth.js --datadir=../data_pipeline/data --out=truth_report/frozen \
  --window=0 --regimedir=../data_pipeline/data_long/regimes_frozen
node backtest_truth.js --datadir=../data_pipeline/data --out=truth_report/frozen_maker \
  --window=0 --regimedir=../data_pipeline/data_long/regimes_frozen --costs=truth/costs_maker.json
```

Assets: whatever `*_M5.csv` exists in `../data_pipeline/data` (no `--assets` filter) —
BTCUSD, ETHUSDT, SOLUSDT, WIFUSDT, JUPUSDT, GBPJPY, USDJPY, EURUSD, GBPUSD, XAUUSD, XAGUSD, ES, NQ (13).
Git commit: **addc7c9** (`feat(truth): --costs flag + maker-aware cost scenario for sensitivity runs`).

## long_crypto.json / long_crypto_maker.json

```
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_crypto \
  --assets=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT --window=5000 \
  --regimedir=../data_pipeline/data_long/regimes
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_crypto_maker \
  --assets=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT --window=5000 \
  --regimedir=../data_pipeline/data_long/regimes --costs=truth/costs_maker.json
```

Git commit: **addc7c9**.

## long_crypto_ext.json

```
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_crypto_ext \
  --assets=BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT,DOTUSDT,NEARUSDT,ATOMUSDT \
  --window=5000 --regimedir=../data_pipeline/data_long/regimes
```

The 10 extended crypto symbols. Git commit: **67d233a or later**
(`feat(truth): extend asset universe (crypto majors, indices, US stocks)`, which added these
symbols to `truth/assets.js` and fetched their data — this run cannot predate that commit).

Together, `long_crypto` (5 assets) + `long_crypto_ext` (10 assets) = 15 crypto assets,
602,310 trades total — the "Crypto, 15 assets" figure in `phase0-verdict.md`.

## long_prop.json / long_prop_maker.json

```
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_prop \
  --assets=GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100 --window=5000 \
  --regimedir=../data_pipeline/data_long/regimes
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_prop_maker \
  --assets=GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100 --window=5000 \
  --regimedir=../data_pipeline/data_long/regimes --costs=truth/costs_maker.json
```

The 8 Dukascopy base assets (forex/metals + the two indices fetched early). Git commit:
**67d233a or later**.

## long_idx_stocks.json

```
node backtest_truth.js --datadir=../data_pipeline/data_long --out=truth_report/long_idx_stocks \
  --assets=US30,DAX40,FTSE100,NIK225,STOXX50,CAC40,AAPL,MSFT,NVDA,TSLA,AMZN,META,GOOG \
  --window=5000 --regimedir=../data_pipeline/data_long/regimes
```

The 13 extended instruments (4 more indices + 7 US stocks). Git commit: **67d233a or later**.

## Notes

- **Window sensitivity verified.** `--window=5000` vs `--window=0` was compared on the
  `frozen` dataset: identical trade counts, gross PF drift ≤ 0.003. The `window` flag caps
  how many trailing M5 bars the engine scans per bar (memory/perf only); it does not change
  which signals fire, so the long-history runs' `--window=5000` and the frozen run's
  `--window=0` are not a confound between datasets.
- **NVDA is missing 2025-03 M5 data** — a permanent Dukascopy fetch failure, not a harness bug.
- **FTSE100 regime tags are 'unknown'** for all trades — Dukascopy has no H1 data for it, and
  the regime tagger (`truth/regimes.js`) requires H1 to compute ADX/MA-slope.

## Wave 3 (2026-07-04)
- Walk-forward re-analysis of wave-2 archive: v5/js/truth/wave3_analyze.js -> wave3_analysis.json (6/8 cells pass)
- Holdout unseal (single, pre-frozen selections): v5/js/truth/wave3_holdout.js; runs in truth_report/wave3_holdout/; nulls wave3_holdout_nulls.log (--minbars amendment)
- Verdicts: B:crypto + A:stocks CONFIRMED (candidate); A:indices + B:fxmetals REFUTED; rest INCONCLUSIVE. See phase1-wave3-verdict.md

## Waves 4-5 (2026-07-04/05)
- W4: M15 fx screen (12 cfg) FAIL; prop MC tooling (truth/prop_mc.js, extract_pool.js)
- W5: ICT primitives grid (24 cfg x 36 assets, truth_report/wave5); holdout in truth_report/wave5_holdout
- Verdict: phase1-wave45-verdict.md - fvg_fill-M15-trail stocks = 3rd candidate; ob_retest fx refuted; kz no help
