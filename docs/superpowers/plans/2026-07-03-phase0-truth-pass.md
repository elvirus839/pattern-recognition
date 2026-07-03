# Phase 0 Truth Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce an honest, cost-aware, multi-year, multi-regime measurement of the v6 strategy's edge, plus the long-history dataset and regression baseline the Phase 1 rebuild will be validated against.

**Architecture:** Legacy files stay untouched (read-only reference). New simulation modules live in `v5/js/truth/` (CommonJS, zero runtime deps, tested with Node's built-in `node:test`). A fixed engine fork `engine_v6f.js` removes the HTF lookahead only — strategy behavior otherwise identical to v6. A new harness `backtest_truth.js` wires modules together and emits JSON + HTML reports. New long-history data goes to `v5/data_pipeline/data_long/` (git-ignored, reproducible); the existing `data/` directory is never written to.

**Tech Stack:** Node.js ≥ 20 (node:test, CommonJS), Python 3 (stdlib + requests, already used by the repo), `dukascopy-node` (the only new dependency, dev-only, exact-pinned, installed via `sfw`).

## Global Constraints

- **Supply chain (spec §10):** every package-manager command is wrapped: `sfw npm …`, `sfw npx …`, `sfw pip …`. If `sfw` is missing or errors, STOP and report — never fall back to bare npm. Installs use `--ignore-scripts --save-exact`. `sfw` is installed at v1.12.0 (verified 2026-07-03).
- **Zero new runtime dependencies** for simulation code. Only `dukascopy-node` is allowed, as a dev dependency of `tools/fetch/`, exact-pinned with committed lockfile.
- **Legacy read-only:** `v5/js/engine_v4.js`…`engine_v9.js`, `backtest_real.js`, `analyze_be_exits.js`, everything in `v5/data_pipeline/data/`, and `real_results_cache.json` must not be modified. New engine work goes in the `engine_v6f.js` fork.
- **All timestamps UTC**, unix **seconds** in CSVs (project data contract: `time,open,high,low,close,volume`).
- **Determinism:** no `Date.now()`/`Math.random()` in simulation paths; bootstrap uses seeded mulberry32 (seed 42). Same data + config ⇒ identical trades.
- Run all Node commands from `v5/js/` unless stated otherwise (relative `require` paths depend on it).
- Commit after every green test cycle; commit messages end with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.

## File Structure

```
v5/js/
  engine_v6f.js            fork of engine_v6.js; HTF closed-bar fix only (Task 6)
  backtest_truth.js        new harness CLI (Task 8)
  truth/
    assets.js              asset registry: type, minGrade, session flags (Task 1)
    costs.json             per-asset cost table (Task 1)
    costs.js               cost model (Task 1)
    fills.js               entry-fill validation (Task 2)
    exits.js               PropTP 50/30/20 + BE, conservative intrabar (Task 3)
    metrics2.js            PF/WR/long-short/regime splits, time-ordered DD, bootstrap CI (Task 4)
    regimes.js             D1 aggregation, ADX(14), regime tagging (Task 5)
    load.js                CSV loader, weekend filter non-crypto only (Task 7)
    report.js              JSON + static HTML report writer (Task 8)
    build_regimes.js       CLI: H1 CSVs -> regimes CSVs (Task 5)
    test/
      costs.test.js  fills.test.js  exits.test.js  metrics2.test.js
      regimes.test.js  engine_v6f.test.js  load.test.js  truth_integration.test.js
v5/data_pipeline/
  fetch_long.py            Binance full-history fetcher -> data_long/ (Task 9)
  check_data.py            integrity census -> .meta.json per CSV (Task 11)
  data_long/               (git-ignored) long-history CSVs + regimes/ + *.meta.json
tools/fetch/
  package.json             dukascopy-node pinned (Task 10)
  fetch_dukascopy.mjs      forex/metals/indices fetcher -> data_long/ (Task 10)
docs/superpowers/
  phase0-verdict.md        final deliverable (Task 12)
```

Deviation from spec §5.1, deliberate: instead of copying `data/` to a frozen backup, new data goes to a **new** `data_long/` directory and `data/` is simply never written. The frozen Dec–Mar window is already preserved twice: in `data/` itself and in git commit `4307415`. Same safety, less duplication.

---

### Task 1: Scaffolding + cost model

**Files:**
- Create: `v5/js/truth/assets.js`, `v5/js/truth/costs.json`, `v5/js/truth/costs.js`
- Test: `v5/js/truth/test/costs.test.js`
- Modify: `.gitignore` (repo root; create if absent)

**Interfaces:**
- Produces: `assets.js` exports `ASSETS: {[name]: {type: 'crypto'|'prop', minGrade: 'A'|'A+'}}`.
- Produces: `costs.js` exports `loadCosts(path?) -> costsCfg`, `costPerSide(cfg, price) -> number` (price units), `roundTripCostR(cfg, entry, risk) -> number` (R units).

- [ ] **Step 1: Check Node version and create directories**

```bash
node --version   # expect >= v20; node:test requires it
mkdir -p v5/js/truth/test tools/fetch
```

- [ ] **Step 2: Add git ignores**

Append to `.gitignore` (create the file at repo root if it doesn't exist):

```
v5/data_pipeline/data_long/
tools/fetch/node_modules/
v5/js/truth_report/
```

- [ ] **Step 3: Write the failing test**

`v5/js/truth/test/costs.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { costPerSide, roundTripCostR, loadCosts } = require('../costs.js');

test('absolute cost fields: spread/2 + slippage + commissionPct*price', () => {
  const cfg = { spread: 0.020, slippage: 0.004, commissionPct: 0.00003 };
  // price 195 (GBPJPY-like): 0.010 + 0.004 + 0.00585 = 0.01985
  assert.ok(Math.abs(costPerSide(cfg, 195) - 0.01985) < 1e-9);
});

test('relative cost fields resolve against price', () => {
  const cfg = { spreadPct: 0.0002, slippagePct: 0.0003, commissionPct: 0.0005 };
  // price 100: spread 0.02 -> half 0.01; slip 0.03; comm 0.05 => 0.09
  assert.ok(Math.abs(costPerSide(cfg, 100) - 0.09) < 1e-9);
});

test('roundTripCostR converts two sides into R units', () => {
  const cfg = { spread: 0.02, slippage: 0.0, commissionPct: 0 };
  // per side 0.01, round trip 0.02; risk 0.5 => 0.04 R
  assert.ok(Math.abs(roundTripCostR(cfg, 195, 0.5) - 0.04) < 1e-9);
});

test('loadCosts returns an entry for every asset in the registry', () => {
  const { ASSETS } = require('../assets.js');
  const costs = loadCosts();
  for (const name of Object.keys(ASSETS)) assert.ok(costs[name], `missing costs for ${name}`);
});
```

- [ ] **Step 4: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/costs.test.js
```
Expected: FAIL, `Cannot find module '../costs.js'`.

- [ ] **Step 5: Write assets.js**

`v5/js/truth/assets.js`:

```js
// Asset registry for the truth harness.
// minGrade mirrors legacy backtest_real.js behavior (A+ only for WIF/JUP).
// Names cover both the frozen data/ window (ES, NQ, BTCUSD) and the
// data_long/ window (SPX500, NAS100 from Dukascopy; BTCUSDT from Binance).
const ASSETS = {
  BTCUSDT: { type: 'crypto', minGrade: 'A' },
  BTCUSD:  { type: 'crypto', minGrade: 'A' },   // frozen-window name
  ETHUSDT: { type: 'crypto', minGrade: 'A' },
  SOLUSDT: { type: 'crypto', minGrade: 'A' },
  WIFUSDT: { type: 'crypto', minGrade: 'A+' },
  JUPUSDT: { type: 'crypto', minGrade: 'A+' },
  GBPJPY:  { type: 'prop', minGrade: 'A' },
  USDJPY:  { type: 'prop', minGrade: 'A' },
  EURUSD:  { type: 'prop', minGrade: 'A' },     // negative control
  GBPUSD:  { type: 'prop', minGrade: 'A' },     // negative control
  XAUUSD:  { type: 'prop', minGrade: 'A' },
  XAGUSD:  { type: 'prop', minGrade: 'A' },
  ES:      { type: 'prop', minGrade: 'A' },     // frozen-window name (SPY prices)
  NQ:      { type: 'prop', minGrade: 'A' },     // frozen-window name (QQQ prices)
  SPX500:  { type: 'prop', minGrade: 'A' },     // Dukascopy usa500idxusd
  NAS100:  { type: 'prop', minGrade: 'A' },     // Dukascopy usatechidxusd
};
module.exports = { ASSETS };
```

Verification sub-step: open `v5/js/backtest_real.js` and find its asset metadata table (around lines 20–40, `ASSET_META`). Confirm which assets use minGrade `A+` in the legacy harness and correct `assets.js` if it disagrees (recon says WIFUSDT/JUPUSDT are A+, rest A).

- [ ] **Step 6: Write costs.json**

`v5/js/truth/costs.json` — conservative retail/prop estimates; absolute fields are price units, `*Pct` fields are fractions of price; `commissionPct` is per side:

```json
{
  "GBPJPY":  { "spread": 0.020,   "slippage": 0.004,   "commissionPct": 0.00003 },
  "USDJPY":  { "spread": 0.012,   "slippage": 0.002,   "commissionPct": 0.00003 },
  "EURUSD":  { "spread": 0.00008, "slippage": 0.00002, "commissionPct": 0.00003 },
  "GBPUSD":  { "spread": 0.00010, "slippage": 0.00003, "commissionPct": 0.00003 },
  "XAUUSD":  { "spread": 0.28,    "slippage": 0.07,    "commissionPct": 0.00003 },
  "XAGUSD":  { "spread": 0.020,   "slippage": 0.005,   "commissionPct": 0.00003 },
  "ES":      { "spreadPct": 0.00012, "slippagePct": 0.00004, "commissionPct": 0 },
  "NQ":      { "spreadPct": 0.00015, "slippagePct": 0.00005, "commissionPct": 0 },
  "SPX500":  { "spreadPct": 0.00012, "slippagePct": 0.00004, "commissionPct": 0 },
  "NAS100":  { "spreadPct": 0.00015, "slippagePct": 0.00005, "commissionPct": 0 },
  "BTCUSDT": { "spreadPct": 0.0001,  "slippagePct": 0.0002,  "commissionPct": 0.0005 },
  "BTCUSD":  { "spreadPct": 0.0001,  "slippagePct": 0.0002,  "commissionPct": 0.0005 },
  "ETHUSDT": { "spreadPct": 0.0001,  "slippagePct": 0.0002,  "commissionPct": 0.0005 },
  "SOLUSDT": { "spreadPct": 0.0002,  "slippagePct": 0.0003,  "commissionPct": 0.0005 },
  "WIFUSDT": { "spreadPct": 0.0004,  "slippagePct": 0.0005,  "commissionPct": 0.0005 },
  "JUPUSDT": { "spreadPct": 0.0004,  "slippagePct": 0.0005,  "commissionPct": 0.0005 }
}
```

Rationale to keep in a comment at the top of `costs.js`: FX/metals ≈ FTMO-style raw spread + $3/lot/side commission; indices ≈ CFD spread as bp of price; crypto ≈ MiCA-venue perp taker fee 5 bp/side + spread + impact. Conservative on purpose — if the edge only exists below these costs, it is not tradeable.

- [ ] **Step 7: Write costs.js**

`v5/js/truth/costs.js`:

```js
// Cost model. FX/metals: FTMO-style raw spread + commission per side.
// Indices: CFD spread in bp. Crypto: MiCA-venue taker fee + spread + impact.
// Absolute fields (spread, slippage) are price units; *Pct fields are
// fractions of current price; commissionPct is per side.
const fs = require('fs');
const path = require('path');

function loadCosts(p = path.join(__dirname, 'costs.json')) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function costPerSide(cfg, price) {
  const spread = cfg.spread ?? (cfg.spreadPct ?? 0) * price;
  const slip = cfg.slippage ?? (cfg.slippagePct ?? 0) * price;
  const comm = (cfg.commissionPct ?? 0) * price;
  return spread / 2 + slip + comm;
}

function roundTripCostR(cfg, entry, risk) {
  if (!(risk > 0)) throw new Error('risk must be > 0');
  return (2 * costPerSide(cfg, entry)) / risk;
}

module.exports = { loadCosts, costPerSide, roundTripCostR };
```

- [ ] **Step 8: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/costs.test.js
```
Expected: 4 pass, 0 fail.

- [ ] **Step 9: Commit**

```bash
git add .gitignore v5/js/truth
git commit -m "feat(truth): asset registry and per-asset cost model

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: Entry-fill validation

**Files:**
- Create: `v5/js/truth/fills.js`
- Test: `v5/js/truth/test/fills.test.js`

**Interfaces:**
- Consumes: signal objects shaped like engine_v6 output: `{dir: 'BUY'|'SELL', entry: number, isLimit: boolean}`.
- Produces: `resolveEntryFill(sig, bars, signalBarIdx, opts?) -> {filled: boolean, fillBarIdx?: number, fillPrice?: number}`. `bars` are `{open,high,low,close,time}`. Default `opts.validityBars = 12` (matches v8's 1h zone expiry — the only zone-lifetime precedent in the codebase).

- [ ] **Step 1: Write the failing test**

`v5/js/truth/test/fills.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { resolveEntryFill } = require('../fills.js');

const B = (o, h, l, c, t) => ({ open: o, high: h, low: l, close: c, time: t });

test('market order fills at next bar open', () => {
  const bars = [B(100, 101, 99, 100, 0), B(100.5, 102, 100, 101, 300)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 100, isLimit: false }, bars, 0);
  assert.deepStrictEqual(r, { filled: true, fillBarIdx: 1, fillPrice: 100.5 });
});

test('BUY limit fills only when a later bar trades down to entry', () => {
  const bars = [B(100,101,99.5,100,0), B(100,101,99.6,100.5,300), B(100.4,100.6,98.9,99,600)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 99.2, isLimit: true }, bars, 0);
  assert.strictEqual(r.filled, true);
  assert.strictEqual(r.fillBarIdx, 2);        // bar 1 low 99.6 > 99.2, no fill
  assert.strictEqual(r.fillPrice, 99.2);      // no price improvement modeled
});

