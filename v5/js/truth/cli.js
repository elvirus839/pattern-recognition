'use strict';
// Shared CLI flag parsing for the truth harness's two entry points
// (backtest_truth.js and truth/null_baseline.js). Extracted after a Critical
// bug (Task 5 follow-up): both files' file-local `arg()` helpers used
// `hit.split('=')[1]`, which truncates any flag VALUE containing its own
// '=' character - e.g. `--engine=strategy:ema_trend?stopatr=2&gate=trend`
// split on EVERY '=' yields `['--engine', 'strategy:ema_trend?stopatr', '2&gate', 'trend']`,
// so `[1]` silently gutted the value to `strategy:ema_trend?stopatr` (params
// and gate lost). `parseArg` instead locates only the FIRST '=' (the one
// separating `--name` from its value) and returns everything after it,
// so '=', '?', '&' inside the value round-trip intact.
function parseArg(argv, name, dflt) {
  const prefix = `--${name}=`;
  const hit = argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : dflt;
}

module.exports = { parseArg };
