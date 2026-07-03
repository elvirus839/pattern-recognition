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