test('SELL limit fills when a later bar trades up to entry', () => {
  const bars = [B(100,101,99,100,0), B(100,102.5,99.8,102,300)];
  const r = resolveEntryFill({ dir: 'SELL', entry: 102.2, isLimit: true }, bars, 0);
  assert.deepStrictEqual(r, { filled: true, fillBarIdx: 1, fillPrice: 102.2 });
});

test('limit expires unfilled after validityBars', () => {
  const bars = [B(100,101,99.5,100,0)];
  for (let i = 1; i <= 15; i++) bars.push(B(100,101,99.5,100, i * 300)); // never reaches 99
  const r = resolveEntryFill({ dir: 'BUY', entry: 99, isLimit: true }, bars, 0, { validityBars: 12 });
  assert.deepStrictEqual(r, { filled: false });
});

test('market order at end of data does not fill', () => {
  const bars = [B(100,101,99,100,0)];
  const r = resolveEntryFill({ dir: 'BUY', entry: 100, isLimit: false }, bars, 0);
  assert.deepStrictEqual(r, { filled: false });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/fills.test.js
```
Expected: FAIL, `Cannot find module '../fills.js'`.

- [ ] **Step 3: Write fills.js**

`v5/js/truth/fills.js`:

```js
// Entry-fill semantics. Legacy harness assumed every signal filled at
// signal.entry — optimistic for limit orders that price never touched.
// Here: market orders fill at the NEXT bar's open; limit orders fill only
// when a later bar trades through the limit price within validityBars.
// No price improvement is modeled (gap through a limit fills at the limit).
function resolveEntryFill(sig, bars, signalBarIdx, opts = {}) {
  const validity = opts.validityBars ?? 12;
  if (!sig.isLimit) {
    const idx = signalBarIdx + 1;
    if (idx >= bars.length) return { filled: false };
    return { filled: true, fillBarIdx: idx, fillPrice: bars[idx].open };
  }
  const last = Math.min(signalBarIdx + validity, bars.length - 1);
  for (let i = signalBarIdx + 1; i <= last; i++) {
    const b = bars[i];
    const touched = sig.dir === 'BUY' ? b.low <= sig.entry : b.high >= sig.entry;
    if (touched) return { filled: true, fillBarIdx: i, fillPrice: sig.entry };
  }
  return { filled: false };
}

module.exports = { resolveEntryFill };
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/fills.test.js
```
Expected: 5 pass.

- [ ] **Step 5: Commit**

```bash
git add v5/js/truth/fills.js v5/js/truth/test/fills.test.js
git commit -m "feat(truth): limit/market entry-fill validation

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: PropTP exit simulation (50/30/20 + BE, conservative intrabar)

**Files:**
- Create: `v5/js/truth/exits.js`
- Test: `v5/js/truth/test/exits.test.js`

**Interfaces:**
- Consumes: trade objects `{dir, entry, sl, tp1, tp2, tp3}` (actual prices, from the signal after fill-price rebasing — see Task 8) and `bars`, `fillBarIdx`.
- Produces: `simulateExits(trade, bars, fillBarIdx, opts?) -> {grossR, outcome, exitBarIdx, exitTime, ambiguity, legs}` where `outcome ∈ 'sl'|'be_exit'|'tp3'|'timeout'|'tp1_timeout'|'eod'`, `grossR` is the realized R multiple before costs, `legs` is the list of partial closes `[{frac, r, barIdx}]`, `ambiguity` counts same-bar TP1+BE-retrace events booked conservatively. Default `opts.maxBars = 80` (legacy MAX_BARS_HOLD).
- Model implemented (the documented PropTP, unlike legacy code): close 50% at tp1, 30% at tp2, 20% at tp3; stop moves to entry (BE) after tp1. R credited from **actual price distances** (`(exit-entry)/risk`), never hardcoded. SL checked before TPs within each bar (conservative). On the tp1 bar, if the same bar also retraces through entry, the remainder is booked as a BE stop (conservative), counted in `ambiguity`. Timeout/end-of-data marks remaining position to that bar's close (legacy dropped it at 0R — bug).

- [ ] **Step 1: Write the failing test**

`v5/js/truth/test/exits.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { simulateExits } = require('../exits.js');

const B = (o,h,l,c,t) => ({ open:o, high:h, low:l, close:c, time:t });
// BUY entry 100, sl 99 (risk 1), tp1 101, tp2 101.5, tp3 102
const T = { dir:'BUY', entry:100, sl:99, tp1:101, tp2:101.5, tp3:102 };

test('straight loss: -1R', () => {
  const bars = [B(100,100.2,98.9,99,0)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'sl');
  assert.ok(Math.abs(r.grossR - (-1)) < 1e-9);
});

test('full ladder: 0.5*1R + 0.3*1.5R + 0.2*2R = 1.35R', () => {
  const bars = [B(100,100.5,99.9,100.4,0), B(100.4,102.1,100.3,102,300)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'tp3');
  assert.ok(Math.abs(r.grossR - 1.35) < 1e-9, `got ${r.grossR}`);
});

test('tp1 then BE stop-out: +0.5R', () => {
  const bars = [B(100,101.2,99.9,101,0), B(101,101.2,99.95,100,300)];
  // bar0 hits tp1 (high 101.2 >= 101), low 99.9 stays above entry... wait 99.9 < 100
  // -> same-bar retrace: conservative BE booking on bar 0
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'be_exit');
  assert.strictEqual(r.ambiguity, 1);
  assert.ok(Math.abs(r.grossR - 0.5) < 1e-9);
});

test('tp1 clean, BE stop next bar: +0.5R, no ambiguity', () => {
  const bars = [B(100,101.2,100.05,101,0), B(101,101.3,99.9,100,300)];
  const r = simulateExits(T, bars, 0);
  assert.strictEqual(r.outcome, 'be_exit');
  assert.strictEqual(r.ambiguity, 0);
  assert.ok(Math.abs(r.grossR - 0.5) < 1e-9);
});

test('timeout marks remaining to close', () => {
  // never reaches tp1 or sl; closes at 100.4 => 0.4R on full size
  const bars = [B(100,100.5,99.8,100.4,0), B(100.4,100.6,100.1,100.4,300)];
  const r = simulateExits(T, bars, 0, { maxBars: 2 });
  assert.strictEqual(r.outcome, 'timeout');
  assert.ok(Math.abs(r.grossR - 0.4) < 1e-9);
});

test('tp1 then timeout marks remaining 50% to close', () => {
  // bar0: clean tp1 (low above entry). bar1: drifts, closes 100.6
  const bars = [B(100,101.2,100.05,101,0), B(101,101.2,100.4,100.6,300)];
  const r = simulateExits(T, bars, 0, { maxBars: 2 });
  assert.strictEqual(r.outcome, 'tp1_timeout');
  // 0.5*1R + 0.5*0.6R = 0.8R
  assert.ok(Math.abs(r.grossR - 0.8) < 1e-9, `got ${r.grossR}`);
});

test('SELL mirror: full ladder 1.35R', () => {
  const S = { dir:'SELL', entry:100, sl:101, tp1:99, tp2:98.5, tp3:98 };
  const bars = [B(100,100.1,99.6,99.7,0), B(99.7,99.8,97.9,98,300)];
  const r = simulateExits(S, bars, 0);
  assert.strictEqual(r.outcome, 'tp3');
  assert.ok(Math.abs(r.grossR - 1.35) < 1e-9);
});

test('R computed from actual prices, not hardcoded (wide tp1)', () => {
  const W = { dir:'BUY', entry:100, sl:99, tp1:101.8, tp2:102, tp3:102.2 };
  const bars = [B(100,101.9,100.05,101.8,0), B(101.8,101.9,99.9,100,300)];
  const r = simulateExits(W, bars, 0);
  // 0.5 * 1.8R banked, remainder BE => 0.9R (legacy would credit 0.5R)
  assert.ok(Math.abs(r.grossR - 0.9) < 1e-9, `got ${r.grossR}`);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/exits.test.js
```
Expected: FAIL, `Cannot find module '../exits.js'`.

- [ ] **Step 3: Write exits.js**

`v5/js/truth/exits.js`:

```js
// Documented PropTP model, simulated honestly:
//   50% closed at tp1, 30% at tp2, 20% at tp3, stop -> entry after tp1.
// R is credited from actual price distances. Within a bar the stop is
// checked before targets (conservative). If the tp1 bar also retraces
// through entry, the remainder is booked as a BE stop on that same bar
// (conservative; counted in `ambiguity`). Timeout and end-of-data mark
// the remaining fraction to the last bar's close.
function simulateExits(trade, bars, fillBarIdx, opts = {}) {
  const maxBars = opts.maxBars ?? 80;
  const { dir, entry, sl, tp1, tp2, tp3 } = trade;
  const risk = Math.abs(entry - sl);
  if (!(risk > 0)) throw new Error('invalid trade: risk <= 0');
  const sgn = dir === 'BUY' ? 1 : -1;
  const rOf = p => (sgn * (p - entry)) / risk;

  let remaining = 1, grossR = 0, beSet = false, hit1 = false, hit2 = false;
  let ambiguity = 0, exitBarIdx = null, outcome = null;
  const legs = [];
  const end = Math.min(fillBarIdx + maxBars, bars.length);
  let lastIdx = fillBarIdx;

  for (let i = fillBarIdx; i < end && remaining > 0; i++) {
    const b = bars[i];
    lastIdx = i;
    const stop = beSet ? entry : sl;
    const hitsStop = dir === 'BUY' ? b.low <= stop : b.high >= stop;
    const hitsTP = p => (dir === 'BUY' ? b.high >= p : b.low <= p);

    if (hitsStop) {
      grossR += remaining * rOf(stop);
      legs.push({ frac: remaining, r: rOf(stop), barIdx: i });
      remaining = 0; outcome = beSet ? 'be_exit' : 'sl'; exitBarIdx = i;
      break;
    }
    if (!hit1 && hitsTP(tp1)) {
      grossR += 0.5 * rOf(tp1);
      legs.push({ frac: 0.5, r: rOf(tp1), barIdx: i });
      remaining -= 0.5; hit1 = true; beSet = true;
      const retraced = dir === 'BUY' ? b.low <= entry : b.high >= entry;
      if (retraced) {
        ambiguity++;
        legs.push({ frac: remaining, r: 0, barIdx: i });
        remaining = 0; outcome = 'be_exit'; exitBarIdx = i;
        break;
      }
    }
    if (hit1 && !hit2 && remaining > 0 && hitsTP(tp2)) {
      grossR += 0.3 * rOf(tp2);
      legs.push({ frac: 0.3, r: rOf(tp2), barIdx: i });
      remaining -= 0.3; hit2 = true;
    }
    if (hit2 && remaining > 0 && hitsTP(tp3)) {
      grossR += remaining * rOf(tp3);
      legs.push({ frac: remaining, r: rOf(tp3), barIdx: i });
      remaining = 0; outcome = 'tp3'; exitBarIdx = i;
      break;
    }
  }

  if (remaining > 0) {
    const b = bars[lastIdx];
    grossR += remaining * rOf(b.close);
    legs.push({ frac: remaining, r: rOf(b.close), barIdx: lastIdx });
    exitBarIdx = lastIdx;
    const ranOut = lastIdx === bars.length - 1 && bars.length < fillBarIdx + maxBars;
    outcome = ranOut ? 'eod' : (hit1 ? 'tp1_timeout' : 'timeout');
    remaining = 0;
  }

  return { grossR, outcome, exitBarIdx, exitTime: bars[exitBarIdx].time, ambiguity, legs };
}

module.exports = { simulateExits };
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/exits.test.js
```
Expected: 8 pass. If the timeout test reports `eod` instead of `timeout`, the `ranOut` condition is inverted for that fixture — the intent: `eod` only when the loop was cut short by running out of bars, `timeout`/`tp1_timeout` when `maxBars` elapsed with data remaining.

- [ ] **Step 5: Commit**

```bash
git add v5/js/truth/exits.js v5/js/truth/test/exits.test.js
git commit -m "feat(truth): honest PropTP 50/30/20 exit simulation

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: Metrics — net PF, long/short and regime splits, time-ordered DD, bootstrap CI

**Files:**
- Create: `v5/js/truth/metrics2.js`
- Test: `v5/js/truth/test/metrics2.test.js`

**Interfaces:**
- Consumes: trade records `{dir: 'BUY'|'SELL', netR: number, exitTime: number, outcome: string, regime?: string}`.
- Produces:
  - `basicMetrics(trades) -> {trades, pf, wr, avgR, netR, maxConsecLoss, outcomeDist}` (`pf` capped at 99; `null` if < 5 trades)
  - `splitMetrics(trades) -> {all, long, short, byRegime: {[regime]: metrics}}`
  - `equityDD(trades, riskPct=0.01) -> {maxDDPct, endEquity}` — trades sorted by `exitTime` before compounding
  - `bootstrapPF(trades, n=1000, seed=42) -> {lo, hi, median}` — 95% CI via trade resampling, seeded mulberry32
  - `mulberry32(seed) -> () => number` (exported for reuse)

- [ ] **Step 1: Write the failing test**

`v5/js/truth/test/metrics2.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { basicMetrics, splitMetrics, equityDD, bootstrapPF, mulberry32 } = require('../metrics2.js');

const mk = (netR, dir = 'BUY', exitTime = 0, regime = 'range') =>
  ({ dir, netR, exitTime, outcome: netR > 0 ? 'tp3' : 'sl', regime });

test('basicMetrics computes PF and WR', () => {
  const trades = [mk(1), mk(1), mk(1), mk(-1), mk(-1)];
  const m = basicMetrics(trades);
  assert.ok(Math.abs(m.pf - 1.5) < 1e-9);
  assert.ok(Math.abs(m.wr - 0.6) < 1e-9);
  assert.strictEqual(m.trades, 5);
});

test('basicMetrics returns null under 5 trades', () => {
  assert.strictEqual(basicMetrics([mk(1), mk(1)]), null);
});

test('splitMetrics separates directions and regimes', () => {
  const trades = [
    mk(1,'BUY',0,'trend_up'), mk(1,'BUY',1,'trend_up'), mk(-1,'BUY',2,'trend_up'),
    mk(1,'BUY',3,'trend_up'), mk(1,'BUY',4,'trend_up'),
    mk(-1,'SELL',5,'range'), mk(-1,'SELL',6,'range'), mk(1,'SELL',7,'range'),
    mk(-1,'SELL',8,'range'), mk(-1,'SELL',9,'range'),
  ];
  const s = splitMetrics(trades);
  assert.strictEqual(s.long.trades, 5);
  assert.strictEqual(s.short.trades, 5);
  assert.ok(s.long.pf > 1 && s.short.pf < 1);
  assert.ok(s.byRegime.trend_up.pf > 1 && s.byRegime.range.pf < 1);
});

test('equityDD orders by exitTime before compounding', () => {
  // out of order input: big loss happens FIRST in time
  const trades = [mk(4,'BUY',100), mk(-1,'BUY',50), mk(-1,'BUY',60)];
  const { maxDDPct } = equityDD(trades, 0.01);
  // ordered: -1%, -1% (dd ~1.99%), then +4% -> maxDD ≈ 1.99%
  assert.ok(maxDDPct > 0.019 && maxDDPct < 0.021, `got ${maxDDPct}`);
});

test('mulberry32 is deterministic', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 5; i++) assert.strictEqual(a(), b());
});

