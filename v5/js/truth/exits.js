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
