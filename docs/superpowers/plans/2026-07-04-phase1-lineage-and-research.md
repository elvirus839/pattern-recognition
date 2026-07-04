# Phase 1 — Lineage Confirmation + Strategy Research (Wave 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (Track A) Run engines v4, v5, and a lookahead-fixed v9 through the truth harness to close the book on the whole legacy lineage; (Track B) stand up the strategy-research framework and screen the first wave of trend-following candidates against matched null baselines.

**Architecture:** The truth harness gains an `--engine` registry (legacy engines + pluggable strategy modules) and a `--tf` switch (M5/H1). Strategy modules are pure functions emitting the same signal shape the harness already consumes. Every candidate is judged against a null baseline re-run with matched stop/exit geometry (Phase 0 verdict rule — the null floor varies 0.50→0.96 with stop width; there is no fixed threshold).

**Tech Stack:** unchanged — plain CommonJS, node:test, zero new dependencies.

## Global Constraints

- Everything from the Phase 0 plan still binds: sfw-wrapped package commands (none expected this phase), zero new dependencies, legacy files read-only (`engine_v4.js`, `engine_v5.js`, `engine_v9.js` included — v9 fixes go in a fork `engine_v9f.js`), all timestamps UTC unix seconds, determinism (seeded mulberry32 only), commits end with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.
- Tests run from `v5/js/` via glob form: `node --test truth/test/*.test.js` (directory form fails on this Node build). Suite currently 46 tests — must stay green.
- **Holdout discipline (hard rule):** all screening runs use `--end=2026-03-31` (a new harness flag, Task 4). Bars after 2026-03-31 are the untouched holdout; only Task 7's explicitly-gated final check may read them, and only for configs that survived screening.
- **Matched-null rule:** every result table must include a null baseline run with the same timeframe, stop width, exit bracket, and cost profile. A candidate "has gross edge" only if gross PF exceeds its matched null on the same asset.
- Legacy engine call signatures (verified in `backtest_real.js:331,339,370`): `scanV4(w, assetType, minGrade)`; `scanV5(w, assetType, minGrade, sw5, zo5)`; `scanV9(w, assetType, minGrade, sw9, zo9, asset, h1)`. Check `backtest_real.js:~315-325` for how sw5/zo5/sw9/zo9 are constructed and mirror it.

## File Structure

```
v5/js/
  engine_v9f.js                 fork of engine_v9.js; VP lookahead fix only (Task 2)
  backtest_truth.js             modify: --engine registry, --tf, --end flags (Tasks 1, 4)
  truth/
    engines.js                  engine/strategy registry + adapters (Task 1)
    strategies/
      ema_trend.js              EMA(20/50) trend-follow entry module (Task 5)
      donchian.js               Donchian(20) breakout entry module (Task 5)
    null_baseline.js            modify: --tf, --stopatr, --bracket params (Task 4)
    test/
      engines.test.js  strategies.test.js  tf_loader.test.js  (new)
v5/js/truth_report/
  lineage_*/                    Track A outputs (Task 3)
  wave1_*/                      Track B outputs (Task 6)
docs/superpowers/
  phase1-lineage-verdict.md     Track A deliverable (Task 3)
  phase1-wave1-verdict.md       Track B deliverable (Task 7)
```

---

### Task 1: Engine registry + v4/v5 adapters

**Files:**
- Create: `v5/js/truth/engines.js`
- Modify: `v5/js/backtest_truth.js` (engine selection; keep default behavior byte-identical for `--engine=v6f` / no flag)
- Test: `v5/js/truth/test/engines.test.js`

**Interfaces:**
- Produces: `getEngine(name) -> {createState(asset, meta), scan(state, w, meta, asset, h1w) -> sigs|null}` for names `v4|v5|v6f|v9f|strategy:<module>` (strategy branch wired in Task 5; `getEngine` throws a clear error for it until then).
- `backtest_truth.js` gains `--engine=v6f` (default). `runAsset(asset, opts)` uses the registry instead of calling `scanV6` directly. All existing behavior (cadence, freshness check `sigs[0].bar === w.length-2`, cooldown, fills, exits, costs) unchanged.

