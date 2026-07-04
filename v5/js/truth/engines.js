'use strict';
// Engine registry for the truth harness. Adapts each legacy engine's raw
// scan signature to a uniform shape:
//   getEngine(name) -> { createState(asset, meta), scan(state, w, meta, asset, h1w) -> sigs }
// Legacy engine files (engine_v4.js, engine_v5.js, engine_v9.js) are
// READ-ONLY; all adaptation happens here. Tracker construction
// (SwingTracker/ZoneTracker, no-arg constructors) and call signatures were
// verified against backtest_real.js:305-352 (runAsset): scanV4(w, assetType,
// minGrade); scanV5(w, assetType, minGrade, sw5, zo5); scanV6(w, assetType,
// minGrade, sw6, zo6, asset, h1); scanV9(w, assetType, minGrade, sw9, zo9,
// asset, h1) where sw9/zo9 are `new SwingTrackerV6()`/`new ZoneTrackerV6()`
// (line 313) — v9f below reuses v6f's (identical) tracker classes.

const { scanV4 } = require('../engine_v4.js');
const { scanV5, SwingTracker: SwV5, ZoneTracker: ZoV5 } = require('../engine_v5.js');
const v6f = require('../engine_v6f.js');
const { scanV9 } = require('../engine_v9f.js');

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
  // v9f: engine_v9 has no tracker classes of its own — backtest_real.js:311-313
  // constructs v9's trackers as `new SwingTrackerV6(); new ZoneTrackerV6();`
  // (identical class bodies confirmed present in both engine_v6.js and
  // engine_v6f.js), so v6f's trackers are the correct, verified mirror here.
  v9f: {
    createState: () => ({ sw: new v6f.SwingTracker(), zo: new v6f.ZoneTracker() }),
    scan: (st, w, meta, asset, h1w) => scanV9(w, meta.type, meta.minGrade, st.sw, st.zo, asset, h1w),
  },
};

// strategy:<name>?k=v&k=v — loads truth/strategies/<name>.js and adapts its
// `{create(params) -> {scan(w, meta, asset, ctx)}}` contract to the registry's
// uniform `{createState, scan(st, w, meta, asset, h1w, ctx)}` shape. `ctx` is
// the harness's extra trailing arg (Task 5); legacy adapters above ignore it,
// strategy adapters ignore `h1w` and forward `ctx` straight through.
// Per the registry contract, a fresh `createState()` call must produce fresh
// per-run state - `mod.create(params)` (which closes over strategy-internal
// state such as donchian's `lastDir`) is therefore called INSIDE
// `createState`, not once at engine-construction time, so two independent
// `createState()` calls on the same engine handle never share state.
const STRATEGY_NAME_RE = /^[a-z0-9_]+$/;

function parseStrategyParams(qs) {
  const params = {};
  if (!qs) return params;
  for (const pair of qs.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    // A bare key with no '=' (e.g. a truncated/typo'd flag value like
    // `?stopatr` instead of `?stopatr=2`) must NOT silently become `''`.
    // `Number('' ?? 2) === 0` (`''` isn't nullish), so a swallowed bare key
    // used to flow straight through to a strategy's numeric default-coalesce
    // as a silent 0 (e.g. stopatr=0 -> zero-width stops -> every trade
    // instantly stopped). Misconfiguration here must be loud, not silent.
    if (eq === -1) {
      throw new Error(`malformed strategy params: bare key "${pair}" has no value (expected "${pair}=<value>")`);
    }
    params[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return params;
}

function getStrategyEngine(name) {
  const rest = name.slice('strategy:'.length);
  const qIdx = rest.indexOf('?');
  const modName = qIdx === -1 ? rest : rest.slice(0, qIdx);
  const qs = qIdx === -1 ? '' : rest.slice(qIdx + 1);
  if (!STRATEGY_NAME_RE.test(modName)) {
    throw new Error(`invalid strategy module name ${modName}`);
  }
  let mod;
  try {
    mod = require(`./strategies/${modName}.js`);
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') throw new Error(`unknown engine ${name}`);
    throw e;
  }
  const params = parseStrategyParams(qs);
  return {
    createState: () => ({ inst: mod.create(params) }),
    scan: (st, w, meta, asset, h1w, ctx) => st.inst.scan(w, meta, asset, ctx),
  };
}

function getEngine(name) {
  if (name && name.startsWith('strategy:')) return getStrategyEngine(name);
  if (ENGINES[name]) return ENGINES[name];
  throw new Error(`unknown engine ${name}`);
}

// --bracket=1,1.5,2 parsing shared by backtest_truth.js (flag parsing) and
// truth/null_baseline.js (same CLI flag). Accepts either the raw CLI string
// ("1,1.5,2") or an already-split array (e.g. a caller-provided
// opts.bracket) - both are coerced element-wise through Number(). Exactly
// three finite numbers required; no silent fallback to a default on
// malformed input (a caller that wants the default simply omits the value).
function parseBracket(input) {
  if (input === 'trail') return 'trail';
  const parts = (Array.isArray(input) ? input : String(input).split(',')).map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) {
    throw new Error('invalid --bracket, expected three comma-separated numbers');
  }
  return parts;
}

module.exports = { getEngine, ENGINES, parseBracket };
