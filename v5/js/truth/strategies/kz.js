'use strict';
// Shared kill-zone gate for the wave-5 ICT primitives (liq_sweep, ob_retest,
// fvg_fill). Legacy sessions: London 07:00-10:00 UTC and NY 13:30-16:30 UTC.
// Boundaries per the pre-reg: 13:30 is the inclusive lower bound of the NY
// window; 16:30 is the exclusive upper bound. Bars carry .hour/.minute (UTC)
// - see truth/load.js's loadCSV/resampleBars, which stamp both on every bar.
function inKillZone(bar) {
  const h = bar.hour, m = bar.minute;
  return (h >= 7 && h < 10) ||
    (h === 13 && m >= 30) ||
    (h >= 14 && h < 16) ||
    (h === 16 && m < 30);
}
module.exports = { inKillZone };