- [ ] **Step 1: Write the failing test** — `engines.test.js`: (a) `getEngine('v6f')` returns adapter whose `scan` on a 200-bar synthetic flat window returns null/empty without throwing; (b) `getEngine('v4')` and `getEngine('v5')` same smoke; (c) unknown name throws `/unknown engine/`; (d) determinism: two fresh states over the same frozen XAGUSD window produce identical signal sequences for v4 (integration-lite, timeout 120s, reuse the pattern from `truth_integration.test.js`).
- [ ] **Step 2: RED** — `cd v5/js && node --test truth/test/engines.test.js` fails on missing module.
- [ ] **Step 3: Implement `engines.js`.** Read `backtest_real.js:315-345` first for tracker construction. Shape:

```js
const { scanV4 } = require('../engine_v4.js');
const { scanV5, SwingTracker: SwV5, ZoneTracker: ZoV5 } = require('../engine_v5.js');
const v6f = require('../engine_v6f.js');

const ENGINES = {
  v4: {
    createState: () => ({}),
    scan: (st, w, meta) => scanV4(w, meta.type, meta.minGrade),
  },
  v5: {
    createState: () => ({ sw: new SwV5(), zo: new ZoV5() }),
    scan: (st, w, meta) => scanV5(w, meta.type, meta.minGrade, st.sw, st.zo),
  },
  v6f: {
    createState: () => ({ sw: new v6f.SwingTracker(), zo: new v6f.ZoneTracker() }),
    scan: (st, w, meta, asset, h1w) => v6f.scanV6(w, meta.type, meta.minGrade, st.sw, st.zo, asset, h1w),
  },
  // v9f added in Task 2; strategy:<name> added in Task 5
};

function getEngine(name) {
  if (ENGINES[name]) return ENGINES[name];
  throw new Error(`unknown engine ${name}`);
}
module.exports = { getEngine, ENGINES };
```

Adapt constructor details to what `backtest_real.js` actually does (e.g. if v5 trackers take arguments). In `backtest_truth.js`: `const eng = getEngine(opts.engine || 'v6f'); const st = eng.createState(asset, meta);` and replace the `scanV6(...)` call with `eng.scan(st, w, meta, asset, h1w)`.

- [ ] **Step 4: GREEN** — engines test passes; full suite `node --test truth/test/*.test.js` all green; spot-check no drift: `node backtest_truth.js --datadir=../data_pipeline/data --assets=XAGUSD --out=truth_report/tmp_regress --window=0 --regimedir=../data_pipeline/data_long/regimes_frozen` must reproduce Phase 0's XAGUSD frozen numbers exactly (26 trades, net PF 1.132). Delete `truth_report/tmp_regress` after.
- [ ] **Step 5: Commit** — `feat(truth): engine registry with v4/v5 adapters`.

---

### Task 2: engine_v9f fork (volume-profile lookahead fix)

**Files:**
- Create: `v5/js/engine_v9f.js` (copy of `engine_v9.js` + one surgical fix)
- Modify: `v5/js/truth/engines.js` (add v9f entry)
- Test: extend `v5/js/truth/test/engines.test.js`

