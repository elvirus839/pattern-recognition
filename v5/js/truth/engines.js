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
  // strategy:<name> added in Task 5
};

function getEngine(name) {
  if (name && name.startsWith('strategy:')) {
    throw new Error(`unknown engine ${name} (strategy adapters not wired until Task 5)`);
  }
  if (ENGINES[name]) return ENGINES[name];
  throw new Error(`unknown engine ${name}`);
}

module.exports = { getEngine, ENGINES };