test('bootstrapPF returns a CI containing the point PF for a clear edge', () => {
  const trades = [];
  for (let i = 0; i < 60; i++) trades.push(mk(i % 3 === 0 ? -1 : 1, 'BUY', i));
  const { lo, hi, median } = bootstrapPF(trades, 500, 42);
  assert.ok(lo > 1, `lo ${lo} should exceed 1 for a 2:1 win pattern`);
  assert.ok(lo <= median && median <= hi);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/metrics2.test.js
```
Expected: FAIL, `Cannot find module '../metrics2.js'`.

- [ ] **Step 3: Write metrics2.js**

`v5/js/truth/metrics2.js`:

```js
// Honest metrics. No annualized Sharpe (legacy's sqrt(252*78) per-trade
// annualization was meaningless). DD is computed on the time-ordered
// closed-trade equity curve at fixed fractional risk.
function basicMetrics(trades) {
  if (!trades || trades.length < 5) return null;
  let posR = 0, negR = 0, wins = 0, consec = 0, maxConsecLoss = 0, sumR = 0;
  const outcomeDist = {};
  for (const t of trades) {
    sumR += t.netR;
    if (t.netR > 0) { posR += t.netR; wins++; consec = 0; }
    else { negR += -t.netR; consec++; if (consec > maxConsecLoss) maxConsecLoss = consec; }
    outcomeDist[t.outcome] = (outcomeDist[t.outcome] || 0) + 1;
  }
  const pf = negR === 0 ? 99 : Math.min(99, posR / negR);
  return {
    trades: trades.length, pf, wr: wins / trades.length,
    avgR: sumR / trades.length, netR: sumR, maxConsecLoss, outcomeDist,
  };
}

function splitMetrics(trades) {
  const byRegime = {};
  for (const t of trades) {
    const r = t.regime || 'unknown';
    (byRegime[r] = byRegime[r] || []).push(t);
  }
  const out = {
    all: basicMetrics(trades),
    long: basicMetrics(trades.filter(t => t.dir === 'BUY')),
    short: basicMetrics(trades.filter(t => t.dir === 'SELL')),
    byRegime: {},
    longCount: trades.filter(t => t.dir === 'BUY').length,
    shortCount: trades.filter(t => t.dir === 'SELL').length,
  };
  for (const [r, ts] of Object.entries(byRegime)) out.byRegime[r] = basicMetrics(ts);
  return out;
}

function equityDD(trades, riskPct = 0.01) {
  const ordered = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  let eq = 1, peak = 1, maxDDPct = 0;
  for (const t of ordered) {
    eq *= 1 + t.netR * riskPct;
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak;
    if (dd > maxDDPct) maxDDPct = dd;
  }
  return { maxDDPct, endEquity: eq };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrapPF(trades, n = 1000, seed = 42) {
  const rnd = mulberry32(seed);
  const pfs = [];
  for (let k = 0; k < n; k++) {
    let posR = 0, negR = 0;
    for (let i = 0; i < trades.length; i++) {
      const t = trades[Math.floor(rnd() * trades.length)];
      if (t.netR > 0) posR += t.netR; else negR += -t.netR;
    }
    pfs.push(negR === 0 ? 99 : Math.min(99, posR / negR));
  }
  pfs.sort((a, b) => a - b);
  const q = p => pfs[Math.min(pfs.length - 1, Math.floor(p * pfs.length))];
  return { lo: q(0.025), hi: q(0.975), median: q(0.5) };
}

module.exports = { basicMetrics, splitMetrics, equityDD, bootstrapPF, mulberry32 };
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/metrics2.test.js
```
Expected: 6 pass.

- [ ] **Step 5: Commit**

```bash
git add v5/js/truth/metrics2.js v5/js/truth/test/metrics2.test.js
git commit -m "feat(truth): net metrics with direction/regime splits, ordered DD, bootstrap CI

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: CSV loader (weekend filter for non-crypto only)

**Files:**
- Create: `v5/js/truth/load.js`
- Test: `v5/js/truth/test/load.test.js`

**Interfaces:**
- Consumes: `ASSETS` from Task 1.
- Produces: `loadCSV(filePath, {dropWeekends}) -> bars[]` where each bar is `{time, open, high, low, close, volume, hour, minute, dow}` (hour/minute/dow in UTC; `volume` kept as-is, 0 stays 0 — no `|| 1000` coercion); `loadAsset(dataDir, asset) -> {m5, h1}` (either may be `null` if the file is missing) which applies `dropWeekends: true` only when `ASSETS[asset].type !== 'crypto'` — this fixes the legacy bug that deleted ~28% of 24/7 crypto data.

- [ ] **Step 1: Write the failing test**

`v5/js/truth/test/load.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadCSV } = require('../load.js');

// 2026-06-26 = Friday, 2026-06-27 = Saturday, 2026-06-29 = Monday (UTC)
const FRI = Date.UTC(2026, 5, 26, 10, 30) / 1000;
const SAT = Date.UTC(2026, 5, 27, 10, 30) / 1000;
const MON = Date.UTC(2026, 5, 29, 10, 30) / 1000;

function fixture(rows, header = 'time,open,high,low,close,volume') {
  const p = path.join(os.tmpdir(), `truthload-${process.pid}-${rows.length}.csv`);
  fs.writeFileSync(p, header + '\n' + rows.join('\n') + '\n');
  return p;
}

test('parses rows and tags UTC hour/minute/dow', () => {
  const p = fixture([`${FRI},1,2,0.5,1.5,100`]);
  const bars = loadCSV(p, { dropWeekends: false });
  assert.strictEqual(bars.length, 1);
  assert.strictEqual(bars[0].hour, 10);
  assert.strictEqual(bars[0].minute, 30);
  assert.strictEqual(bars[0].dow, 5); // Friday
  assert.strictEqual(bars[0].volume, 100);
});

test('dropWeekends removes Sat/Sun only when asked', () => {
  const rows = [`${FRI},1,2,0.5,1.5,0`, `${SAT},1,2,0.5,1.5,0`, `${MON},1,2,0.5,1.5,0`];
  assert.strictEqual(loadCSV(fixture(rows), { dropWeekends: true }).length, 2);
  assert.strictEqual(loadCSV(fixture(rows), { dropWeekends: false }).length, 3);
});

test('drops NaN rows, keeps zero volume as 0, tolerates extra columns', () => {
  const p = fixture(
    [`${FRI},1,2,0.5,1.5,0,2026-06-26T10:30:00`, `${SAT},abc,2,0.5,1.5,0,x`],
    'time,open,high,low,close,volume,datetime'
  );
  const bars = loadCSV(p, { dropWeekends: false });
  assert.strictEqual(bars.length, 1);
  assert.strictEqual(bars[0].volume, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/load.test.js
```
Expected: FAIL, `Cannot find module '../load.js'`.

- [ ] **Step 3: Write load.js**

`v5/js/truth/load.js`:

```js
const fs = require('fs');
const path = require('path');
const { ASSETS } = require('./assets.js');

// Header-based CSV parsing (tolerates extra columns like the TwelveData
// 'datetime' column). Volume is kept verbatim — zero means zero; the
// legacy `|| 1000` coercion is banned here.
function loadCSV(filePath, { dropWeekends }) {
  const raw = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  const header = raw[0].toLowerCase().split(',').map(s => s.trim());
  const col = name => header.indexOf(name);
  const [iT, iO, iH, iL, iC, iV] =
    ['time', 'open', 'high', 'low', 'close', 'volume'].map(col);
  if ([iT, iO, iH, iL, iC].some(i => i < 0)) {
    throw new Error(`${filePath}: missing required column`);
  }
  const bars = [];
  for (let r = 1; r < raw.length; r++) {
    const p = raw[r].split(',');
    const time = Number(p[iT]);
    const open = Number(p[iO]), high = Number(p[iH]);
    const low = Number(p[iL]), close = Number(p[iC]);
    const volume = iV >= 0 ? Number(p[iV]) : 0;
    if (![time, open, high, low, close].every(Number.isFinite)) continue;
    const d = new Date(time * 1000);
    const dow = d.getUTCDay();
    if (dropWeekends && (dow === 0 || dow === 6)) continue;
    bars.push({
      time, open, high, low, close,
      volume: Number.isFinite(volume) ? volume : 0,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow,
    });
  }
  return bars;
}

function loadAsset(dataDir, asset) {
  const meta = ASSETS[asset];
  if (!meta) throw new Error(`unknown asset ${asset} — add it to truth/assets.js`);
  const dropWeekends = meta.type !== 'crypto';
  const read = tf => {
    const fp = path.join(dataDir, `${asset}_${tf}.csv`);
    return fs.existsSync(fp) ? loadCSV(fp, { dropWeekends }) : null;
  };
  return { m5: read('M5'), h1: read('H1') };
}

module.exports = { loadCSV, loadAsset };
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/load.test.js
```
Expected: 3 pass.

- [ ] **Step 5: Commit**

```bash
git add v5/js/truth/load.js v5/js/truth/test/load.test.js
git commit -m "feat(truth): CSV loader with crypto-aware weekend filter

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: Regime tagging (D1 aggregation + ADX + MA slope) and CLI

**Files:**
- Create: `v5/js/truth/regimes.js`, `v5/js/truth/build_regimes.js`
- Test: `v5/js/truth/test/regimes.test.js`

**Interfaces:**
- Consumes: `loadCSV` from Task 5 (in the CLI).
- Produces (`regimes.js`):
  - `aggregateD1(bars) -> d1[]` — groups by UTC day: `{time: dayStartSec, open, high, low, close}`
  - `adxSeries(d1, period=14) -> (number|null)[]` — Wilder ADX aligned to `d1`
  - `tagRegimes(d1, opts?) -> [{time, regime}]` — regime ∈ `'trend_up'|'trend_down'|'range'`, defaults `{adxMin: 20, maPeriod: 50, slopeLookback: 10, slopeMin: 0.005}`: trend requires `adx >= adxMin` AND `|MA50 slope over 10 days| >= 0.5%`, direction from slope sign; everything else (including warmup) is `'range'`
  - `regimeLookup(tags) -> (unixTime) => regime` — returns the tag of the **previous completed UTC day** (a trade during day D is classified by data known at D's open; no lookahead), `'unknown'` before the first tag
  - `loadRegimeCSV(filePath) -> tags[]` — reads the CLI's output format `time,regime`
- Produces (`build_regimes.js`): CLI `node truth/build_regimes.js --datadir=<dir> --out=<dir>` — for every `*_H1.csv` in datadir writes `<out>/<ASSET>_regimes.csv` with header `time,regime`.

- [ ] **Step 1: Write the failing test**

`v5/js/truth/test/regimes.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { aggregateD1, adxSeries, tagRegimes, regimeLookup } = require('../regimes.js');

const DAY = 86400;

test('aggregateD1 groups by UTC day', () => {
  const bars = [];
  for (let h = 0; h < 48; h++) {
    bars.push({ time: h * 3600, open: h, high: h + 1, low: h - 1, close: h + 0.5 });
  }
  const d1 = aggregateD1(bars);
  assert.strictEqual(d1.length, 2);
  assert.strictEqual(d1[0].time, 0);
  assert.strictEqual(d1[0].open, 0);
  assert.strictEqual(d1[0].close, 23.5);
  assert.strictEqual(d1[0].high, 24);
  assert.strictEqual(d1[1].time, DAY);
});

function mkTrend(n, step) {
  const d1 = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + i * step;
    d1.push({ time: i * DAY, open: c - step, high: c + 0.3, low: c - step - 0.3, close: c });
  }
  return d1;
}

function mkRange(n) {
  const d1 = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + Math.sin(i / 2) * 0.4;
    d1.push({ time: i * DAY, open: c, high: c + 0.5, low: c - 0.5, close: c });
  }
  return d1;
}

test('steady uptrend tags trend_up once warmed up', () => {
  const tags = tagRegimes(mkTrend(90, 1));
  assert.strictEqual(tags.length, 90);
  assert.strictEqual(tags[tags.length - 1].regime, 'trend_up');
});

test('steady downtrend tags trend_down', () => {
  const tags = tagRegimes(mkTrend(90, -1));
  assert.strictEqual(tags[tags.length - 1].regime, 'trend_down');
});

test('oscillating series tags range', () => {
  const tags = tagRegimes(mkRange(90));
  assert.strictEqual(tags[tags.length - 1].regime, 'range');
});

test('adxSeries is high in trend, low in range', () => {
  const at = adxSeries(mkTrend(90, 1));
  const ar = adxSeries(mkRange(90));
  assert.ok(at[89] > 25, `trend adx ${at[89]}`);
  assert.ok(ar[89] < 20, `range adx ${ar[89]}`);
});

test('regimeLookup uses the PREVIOUS completed day (no lookahead)', () => {
  const tags = [
    { time: 0, regime: 'range' },
    { time: DAY, regime: 'trend_up' },
    { time: 2 * DAY, regime: 'trend_down' },
  ];
  const lk = regimeLookup(tags);
  assert.strictEqual(lk(DAY + 3600), 'range');        // during day 1 -> day 0's tag
  assert.strictEqual(lk(2 * DAY + 3600), 'trend_up'); // during day 2 -> day 1's tag
  assert.strictEqual(lk(1800), 'unknown');            // during day 0 -> nothing before
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/regimes.test.js
```
Expected: FAIL, `Cannot find module '../regimes.js'`.

- [ ] **Step 3: Write regimes.js**

`v5/js/truth/regimes.js`:

```js
// D1 regime classification: Wilder ADX(14) + 50-day MA slope.
// Used to answer "does the edge exist in trend_up / trend_down / range?"
const fs = require('fs');
const DAY = 86400;

function aggregateD1(bars) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const day = Math.floor(b.time / DAY) * DAY;
    if (!cur || cur.time !== day) {
      cur = { time: day, open: b.open, high: b.high, low: b.low, close: b.close };
      out.push(cur);
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  return out;
}

function adxSeries(d1, period = 14) {
  const n = d1.length;
  const adx = new Array(n).fill(null);
  if (n < 2 * period + 1) return adx;
  const tr = [], pdm = [], ndm = [];
  for (let i = 1; i < n; i++) {
    const h = d1[i].high, l = d1[i].low, pc = d1[i - 1].close;
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    const up = h - d1[i - 1].high, dn = d1[i - 1].low - l;
    pdm.push(up > dn && up > 0 ? up : 0);
    ndm.push(dn > up && dn > 0 ? dn : 0);
  }
  const sum = (a, s, e) => { let x = 0; for (let i = s; i < e; i++) x += a[i]; return x; };
  let sTR = sum(tr, 0, period), sP = sum(pdm, 0, period), sN = sum(ndm, 0, period);
  const dx = [];
  for (let i = period; i < tr.length; i++) {
    sTR = sTR - sTR / period + tr[i];
    sP = sP - sP / period + pdm[i];
    sN = sN - sN / period + ndm[i];
    const pdi = sTR === 0 ? 0 : (100 * sP) / sTR;
    const ndi = sTR === 0 ? 0 : (100 * sN) / sTR;
    const den = pdi + ndi;
    dx.push(den === 0 ? 0 : (100 * Math.abs(pdi - ndi)) / den);
  }
  // dx[k] corresponds to d1 index k + period + 1
  let a = sum(dx, 0, period) / period;
  adx[2 * period] = a;
  for (let k = period; k < dx.length; k++) {
    a = (a * (period - 1) + dx[k]) / period;
    adx[k + period + 1] = a;
  }
  return adx;
}

function tagRegimes(d1, opts = {}) {
  const { adxMin = 20, maPeriod = 50, slopeLookback = 10, slopeMin = 0.005 } = opts;
  const adx = adxSeries(d1);
  const ma = new Array(d1.length).fill(null);
  let acc = 0;
  for (let i = 0; i < d1.length; i++) {
    acc += d1[i].close;
    if (i >= maPeriod) acc -= d1[i - maPeriod].close;
    if (i >= maPeriod - 1) ma[i] = acc / maPeriod;
  }
  return d1.map((bar, i) => {
    let regime = 'range';
    const prev = i - slopeLookback;
    if (adx[i] != null && ma[i] != null && prev >= 0 && ma[prev] != null) {
      const slope = (ma[i] - ma[prev]) / ma[prev];
      if (adx[i] >= adxMin && Math.abs(slope) >= slopeMin) {
        regime = slope > 0 ? 'trend_up' : 'trend_down';
      }
    }
    return { time: bar.time, regime };
  });
}

function regimeLookup(tags) {
  const byDay = new Map(tags.map(t => [t.time, t.regime]));
  return unixTime => {
    const prevDay = (Math.floor(unixTime / DAY) - 1) * DAY;
    return byDay.get(prevDay) ?? 'unknown';
  };
}

function loadRegimeCSV(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/).slice(1);
  return lines.map(l => {
    const [time, regime] = l.split(',');
    return { time: Number(time), regime };
  });
}

module.exports = { aggregateD1, adxSeries, tagRegimes, regimeLookup, loadRegimeCSV };
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd v5/js && node --test truth/test/regimes.test.js
```
Expected: 6 pass. If the ADX assertions fail marginally, print the values and adjust the *fixture* steepness (e.g. `mkTrend(90, 1.5)`), never the thresholds.

- [ ] **Step 5: Write build_regimes.js**

`v5/js/truth/build_regimes.js`:

```js
#!/usr/bin/env node
// Usage: node truth/build_regimes.js --datadir=../data_pipeline/data_long \
//          --out=../data_pipeline/data_long/regimes
const fs = require('fs');
const path = require('path');
const { loadCSV } = require('./load.js');
const { aggregateD1, tagRegimes } = require('./regimes.js');

const arg = (name, dflt) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : dflt;
};
const dataDir = arg('datadir');
const outDir = arg('out');
if (!dataDir || !outDir) { console.error('need --datadir and --out'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

for (const f of fs.readdirSync(dataDir).filter(f => f.endsWith('_H1.csv'))) {
  const asset = f.replace('_H1.csv', '');
  // weekends irrelevant for D1 aggregation; keep all bars
  const h1 = loadCSV(path.join(dataDir, f), { dropWeekends: false });
  const tags = tagRegimes(aggregateD1(h1));
  const csv = 'time,regime\n' + tags.map(t => `${t.time},${t.regime}`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, `${asset}_regimes.csv`), csv);
  const dist = tags.reduce((m, t) => ((m[t.regime] = (m[t.regime] || 0) + 1), m), {});
  console.log(asset, JSON.stringify(dist));
}
```

- [ ] **Step 6: Smoke-run the CLI on frozen data**

```bash
cd v5/js && node truth/build_regimes.js --datadir=../data_pipeline/data --out=../data_pipeline/data_long/regimes_frozen
```
Expected: one line per H1 asset with a regime distribution; XAUUSD (Jan–Mar 2026 ATH run) should show substantial `trend_up` days.

- [ ] **Step 7: Commit**

```bash
git add v5/js/truth/regimes.js v5/js/truth/build_regimes.js v5/js/truth/test/regimes.test.js
git commit -m "feat(truth): D1 regime tagging (ADX + MA slope) with no-lookahead lookup

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 7: engine_v6f — fork with HTF lookahead fix and hour-bucket memo

**Files:**
- Create: `v5/js/engine_v6f.js` (copy of `v5/js/engine_v6.js`, then two surgical changes)
- Test: `v5/js/truth/test/engine_v6f.test.js`

**Interfaces:**
- Produces: same exports as engine_v6 (`scanV6`, `SwingTracker`, `ZoneTracker`, `isInKillZone_v6`) **plus** `getHTFBias` (newly exported for testing).
- Behavior contract: identical to engine_v6 except (a) HTF bias uses only **closed** H1 bars (`c.time + 3600 <= currentTime`), and (b) the bias is memoized per UTC hour bucket + H1 array length (pure performance; same inputs ⇒ same output). Everything else — including v6's known scoring quirks — is deliberately preserved: Phase 0 measures v6 as designed, it does not redesign it.

- [ ] **Step 1: Create the fork**

```bash
cd v5/js && cp engine_v6.js engine_v6f.js
```

- [ ] **Step 2: Read the bias function, then apply the fix**

Open `v5/js/engine_v6f.js` and locate `getHTFBias` (around line 154; confirm the exact signature — recon says the primary path is `h1Candles.filter(c => c.time <= currentTime)`). Apply:

1. Change the filter predicate from `c.time <= currentTime` to `c.time + 3600 <= currentTime` (H1 bars are open-stamped; a bar is closed only one hour after its open).
2. Wrap the function body in a memo. Insert immediately above `getHTFBias`:

```js
let _biasMemoKey = null;
let _biasMemoVal = null;
```

and at the top of `getHTFBias` (after its parameter list is known — adapt variable names to the actual signature):

```js
const hourBucket = Math.floor(currentTime / 3600);
const memoKey = hourBucket + ':' + (h1Candles ? h1Candles.length : 0);
if (memoKey === _biasMemoKey) return _biasMemoVal;
```

and before every `return` inside `getHTFBias`, capture the value:

```js
_biasMemoKey = memoKey; _biasMemoVal = <the value>; return _biasMemoVal;
```

(Refactor to a single exit point if simpler: compute `result`, set memo, `return result`.)

3. Update the file's header comment to say: fork of engine_v6 for the truth pass; changes = closed-bar HTF filter + per-hour bias memo; everything else identical.
4. Add `getHTFBias` to the `module.exports` line at the bottom of the file.

- [ ] **Step 3: Write the test**

`v5/js/truth/test/engine_v6f.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const v6f = require('../../engine_v6f.js');

// Build 60 flat H1 bars (close 100) ending at T, then one H1 bar opening AT
// T whose close is 200. A closed-bar filter must ignore that last bar.
// NOTE: adapt the getHTFBias call to the actual signature found in Step 2.
test('open H1 bar cannot leak into HTF bias', () => {
  const T = Date.UTC(2026, 5, 26, 12, 0) / 1000;
  const h1 = [];
  for (let k = 60; k >= 1; k--) {
    const t = T - k * 3600;
    h1.push({ time: t, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1 });
  }
  h1.push({ time: T, open: 100, high: 200, low: 100, close: 200, volume: 1 });
  const bias = v6f.getHTFBias(h1, T);
  // flat series -> 'range'; if the open bar leaked, the 2x close would
  // push last-close far above EMA20 and could flip the result
  assert.strictEqual(bias, 'range');
});

test('memo: repeated same-hour calls return identical value', () => {
  const T = Date.UTC(2026, 5, 26, 12, 0) / 1000;
  const h1 = [];
  for (let k = 60; k >= 1; k--) {
    h1.push({ time: T - k * 3600, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1 });
  }
  const a = v6f.getHTFBias(h1, T);
  const b = v6f.getHTFBias(h1, T + 300);   // same hour bucket
  assert.strictEqual(a, b);
});
```

If `getHTFBias`'s real signature includes extra parameters (M5 candles / index for the fallback path), pass empty/zero values so the primary H1 path is exercised, and adjust both test calls the same way.

- [ ] **Step 4: Run tests**

```bash
cd v5/js && node --test truth/test/engine_v6f.test.js
```
Expected: 2 pass. As a cross-check, temporarily point the require at `../../engine_v6.js` — the first test SHOULD then fail (bias flips because the open bar leaks). Revert the require after checking; do not commit that edit.

- [ ] **Step 5: Commit**

```bash
git add v5/js/engine_v6f.js v5/js/truth/test/engine_v6f.test.js
git commit -m "feat(truth): engine_v6f fork - closed-bar HTF filter + hourly bias memo

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 8: Truth harness + report writer + integration test

**Files:**
- Create: `v5/js/backtest_truth.js`, `v5/js/truth/report.js`
- Test: `v5/js/truth/test/truth_integration.test.js`

**Interfaces:**
- Consumes: everything from Tasks 1–7.
- Produces: CLI `node backtest_truth.js --datadir=<dir> [--assets=A,B] [--out=truth_report/run1] [--window=0] [--validity=12] [--maxbars=80] [--regimedir=<dir>]` and module exports `{ runAsset(asset, opts), main() }`. Per-asset result object: `{asset, bars, dateRange, split, grossPF, dd, ci, unfilled, invalidFills, ambiguity, maxConcurrent, trades}`.
- Honesty deltas vs legacy (each verified by an earlier task's tests): touch-validated limit fills; market fills at next bar open with SL/TP ladder rebased to the actual fill price; documented 50/30/20 PropTP; per-asset round-trip costs; crypto keeps weekends; closed-bar HTF bias (engine_v6f); time-ordered DD; bootstrap CI; regime + direction splits. Scan cadence, cooldown, freshness check, and windowing mirror legacy so the engine behaves identically.

- [ ] **Step 1: Read the legacy loop once**

Open `v5/js/backtest_real.js` lines ~305–396 (`runAsset`). Confirm: warmup start index 80, `w = m5.slice(0, i+1)`, signal freshness `sigs[0].bar === w.length - 2`, 6-bar cooldown that **skips scan calls entirely** during cooldown, per-asset fresh `SwingTracker`/`ZoneTracker`. Mirror those exact semantics below; where the plan's code disagrees with what you read, follow the legacy file and note the difference in a code comment.

- [ ] **Step 2: Write the failing integration test**

`v5/js/truth/test/truth_integration.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { runAsset } = require('../../backtest_truth.js');

const FROZEN = path.join(__dirname, '..', '..', '..', 'data_pipeline', 'data');

test('XAGUSD frozen window produces a coherent result', { timeout: 120000 }, () => {
  const r = runAsset('XAGUSD', { datadir: FROZEN, window: 0, validity: 12, maxbars: 80 });
  assert.ok(r, 'result object');
  assert.ok(r.trades.length + r.unfilled + r.invalidFills > 0, 'signals were generated');
  for (const t of r.trades) {
    assert.ok(['BUY', 'SELL'].includes(t.dir));
    assert.ok(Number.isFinite(t.netR));
    assert.ok(t.exitTime >= t.fillTime);
    assert.ok(t.costR > 0, 'costs are applied');
    assert.ok(typeof t.outcome === 'string');
  }
  // determinism: run twice, identical trade sequence
  const r2 = runAsset('XAGUSD', { datadir: FROZEN, window: 0, validity: 12, maxbars: 80 });
  assert.strictEqual(r.trades.length, r2.trades.length);
  if (r.trades.length) {
    assert.strictEqual(r.trades[0].fillTime, r2.trades[0].fillTime);
    assert.strictEqual(
      r.trades[r.trades.length - 1].netR, r2.trades[r2.trades.length - 1].netR);
  }
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
cd v5/js && node --test truth/test/truth_integration.test.js
```
Expected: FAIL, `Cannot find module '../../backtest_truth.js'`.

- [ ] **Step 4: Write backtest_truth.js**

`v5/js/backtest_truth.js`:

```js
#!/usr/bin/env node
// Truth-pass harness. Runs engine_v6f over M5 data with honest fills,
// documented PropTP exits, per-asset costs, and regime/direction splits.
// Legacy backtest_real.js is untouched; this file replaces its fill/cost/
// metrics layer while mirroring its scan cadence exactly.
const fs = require('fs');
const path = require('path');
const { ASSETS } = require('./truth/assets.js');
const { loadCosts, roundTripCostR } = require('./truth/costs.js');
const { resolveEntryFill } = require('./truth/fills.js');
const { simulateExits } = require('./truth/exits.js');
const { splitMetrics, equityDD, bootstrapPF, basicMetrics } = require('./truth/metrics2.js');
const { loadAsset } = require('./truth/load.js');
const { loadRegimeCSV, regimeLookup } = require('./truth/regimes.js');
const { scanV6, SwingTracker, ZoneTracker } = require('./engine_v6f.js');

const COSTS = loadCosts();

function maxConcurrent(trades) {
  const ev = [];
  for (const t of trades) { ev.push([t.fillTime, 1], [t.exitTime, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0;
  for (const [, d] of ev) { cur += d; if (cur > max) max = cur; }
  return max;
}

function runAsset(asset, opts) {
  const meta = ASSETS[asset];
  if (!meta) throw new Error(`unknown asset ${asset}`);
  const { m5, h1 } = loadAsset(opts.datadir, asset);
  if (!m5 || m5.length < 200) return null;
  const cost = COSTS[asset];
  if (!cost) throw new Error(`no costs configured for ${asset}`);

  let lookup = () => 'unknown';
  if (opts.regimedir) {
    const rf = path.join(opts.regimedir, `${asset}_regimes.csv`);
    if (fs.existsSync(rf)) lookup = regimeLookup(loadRegimeCSV(rf));
  }

  const swings = new SwingTracker();
  const zones = new ZoneTracker();
  const trades = [];
  let unfilled = 0, invalidFills = 0, ambiguity = 0;
  let cooldownUntil = 0;
  const h1w = [];
  let hPtr = 0;
  const winCap = opts.window || 0;

  for (let i = 80; i <= m5.length - 2; i++) {
    if (i < cooldownUntil) continue; // legacy semantics: scan skipped in cooldown
    while (h1 && hPtr < h1.length && h1[hPtr].time <= m5[i].time) h1w.push(h1[hPtr++]);
    const start = winCap > 0 ? Math.max(0, i + 1 - winCap) : 0;
    const w = m5.slice(start, i + 1);
    const sigs = scanV6(w, meta.type, meta.minGrade, swings, zones, asset, h1w);
    if (!sigs || !sigs.length || sigs[0].bar !== w.length - 2) continue;
    const sig = sigs[0];
    cooldownUntil = i + 6;

    // signal bar is m5[i-1]; actionable from bar i
    const fill = resolveEntryFill(
      { dir: sig.dir, entry: sig.entry, isLimit: !!sig.isLimit },
      m5, i - 1, { validityBars: opts.validity });
    if (!fill.filled) { unfilled++; continue; }

    const sgn = sig.dir === 'BUY' ? 1 : -1;
    const risk = sgn * (fill.fillPrice - sig.sl);
    if (!(risk > 0)) { invalidFills++; continue; }
    // PropTP ladder rebased to actual fill price (what a live EA would do)
    const trade = {
      dir: sig.dir, entry: fill.fillPrice, sl: sig.sl,
      tp1: fill.fillPrice + sgn * risk,
      tp2: fill.fillPrice + sgn * 1.5 * risk,
      tp3: fill.fillPrice + sgn * 2 * risk,
    };
    const ex = simulateExits(trade, m5, fill.fillBarIdx, { maxBars: opts.maxbars });
    ambiguity += ex.ambiguity;
    const costR = roundTripCostR(cost, fill.fillPrice, risk);
    trades.push({
      asset, dir: sig.dir, grade: sig.grade, patterns: sig.patterns,
      isLimit: !!sig.isLimit,
      signalTime: m5[i - 1].time, fillTime: m5[fill.fillBarIdx].time,
      exitTime: ex.exitTime, entry: fill.fillPrice, sl: sig.sl, risk,
      grossR: ex.grossR, costR, netR: ex.grossR - costR,
      outcome: ex.outcome, regime: lookup(m5[i - 1].time),
    });
  }

  const grossTrades = trades.map(t => ({ ...t, netR: t.grossR }));
  return {
    asset, bars: m5.length,
    dateRange: [m5[0].time, m5[m5.length - 1].time],
    split: splitMetrics(trades),
    grossPF: basicMetrics(grossTrades)?.pf ?? null,
    dd: equityDD(trades),
    ci: trades.length >= 20 ? bootstrapPF(trades) : null,
    unfilled, invalidFills, ambiguity,
    maxConcurrent: maxConcurrent(trades),
    trades,
  };
}

function main() {
  const arg = (n, d) => {
    const hit = process.argv.find(a => a.startsWith(`--${n}=`));
    return hit ? hit.split('=')[1] : d;
  };
  const opts = {
    datadir: arg('datadir'), out: arg('out', 'truth_report/run'),
    window: Number(arg('window', '0')), validity: Number(arg('validity', '12')),
    maxbars: Number(arg('maxbars', '80')), regimedir: arg('regimedir', null),
  };
  if (!opts.datadir) { console.error('need --datadir'); process.exit(1); }
  const requested = arg('assets', null);
  const assets = requested
    ? requested.split(',')
    : Object.keys(ASSETS).filter(a => fs.existsSync(path.join(opts.datadir, `${a}_M5.csv`)));
  const results = [];
  for (const a of assets) {
    const t0 = Date.now();
    const r = runAsset(a, opts);
    if (!r) { console.log(`${a}: no data, skipped`); continue; }
    results.push(r);
    const m = r.split.all;
    console.log(`${a}: trades=${r.trades.length} netPF=${m ? m.pf.toFixed(3) : 'n/a'} ` +
      `grossPF=${r.grossPF ? r.grossPF.toFixed(3) : 'n/a'} unfilled=${r.unfilled} ` +
      `dd=${(r.dd.maxDDPct * 100).toFixed(2)}% (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  const { writeReport } = require('./truth/report.js');
  writeReport(opts.out, { config: opts, results });
  console.log(`report -> ${opts.out}/index.html`);
}

if (require.main === module) main();
module.exports = { runAsset, main };
```

- [ ] **Step 5: Write report.js**

`v5/js/truth/report.js`:

```js
const fs = require('fs');
const path = require('path');

const f3 = x => (x == null ? '–' : x.toFixed(3));
const pct = x => (x == null ? '–' : (x * 100).toFixed(2) + '%');
const dt = t => new Date(t * 1000).toISOString().slice(0, 10);
const cell = m => (m ? `${f3(m.pf)} <small>(${m.trades})</small>` : '–');

function writeReport(outDir, { config, results }) {
  fs.mkdirSync(outDir, { recursive: true });
  const summary = results.map(({ trades, ...rest }) => rest);
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  for (const r of results) {
    const head = 'dir,grade,isLimit,signalTime,fillTime,exitTime,entry,sl,grossR,costR,netR,outcome,regime';
    const rows = r.trades.map(t =>
      [t.dir, t.grade, t.isLimit, t.signalTime, t.fillTime, t.exitTime,
       t.entry, t.sl, t.grossR.toFixed(4), t.costR.toFixed(4), t.netR.toFixed(4),
       t.outcome, t.regime].join(','));
    fs.writeFileSync(path.join(outDir, `trades_${r.asset}.csv`), head + '\n' + rows.join('\n') + '\n');
  }
  const rowsHtml = results.map(r => {
    const m = r.split.all;
    return `<tr><td>${r.asset}</td><td>${m ? m.trades : 0}</td>
<td><b>${m ? f3(m.pf) : '–'}</b></td>
<td>${r.ci ? `${f3(r.ci.lo)}–${f3(r.ci.hi)}` : '–'}</td>
<td>${f3(r.grossPF)}</td><td>${m ? pct(m.wr) : '–'}</td>
<td>${pct(r.dd.maxDDPct)}</td>
<td>${cell(r.split.long)}</td><td>${cell(r.split.short)}</td>
<td>${cell(r.split.byRegime.trend_up)}</td><td>${cell(r.split.byRegime.trend_down)}</td>
<td>${cell(r.split.byRegime.range)}</td>
<td>${r.unfilled}</td><td>${r.ambiguity}</td><td>${r.maxConcurrent}</td>
<td>${dt(r.dateRange[0])}→${dt(r.dateRange[1])}</td></tr>`;
  }).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><title>Truth Pass</title>
<style>body{font:14px system-ui;margin:2em}table{border-collapse:collapse}
td,th{border:1px solid #ccc;padding:4px 8px;text-align:right}
td:first-child,th:first-child{text-align:left}small{color:#777}</style>
<h1>PatternScout Truth Pass — v6 (engine_v6f)</h1>
<p>Config: <code>${JSON.stringify(config)}</code></p>
<p>Net PF includes per-asset spread+slippage+commission (truth/costs.json).
PF cells show <code>PF (trade count)</code>. Regime = D1 ADX+MA-slope of the prior day.</p>
<table><tr><th>Asset</th><th>Trades</th><th>Net PF</th><th>PF 95% CI</th><th>Gross PF</th>
<th>WR</th><th>MaxDD</th><th>Long</th><th>Short</th><th>Trend↑</th><th>Trend↓</th>
<th>Range</th><th>Unfilled</th><th>Ambig</th><th>MaxConc</th><th>Range</th></tr>
${rowsHtml}</table>`;
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
}

module.exports = { writeReport };
```

- [ ] **Step 6: Run the integration test**

```bash
cd v5/js && node --test truth/test/truth_integration.test.js
```
Expected: PASS (allow up to ~2 min). If `scanV6`'s signature or the signal object shape differs from the harness's assumptions (`sig.bar`, `sig.isLimit`, `sig.entry`, `sig.sl`, `sig.grade`, `sig.patterns`), fix the harness against `engine_v6f.js`/`backtest_real.js` — never the engine.

- [ ] **Step 7: Run the full test suite**

```bash
cd v5/js && node --test truth/test/
```
Expected: all tests pass.

- [ ] **Step 8: Commit**

```bash
git add v5/js/backtest_truth.js v5/js/truth/report.js v5/js/truth/test/truth_integration.test.js
git commit -m "feat(truth): honest v6 harness with report writer

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 9: Binance long-history fetcher

**Files:**
- Create: `v5/data_pipeline/fetch_long.py`

**Interfaces:**
- Produces: `data_long/{SYMBOL}_M5.csv` and `_H1.csv` (contract: `time,open,high,low,close,volume`, unix seconds) for BTCUSDT, ETHUSDT, SOLUSDT (from 2020), WIFUSDT, JUPUSDT (from listing, 2024). CLI: `python fetch_long.py [--symbols A,B] [--intervals 5m,1h] [--start YYYY-MM-DD]`.

- [ ] **Step 1: Write fetch_long.py**

`v5/data_pipeline/fetch_long.py`:

```python
#!/usr/bin/env python3
"""Full-history Binance klines -> data_long/. Keyless, paginated, resumable.
Never touches data/ (frozen Dec25-Mar26 window)."""
import argparse, csv, hashlib, json, os, sys, time as _t
import requests

BASE = "https://api.binance.com/api/v3/klines"
OUT = os.path.join(os.path.dirname(__file__), "data_long")
STARTS = {  # earliest fetch date per symbol (listing-aware)
    "BTCUSDT": "2020-01-01", "ETHUSDT": "2020-01-01", "SOLUSDT": "2020-08-11",
    "WIFUSDT": "2024-03-05", "JUPUSDT": "2024-01-31",
}
TF = {"5m": ("M5", 300), "1h": ("H1", 3600)}

def fetch(symbol, interval, start_ms):
    rows, cur = [], start_ms
    while True:
        r = requests.get(BASE, params={
            "symbol": symbol, "interval": interval,
            "startTime": cur, "limit": 1000}, timeout=30)
        r.raise_for_status()
        batch = r.json()
        if not batch:
            break
        for k in batch:
            rows.append((k[0] // 1000, k[1], k[2], k[3], k[4], k[5]))
        cur = batch[-1][0] + 1
        if len(batch) < 1000:
            break
        if len(rows) % 50000 < 1000:
            print(f"  {symbol} {interval}: {len(rows)} rows...", flush=True)
        _t.sleep(0.15)
    return rows

def write(symbol, tfname, rows):
    os.makedirs(OUT, exist_ok=True)
    fp = os.path.join(OUT, f"{symbol}_{tfname}.csv")
    with open(fp, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "open", "high", "low", "close", "volume"])
        w.writerows(rows)
    h = hashlib.sha256(open(fp, "rb").read()).hexdigest()
    meta = {"rows": len(rows), "first": rows[0][0], "last": rows[-1][0],
            "sha256": h, "source": "binance"}
    json.dump(meta, open(fp + ".meta.json", "w"), indent=1)
    print(f"{fp}: {len(rows)} rows {meta['first']}..{meta['last']}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default=",".join(STARTS))
    ap.add_argument("--intervals", default="5m,1h")
    ap.add_argument("--start", default=None, help="override start date")
    a = ap.parse_args()
    for sym in a.symbols.split(","):
        start = a.start or STARTS.get(sym)
        if not start:
            sys.exit(f"no start date known for {sym}; pass --start")
        start_ms = int(_t.mktime(_t.strptime(start, "%Y-%m-%d"))) * 1000
        for iv in a.intervals.split(","):
            tfname, _step = TF[iv]
            rows = fetch(sym, iv, start_ms)
            if rows:
                write(sym, tfname, rows)

if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Small verification run**

```bash
cd v5/data_pipeline && python fetch_long.py --symbols JUPUSDT --intervals 5m --start 2026-06-28
```
Expected: `data_long/JUPUSDT_M5.csv` with ~1,400+ rows, last timestamp within a day of now, `.meta.json` alongside. Inspect 3 rows manually — prices should look like JUP (order of magnitude $0.1–2).

- [ ] **Step 3: Full pull (background, ~30–60 min)**

```bash
cd v5/data_pipeline && python fetch_long.py 2>&1 | tee fetch_long.log
```
Run in background. Expected final state: 10 CSVs (5 symbols × M5/H1). SOLUSDT_M5 should exceed 550,000 rows (~6 years); WIF/JUP ~230,000+ (~2.3 years).

- [ ] **Step 4: Commit (script only — data_long/ is git-ignored)**

```bash
git add v5/data_pipeline/fetch_long.py
git commit -m "feat(data): Binance full-history fetcher for long backtests

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 10: Dukascopy fetcher (forex, metals, indices)

**Files:**
- Create: `tools/fetch/package.json`, `tools/fetch/fetch_dukascopy.mjs`
- Modify: `tools/fetch/package-lock.json` (generated; commit it)

**Interfaces:**
- Produces: `v5/data_pipeline/data_long/{GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100}_{M5,H1}.csv` (same contract), from 2022-01-01 (or earliest available) to now.

**Supply-chain (Global Constraints apply):** the ONLY new dependency. Install via `sfw`, exact-pinned, `--ignore-scripts`, lockfile committed.

- [ ] **Step 1: Create the package and install (sfw-wrapped)**

```bash
cd tools/fetch
printf '{"name":"fetch-tools","private":true,"type":"module"}\n' > package.json
sfw npm view dukascopy-node version        # note the current version, e.g. X.Y.Z
sfw npm install --save-dev --save-exact --ignore-scripts dukascopy-node
git status --short                          # expect package.json, package-lock.json
```
If `sfw` reports a threat or errors: STOP, report to the user, do not proceed with bare npm.

- [ ] **Step 2: Verify the API shape**

Read `tools/fetch/node_modules/dukascopy-node/README.md` (or its `dist/` typings). Confirm: named export `getHistoricalRates`, config `{instrument, dates:{from,to}, timeframe, format, volumes}`, `format:'array'` returns `[[ms,o,h,l,c,vol],...]`, timeframe values `'m5'`/`'h1'`. Adjust Step 3's code if the real API differs (it changes between majors).

- [ ] **Step 3: Write fetch_dukascopy.mjs**

`tools/fetch/fetch_dukascopy.mjs`:

```js
#!/usr/bin/env node
// Dukascopy historical data -> ../../v5/data_pipeline/data_long/
// Free, keyless. Fetches month-by-month with retries; writes project CSVs.
// Usage: node fetch_dukascopy.mjs [--from 2022-01-01] [--only GBPJPY,SPX500] [--tf m5,h1]
import { getHistoricalRates } from 'dukascopy-node';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', '..', 'v5', 'data_pipeline', 'data_long');
const INSTRUMENTS = {
  gbpjpy: 'GBPJPY', usdjpy: 'USDJPY', eurusd: 'EURUSD', gbpusd: 'GBPUSD',
  xauusd: 'XAUUSD', xagusd: 'XAGUSD',
  usa500idxusd: 'SPX500', usatechidxusd: 'NAS100',
};
const TFNAME = { m5: 'M5', h1: 'H1' };

const arg = (n, d) => {
  const hit = process.argv.find(a => a.startsWith(`--${n}`));
  if (!hit) return d;
  const [, v] = hit.split(/[= ]/);
  return v ?? process.argv[process.argv.indexOf(hit) + 1] ?? d;
};
const FROM = new Date(arg('from', '2022-01-01'));
const ONLY = arg('only', null);
const TFS = arg('tf', 'm5,h1').split(',');

function* months(from, to) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (d < to) {
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    yield [new Date(d), next > to ? to : next];
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
}

async function fetchOne(instrument, tf) {
  const rows = [];
  const now = new Date();
  for (const [a, b] of months(FROM, now)) {
    let got = null;
    for (let attempt = 1; attempt <= 3 && !got; attempt++) {
      try {
        got = await getHistoricalRates({
          instrument, dates: { from: a, to: b },
          timeframe: tf, format: 'array', volumes: true,
        });
      } catch (e) {
        console.error(`  ${instrument} ${tf} ${a.toISOString().slice(0, 7)} attempt ${attempt}: ${e.message}`);
        await new Promise(r => setTimeout(r, 2000 * attempt));
      }
    }
    for (const r of got ?? []) {
      // r = [ms, open, high, low, close, volume]
      if (r && Number.isFinite(r[1])) rows.push([Math.floor(r[0] / 1000), r[1], r[2], r[3], r[4], r[5] ?? 0]);
    }
  }
  return rows;
}

fs.mkdirSync(OUT, { recursive: true });
for (const [instrument, name] of Object.entries(INSTRUMENTS)) {
  if (ONLY && !ONLY.split(',').includes(name)) continue;
  for (const tf of TFS) {
    const rows = await fetchOne(instrument, tf);
    if (!rows.length) { console.error(`${name} ${tf}: EMPTY — check instrument availability`); continue; }
    const fp = path.join(OUT, `${name}_${TFNAME[tf]}.csv`);
    const body = 'time,open,high,low,close,volume\n' + rows.map(r => r.join(',')).join('\n') + '\n';
    fs.writeFileSync(fp, body);
    const meta = {
      rows: rows.length, first: rows[0][0], last: rows[rows.length - 1][0],
      sha256: crypto.createHash('sha256').update(body).digest('hex'), source: 'dukascopy',
    };
    fs.writeFileSync(fp + '.meta.json', JSON.stringify(meta, null, 1));
    console.log(`${name} ${tf}: ${rows.length} rows`);
  }
}
```

- [ ] **Step 4: Small verification run**

```bash
cd tools/fetch && node fetch_dukascopy.mjs --from 2026-06-01 --only GBPJPY --tf m5
```
Expected: `GBPJPY_M5.csv` written with several thousand rows for June 2026, GBPJPY prices in a plausible band (150–250), weekends absent. Delete the file afterwards so the full run regenerates it cleanly.

- [ ] **Step 5: Full pull (background; hours, Dukascopy is slow)**

```bash
cd tools/fetch && node fetch_dukascopy.mjs --from 2022-01-01 2>&1 | tee fetch_dukascopy.log
```
Run in background. Expected: 16 CSVs. If SPX500/NAS100 come back empty from 2022, retry those two with `--from 2023-01-01` (index CFD history depth varies) and note the actual coverage in the verdict doc.

- [ ] **Step 6: Commit (scripts + lockfile only)**

```bash
git add tools/fetch/package.json tools/fetch/package-lock.json tools/fetch/fetch_dukascopy.mjs
git commit -m "feat(data): Dukascopy fetcher for forex/metals/indices (sfw-installed, pinned)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 11: Data integrity census + regime build

**Files:**
- Create: `v5/data_pipeline/check_data.py`

**Interfaces:**
- Produces: per-CSV `.meta.json` enriched with `{rows, first, last, sha256, gaps_intraday, gaps_weekend, ohlc_violations, zero_volume_pct}`; console table; exit code 1 on hard violations (non-monotonic time, OHLC inconsistency). Also runs `build_regimes.js` (Task 6) over `data_long/`.

- [ ] **Step 1: Write check_data.py**

`v5/data_pipeline/check_data.py`:

```python
#!/usr/bin/env python3
"""Integrity census for data_long/ CSVs. Hard-fails on structural breakage;
reports (but tolerates) gaps, since sessions/holidays legitimately gap."""
import csv, glob, hashlib, json, os, sys
from datetime import datetime, timezone

STEP = {"M5": 300, "H1": 3600}

def census(fp):
    tf = os.path.basename(fp).rsplit("_", 1)[1].split(".")[0]
    step = STEP.get(tf)
    rows = 0
    prev = None
    gaps_intra = gaps_wk = viol = zerovol = 0
    first = last = None
    with open(fp) as f:
        for r in csv.DictReader(f):
            t = int(float(r["time"]))
            o, h, l, c = (float(r[k]) for k in ("open", "high", "low", "close"))
            v = float(r.get("volume") or 0)
            if h < max(o, c) - 1e-9 or l > min(o, c) + 1e-9:
                viol += 1
            if v == 0:
                zerovol += 1
            if prev is not None:
                if t <= prev:
                    return None, f"non-monotonic time at row {rows}"
                d = t - prev
                if step and d > step:
                    dow = datetime.fromtimestamp(prev, tz=timezone.utc).weekday()
                    if dow >= 4 and d <= 3 * 86400:  # Fri/Sat/Sun bridge
                        gaps_wk += 1
                    else:
                        gaps_intra += 1
            first = first if first is not None else t
            last = t
            prev = t
            rows += 1
    meta = {
        "rows": rows, "first": first, "last": last,
        "sha256": hashlib.sha256(open(fp, "rb").read()).hexdigest(),
        "gaps_intraday": gaps_intra, "gaps_weekend": gaps_wk,
        "ohlc_violations": viol,
        "zero_volume_pct": round(100 * zerovol / rows, 2) if rows else 0,
    }
    return meta, None

def main():
    root = os.path.join(os.path.dirname(__file__), "data_long")
    bad = False
    for fp in sorted(glob.glob(os.path.join(root, "*.csv"))):
        meta, err = census(fp)
        name = os.path.basename(fp)
        if err:
            print(f"{name}: FAIL {err}")
            bad = True
            continue
        if meta["ohlc_violations"] > 0:
            print(f"{name}: FAIL {meta['ohlc_violations']} OHLC violations")
            bad = True
        json.dump(meta, open(fp + ".meta.json", "w"), indent=1)
        span_days = (meta["last"] - meta["first"]) / 86400
        print(f"{name}: {meta['rows']} rows, {span_days:.0f} days, "
              f"gaps intra/wk {meta['gaps_intraday']}/{meta['gaps_weekend']}, "
              f"zero-vol {meta['zero_volume_pct']}%")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Run the census (after Tasks 9 & 10 pulls complete)**

```bash
cd v5/data_pipeline && python check_data.py
```
Expected: exit 0; every CSV listed; crypto zero-vol ≈ 0%; forex zero-vol may be high (Dukascopy tick volume can be sparse — note the number, the v6 volume gate is crypto-only anyway). Investigate any file with > a handful of intraday gaps before trusting results from it.

- [ ] **Step 3: Build regimes for the long dataset**

```bash
cd v5/js && node truth/build_regimes.js --datadir=../data_pipeline/data_long --out=../data_pipeline/data_long/regimes
```
Expected: one distribution line per asset; SOLUSDT (2020→2026) must show all three regimes — that's the whole point of the long sample.

- [ ] **Step 4: Commit**

```bash
git add v5/data_pipeline/check_data.py
git commit -m "feat(data): integrity census for long-history dataset

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 12: Truth runs + verdict document

**Files:**
- Create: `docs/superpowers/phase0-verdict.md`, `docs/superpowers/phase0-results.json` (copy of long-run summary)

**Interfaces:**
- Consumes: everything above.
- Produces: the Phase 0 deliverable — the honest answer, written down, with provenance.

- [ ] **Step 1: Frozen-window regression run (growing window, mirrors legacy cadence)**

```bash
cd v5/js && node backtest_truth.js --datadir=../data_pipeline/data \
  --out=truth_report/frozen --window=0 \
  --regimedir=../data_pipeline/data_long/regimes_frozen
```
Expected: ~13 asset lines. Runtime minutes (small window). Compare per-asset trade counts and PF against legacy `real_results_cache.json` v6 numbers — trade counts should be similar-or-lower (unfilled limits removed), net PF should be **lower** than legacy PF (costs + honest fills). Record the deltas.

- [ ] **Step 2: Long-history run (sliding window for tractability)**

```bash
cd v5/js && node backtest_truth.js --datadir=../data_pipeline/data_long \
  --out=truth_report/long --window=5000 \
  --regimedir=../data_pipeline/data_long/regimes
```
Runtime expectation: minutes per crypto asset (SOLUSDT ~620k bars is the worst); if an asset exceeds ~30 min, abort and profile before rerunning (the h1 memo in engine_v6f and the 5000-bar window cap are the two intended safeguards). Sanity-check one asset with `--window=8000` — headline PF should barely move (EMA warmup is far shorter than either cap); if it moves materially, investigate window sensitivity before trusting results.

- [ ] **Step 3: Copy the summary into docs**

```bash
cp v5/js/truth_report/long/summary.json docs/superpowers/phase0-results.json
```

- [ ] **Step 4: Write the verdict**

`docs/superpowers/phase0-verdict.md` — fill every bracketed field from the two runs:

```markdown
# Phase 0 Verdict — v6 truth pass (2026-07-__)

## Headline
[2–4 sentences: does v6 retain net-of-cost edge anywhere? Which assets/
directions/regimes? Is the CLAUDE.md demo plan (GBPJPY+XAUUSD prop,
JUPUSDT crypto) supported or refuted?]

## Frozen-window regression (Dec 2025 – Mar 2026)
| Asset | Legacy PF | Truth net PF | Truth gross PF | Trades legacy→truth | Unfilled | Verdict |
[one row per asset. Attribute the gap: gross-vs-net isolates costs;
legacy-vs-gross isolates fills/exit-model/lookahead fixes.]

## Long history (per asset)
| Asset | Window | Trades | Net PF | 95% CI | Long PF (n) | Short PF (n) | Trend↑ | Trend↓ | Range | MaxDD |
[from truth_report/long/summary.json]

## Findings
- [XAUUSD long-only? GBPJPY both directions? ES/SPX500 short capture?]
- [Regime dependence: does the edge exist only in trends?]
- [Controls: EURUSD/GBPUSD still sub-1.0? If not, question the harness.]
- [Fill reality: unfilled-rate per asset; how much edge came from fantasy fills?]
- [Ambiguity rate and max concurrency — do overlapping trades break the 1%-risk DD model?]

## Data provenance
[per-asset: source, rows, date span, sha256 — from .meta.json files]

## Consequences for Phase 1
- [which assets/directions/regimes S1 should target]
- [cost sensitivities to encode in config]
- [any v6 behavior worth changing in S1 beyond the already-planned gate rebuild]
```

- [ ] **Step 5: Commit and update task tracking**

```bash
git add docs/superpowers/phase0-verdict.md docs/superpowers/phase0-results.json
git commit -m "docs: Phase 0 truth-pass verdict

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

Present the verdict to the user before starting the Phase 1 plan — Phase 1's asset/direction/regime targets come from this document.

---

## Self-Review Notes (completed at plan-writing time)

- **Spec coverage:** §5.1 data (Tasks 9–11; frozen-backup replaced by never-write + git history, noted in File Structure), §5.2 patches 1–6 (Tasks 1–8: costs=T1, fills=T2, PropTP=T3, lookahead=T7, weekend=T5, metrics/long-short=T4), §5.3 deliverable (Task 12). Regime tagging (§5.1) = Task 6.
- **Known unknowns made explicit:** exact `getHTFBias`/`scanV6` signatures (T7/T8 read-first steps), dukascopy-node API shape (T10 Step 2), legacy loop details (T8 Step 1). Each has a verification step before dependent code is finalized.
- **Type consistency:** trade record `{dir, netR, exitTime, outcome, regime}` produced in T8 matches metrics2 (T4) consumption; `resolveEntryFill` return consumed in T8 matches T2; `simulateExits` return consumed in T8 matches T3; regime CSV format written by T6 CLI matches `loadRegimeCSV`.
- **Performance:** O(n²) legacy windowing bounded via `--window` cap + engine_v6f hourly bias memo; long-run guardrails in T12 Step 2.

## Execution

Two options:
1. **Subagent-Driven (recommended):** fresh subagent per task, review between tasks (superpowers:subagent-driven-development).
2. **Inline:** execute in-session with checkpoints (superpowers:executing-plans).