**Background (from recon):** `engine_v9.js` line ~427 calls `calculateVolumeProfile(candles, vpLookback, 150)` on the full window, which includes bar `idx+1` — one bar of future data contaminating range-reversion entries/SL/TPs. Everything else in v9 is measured as-is (its other known quirks — dead regime gate, mislabeled failCounts — don't affect honesty, only diagnostics).

- [ ] **Step 1:** `cp engine_v9.js engine_v9f.js`; locate the VP call inside `scanV9` and slice the window so the profile sees only bars `<= idx` (e.g. `calculateVolumeProfile(candles.slice(0, idx + 1), vpLookback, 150)` — read the surrounding code to confirm `idx` is the signal bar and adapt). Update the header comment; export `scanV9` (same name).
- [ ] **Step 2:** Registry entry — read `backtest_real.js:~320` for v9 tracker construction (recon says it reuses v6-style trackers) and mirror:

```js
  v9f: {
    createState: () => ({ sw: new v6f.SwingTracker(), zo: new v6f.ZoneTracker() }),
    scan: (st, w, meta, asset, h1w) =>
      require('../engine_v9f.js').scanV9(w, meta.type, meta.minGrade, st.sw, st.zo, asset, h1w),
  },
```

- [ ] **Step 3: Test** — extend `engines.test.js`: build a synthetic window where the bar AFTER the signal bar carries an extreme high/volume spike; assert `v9f` output differs from legacy `engine_v9.js` output on the same window (proves the fix bites), and that v9f is deterministic across two fresh states. If constructing a differing fixture proves impractical after two attempts, fall back to asserting the sliced call site via a source-text check (`fs.readFileSync` + regex on `slice(0, idx + 1)`) plus the determinism test — and say so in the report.
- [ ] **Step 4:** Full suite green; commit — `feat(truth): engine_v9f fork - closed-bar volume profile`.

---

### Task 3: Track A runs + lineage verdict

**Files:**
- Create: `docs/superpowers/phase1-lineage-verdict.md`, `docs/superpowers/phase0-results/lineage/*.json` (copies)

No new code. Runs (background, from `v5/js/`; note `--end` does not exist until Task 4 — Track A measures dead engines, holdout contamination is acceptable and noted):

```bash
for E in v4 v5 v9f; do
  node backtest_truth.js --engine=$E --datadir=../data_pipeline/data \
    --out=truth_report/lineage_frozen_$E --window=0 \
    --regimedir=../data_pipeline/data_long/regimes_frozen
  node backtest_truth.js --engine=$E --datadir=../data_pipeline/data_long \
    --assets=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT,GBPJPY,USDJPY,XAUUSD,XAGUSD,SPX500,NAS100 \
    --out=truth_report/lineage_long_$E --window=5000 \
    --regimedir=../data_pipeline/data_long/regimes
done
```

- [ ] **Step 1:** Frozen runs (validate against legacy `real_results_cache.json` v4/v5 trade counts — same ballpark expected, PF far lower).
- [ ] **Step 2:** Long runs. v4 generates many trades (legacy: 10,744 on 90 days) — if an asset exceeds 30 min, note and continue; do not abort the sweep.
- [ ] **Step 3:** Null comparison: v4/v5/v6 stops are all ~1-ATR scale (verify with one line: median `|entry-sl|/ATR14` from a lineage trades CSV via a `splits_dump`-style probe); reuse Phase 0's 1-ATR null figures. v9f range-reversion stops differ (VAL/VAH-based) — run `node truth/null_baseline.js ../data_pipeline/data_long BTCUSDT,GBPJPY 3000 42` variants at the measured median stop width (Task 4's `--stopatr` helps if already landed; otherwise note the caveat).
- [ ] **Step 4:** Write `phase1-lineage-verdict.md`: per-engine per-asset gross/net PF vs matched null; one paragraph per engine; explicit "lineage closed / not closed" conclusion. Copy summary JSONs to `docs/superpowers/phase0-results/lineage/`. Commit — `docs: lineage verdict - v4/v5/v9f through the truth harness`.

---

### Task 4: Timeframe + screening-window + null parameterization

**Files:**
- Modify: `v5/js/truth/load.js` (`loadAsset(dataDir, asset, opts?)` — `opts.tf` default `'M5'`; loads `{ASSET}_{tf}.csv` as `bars` and keeps `h1` loading for M5 mode; for `tf:'H1'`, `bars` = the H1 file, `h1` = null)
- Modify: `v5/js/backtest_truth.js` (`--tf=M5|H1` passed to loader; `--end=YYYY-MM-DD` filters bars to `time < endUtc` after load; config echo includes both)
- Modify: `v5/js/truth/null_baseline.js` (args become flags: `--datadir --assets --n --seed --tf --stopatr=1.0 --bracket=1,1.5,2` where bracket sets tp1/tp2/tp3 multiples)
- Test: `v5/js/truth/test/tf_loader.test.js`

**Interfaces:**
- Consumed by Task 5/6: `loadAsset(dir, asset, {tf:'H1'})`, harness flags `--tf --end`, null CLI flags above.

- [ ] **Step 1: Failing tests** — `tf_loader.test.js`: (a) `loadAsset(tmpdir, 'BTCUSDT', {tf:'H1'})` returns the H1 rows as `bars` (fixture with 3 rows); (b) default call unchanged (M5 + h1 pair — backward compat with all existing tests); (c) `--end` filtering: exported helper `filterEnd(bars, 'YYYY-MM-DD')` drops bars at/after the UTC date (put the helper in `load.js`, test directly).
- [ ] **Step 2: RED, implement, GREEN** — full suite green (46 + new; existing `loadAsset` call sites must not break — keep the 2-arg form working).
- [ ] **Step 3: null_baseline flags** — keep positional back-compat unnecessary (tool is ours); switch to flags, apply `--stopatr` to the ATR multiple, `--bracket` to the tp ladder, `--tf` to the loader. Verify: `node truth/null_baseline.js --datadir=../data_pipeline/data_long --assets=BTCUSDT --n=3000 --seed=42 --tf=M5 --stopatr=1 --bracket=1,1.5,2` reproduces Phase 0's 0.789 exactly (regression).
- [ ] **Step 4: Commit** — `feat(truth): timeframe/end-date/null parameterization for research runs`.

---

### Task 5: Strategy modules (EMA trend, Donchian) + registry wiring

**Files:**
- Create: `v5/js/truth/strategies/ema_trend.js`, `v5/js/truth/strategies/donchian.js`
- Modify: `v5/js/truth/engines.js` (`strategy:<name>?k=v&k=v` names load `truth/strategies/<name>.js` with parsed params)
- Test: `v5/js/truth/test/strategies.test.js`

**Interfaces:**
- Strategy module contract: `module.exports = { create(params) -> {scan(w, meta, asset, ctx) -> sigs|null} }`. Emitted signal shape identical to engines: `{dir, entry, sl, isLimit:false, grade:'A', patterns:['strategy'], bar: w.length-2}`. Market entry (harness fills at next open and rebases the tp ladder — exit bracket comes from harness `--bracket` in Step 3 below).
- Harness change: `--bracket=1,1.5,2` (default = current PropTP ladder) sets the tp multiples used in the rebase; recorded in config echo. This makes exit geometry a CLI variable for ALL engines/strategies.
- Regime gate: strategy param `gate=trend` → only emit BUY when ctx.regime==='trend_up', SELL when 'trend_down'. Harness passes `ctx = { regime: lookup(signalBarTime), atr: <ATR14 of signal bar> }`.

**ema_trend.js (complete):**

```js
// EMA(fast/slow) trend-follow: BUY when fast crosses above slow on the signal
// bar and close > fast; SELL mirror. Stop = stopatr * ATR14. No pattern
// detection - this is a CONTROL-CLASS candidate per the Phase 0 verdict.
const { calcEMA } = require('../../engine_v4.js');   // verify export name in engine_v4.js first

function atr14(bars, i) {
  let s = 0;
  for (let k = i - 13; k <= i; k++) {
    const tr = Math.max(bars[k].high - bars[k].low,
      Math.abs(bars[k].high - bars[k - 1].close),
      Math.abs(bars[k].low - bars[k - 1].close));
    s += tr;
  }
  return s / 14;
}

function create(params = {}) {
  const fast = Number(params.fast ?? 20);
  const slow = Number(params.slow ?? 50);
  const stopatr = Number(params.stopatr ?? 2);
  const gate = params.gate || null;
  return {
    scan(w, meta, asset, ctx) {
      const i = w.length - 2;                 // signal bar (last closed)
      if (i < slow + 15) return null;
      const closes = w.slice(0, i + 1).map(c => c.close);
      const prev = closes.slice(0, -1);
      const fNow = calcEMA(closes, fast), sNow = calcEMA(closes, slow);
      const fPrev = calcEMA(prev, fast), sPrev = calcEMA(prev, slow);
      const c = w[i];
      let dir = null;
      if (fPrev <= sPrev && fNow > sNow && c.close > fNow) dir = 'BUY';
      if (fPrev >= sPrev && fNow < sNow && c.close < fNow) dir = 'SELL';
      if (!dir) return null;
      if (gate === 'trend') {
        if (dir === 'BUY' && ctx.regime !== 'trend_up') return null;
        if (dir === 'SELL' && ctx.regime !== 'trend_down') return null;
      }
      const a = atr14(w, i);
      if (!(a > 0)) return null;
      const sgn = dir === 'BUY' ? 1 : -1;
      return [{ dir, entry: c.close, sl: c.close - sgn * stopatr * a,
        isLimit: false, grade: 'A', patterns: ['ema_trend'], bar: i }];
    },
  };
}
module.exports = { create };
```

**donchian.js (complete):** same skeleton; BUY when `c.close > max(high of bars i-period..i-1)`, SELL mirror on min-low; params `period=20, stopatr=2, gate`. One signal per cross (track `lastDir` in closure state; emit only on state change to avoid firing every bar of a breakout run).

- [ ] **Step 1: Failing tests** — `strategies.test.js` with hand-built fixtures: (a) ema_trend fires BUY exactly on the cross bar of a constructed cross (flat 100 then ramp), not before/after; (b) SELL mirror; (c) `gate=trend` suppresses when ctx.regime is 'range'; (d) donchian fires on breakout bar only once per run direction; (e) `getEngine('strategy:ema_trend?fast=20&slow=50')` returns a working adapter; (f) unknown strategy name throws.
- [ ] **Step 2: RED → implement (strategies + registry `strategy:` branch + harness `--bracket` + ctx plumbing) → GREEN**; full suite green. Regression: default-flag XAGUSD frozen run still byte-identical (bracket default = 1,1.5,2).
- [ ] **Step 3: Commit** — `feat(truth): strategy modules (ema_trend, donchian) with regime gate and exit-bracket CLI`.

---

### Task 6: Wave-1 screening runs

No new code. Screening protocol (all runs `--tf=H1 --end=2026-03-31 --window=0` — H1 files are ~28k rows, growing window is fine):

- Assets (6, spanning classes): `BTCUSDT,SOLUSDT,GBPJPY,XAUUSD,SPX500,NVDA`
- Configs (12): {ema_trend, donchian} × bracket {1,1.5,2 | 2,2,2 | 1.5,2.5,4} × gate {none, trend}
- Matched nulls: for each bracket, `null_baseline.js --tf=H1 --stopatr=2 --bracket=<same>` on the same 6 assets, seeds 42 and 1337, n=3000, same `--end` (add `--end` support to the null tool in this task if Task 4 didn't — one flag).
- Example run: `node backtest_truth.js --engine="strategy:ema_trend?stopatr=2&gate=trend" --bracket=2,2,2 --tf=H1 --end=2026-03-31 --datadir=../data_pipeline/data_long --assets=... --out=truth_report/wave1_ema_g_b222 --regimedir=../data_pipeline/data_long/regimes`

- [ ] **Step 1:** Run the 6 null-baseline configs (3 brackets × 2 seeds). Record the floor table.
- [ ] **Step 2:** Run the 12 candidate configs (background, sequential; H1 runs are fast).
- [ ] **Step 3:** Build the screening table (config × asset: gross PF, matched-null gross PF, delta, net PF, trades). Advancement rule (pre-registered, from the design spec + Phase 0 verdict): a config advances iff gross PF > matched null + 0.10 on ≥ 4 of 6 assets AND pooled net PF > 1.0. Expect most or all to fail — that is a valid result.
- [ ] **Step 4:** Commit run summaries to `docs/superpowers/phase0-results/wave1/` — `data: wave-1 screening results`.

---

### Task 7: Wave-1 synthesis + verdict

**Files:**
- Create: `docs/superpowers/phase1-wave1-verdict.md`

- [ ] **Step 1:** For advancing configs only (if any): full-universe run (all 36 assets, same flags) + holdout check (`--end` omitted, but ONLY the Apr–Jun 2026 segment evaluated — run once with and once without `--end` and difference the trade sets; document that the holdout has now been spent for these configs) + bootstrap CI vs null.
- [ ] **Step 2:** Write the verdict: screening table, advancement decisions with the pre-registered rule quoted, holdout outcome for survivors, multiple-comparisons accounting (12 configs × 6 assets), and the concrete wave-2 recommendation (exit trailing/time-stop ablations, parameter walk-forward if any entry family shows signal, higher-TF H4/D1 variants via resampling, v9f regime filter composition).
- [ ] **Step 3:** Present to the user. Commit — `docs: wave-1 research verdict`.

---

## Self-Review Notes

- **Spec coverage:** user request = "confirm all other versions" (Tasks 1–3; v7/v8 excluded with stated reason: no M1 data, strictly-worse cost profile, both already refuted on their own terms) + "parallel strategy research" (Tasks 4–7). Phase 0 verdict consequences #1–#5 all embodied (null-matched, holdout-gated, exit geometry as variable, trend-following first candidates, multiple-comparison budgeting).
- **Known unknowns made explicit:** v5/v9 tracker construction (read-first steps in Tasks 1–2), `calcEMA` export name (Task 5 verify note), v9f fixture practicality (Task 2 fallback).
- **Type consistency:** strategy signal shape matches what `backtest_truth.js` consumes today (`dir/entry/sl/isLimit/grade/patterns/bar`); `ctx` fields defined once (Task 5) and consumed only there; `--bracket` defined in Task 5 and used in Task 6; `--end`/`--tf` defined in Task 4 and used in Task 6.
- **Order-of-execution note:** Task 3 (runs) can start as soon as Tasks 1–2 land and can run in the background while Tasks 4–5 are implemented — the controller should exploit this.
