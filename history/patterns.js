/**
 * PatternScout — Pattern Recognition Engine
 * Candlestick + Chart patterns with confidence scoring
 */

const PatternEngine = (() => {

  // ─── Helpers ────────────────────────────────────────────────────────────────

  const body      = c => Math.abs(c.close - c.open);
  const upperWick = c => c.high - Math.max(c.open, c.close);
  const lowerWick = c => Math.min(c.open, c.close) - c.low;
  const range     = c => c.high - c.low;
  const isBull    = c => c.close > c.open;
  const isBear    = c => c.close < c.open;
  const midpoint  = c => (c.open + c.close) / 2;
  const avg       = arr => arr.reduce((a, b) => a + b, 0) / arr.length;

  function percentile(arr, p) {
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.floor((p / 100) * sorted.length);
    return sorted[Math.min(idx, sorted.length - 1)];
  }

  // Normalised body size relative to recent volatility
  function relBody(c, ctx) {
    const avgRange = avg(ctx.map(range));
    return avgRange === 0 ? 0 : body(c) / avgRange;
  }

  // ─── Single-Candle Patterns ──────────────────────────────────────────────

  function detectDoji(c, ctx) {
    const rb = relBody(c, ctx);
    const r  = range(c);
    if (r === 0) return null;
    if (rb < 0.08) {
      const lw = lowerWick(c) / r;
      const uw = upperWick(c) / r;
      let type = 'Doji';
      if (lw > 0.4 && uw < 0.1)  type = 'Dragonfly Doji';
      if (uw > 0.4 && lw < 0.1)  type = 'Gravestone Doji';
      if (lw > 0.35 && uw > 0.35) type = 'Long-Legged Doji';
      const conf = Math.round(80 + (0.08 - rb) * 100);
      return { name: type, type: 'neutral', candles: 1, confidence: Math.min(conf, 98), desc: 'Indecision — bulls and bears in equilibrium.' };
    }
    return null;
  }

  function detectHammer(c, ctx) {
    const r  = range(c);
    if (r === 0) return null;
    const lw = lowerWick(c) / r;
    const uw = upperWick(c) / r;
    const rb = relBody(c, ctx);
    if (lw > 0.55 && uw < 0.1 && rb > 0.05) {
      const isBullish = isBull(c);
      return {
        name: isBullish ? 'Hammer' : 'Hanging Man',
        type: isBullish ? 'bullish' : 'bearish',
        candles: 1,
        confidence: Math.round(72 + lw * 18),
        desc: isBullish
          ? 'Strong rejection of lows. Buyers stepped in aggressively.'
          : 'After uptrend — potential reversal. Watch for confirmation.'
      };
    }
    return null;
  }

  function detectShootingStar(c, ctx) {
    const r  = range(c);
    if (r === 0) return null;
    const uw = upperWick(c) / r;
    const lw = lowerWick(c) / r;
    const rb = relBody(c, ctx);
    if (uw > 0.55 && lw < 0.1 && rb > 0.05) {
      const isBullish = isBull(c);
      return {
        name: isBullish ? 'Inverted Hammer' : 'Shooting Star',
        type: isBullish ? 'bullish' : 'bearish',
        candles: 1,
        confidence: Math.round(68 + uw * 20),
        desc: isBullish
          ? 'Buyers attempting reversal from bottom. Needs confirmation.'
          : 'Strong rejection of highs. Sellers overpowered buyers.'
      };
    }
    return null;
  }

  function detectMarubozu(c, ctx) {
    const r  = range(c);
    if (r === 0) return null;
    const lw = lowerWick(c) / r;
    const uw = upperWick(c) / r;
    if (lw < 0.02 && uw < 0.02) {
      return {
        name: isBull(c) ? 'Bullish Marubozu' : 'Bearish Marubozu',
        type: isBull(c) ? 'bullish' : 'bearish',
        candles: 1,
        confidence: 91,
        desc: 'Full-body candle with no wicks. Dominant one-sided momentum.'
      };
    }
    return null;
  }

  function detectSpinningTop(c, ctx) {
    const r  = range(c);
    if (r === 0) return null;
    const rb = relBody(c, ctx);
    const lw = lowerWick(c) / r;
    const uw = upperWick(c) / r;
    if (rb > 0.1 && rb < 0.3 && lw > 0.2 && uw > 0.2) {
      return { name: 'Spinning Top', type: 'neutral', candles: 1, confidence: 65, desc: 'Indecision with balanced wicks. Momentum weakening.' };
    }
    return null;
  }

  // ─── Two-Candle Patterns ──────────────────────────────────────────────────

  function detectEngulfing(prev, curr, ctx) {
    const prevB = body(prev), currB = body(curr);
    if (prevB === 0) return null;
    const engulfs = currB > prevB * 1.1 &&
                    Math.min(curr.open, curr.close) <= Math.min(prev.open, prev.close) &&
                    Math.max(curr.open, curr.close) >= Math.max(prev.open, prev.close);
    if (!engulfs) return null;
    const bull = isBear(prev) && isBull(curr);
    const bear = isBull(prev) && isBear(curr);
    if (!bull && !bear) return null;
    const ratio = Math.min(currB / prevB, 3);
    return {
      name: bull ? 'Bullish Engulfing' : 'Bearish Engulfing',
      type: bull ? 'bullish' : 'bearish',
      candles: 2,
      confidence: Math.round(70 + ratio * 8),
      desc: bull
        ? 'Current candle fully engulfs prior bearish candle. Strong reversal signal.'
        : 'Current candle fully engulfs prior bullish candle. Distribution likely.'
    };
  }

  function detectHarami(prev, curr, ctx) {
    const prevB = body(prev), currB = body(curr);
    if (prevB === 0) return null;
    const inside = currB < prevB * 0.5 &&
                   Math.min(curr.open, curr.close) > Math.min(prev.open, prev.close) &&
                   Math.max(curr.open, curr.close) < Math.max(prev.open, prev.close);
    if (!inside) return null;
    const bull = isBear(prev) && isBull(curr);
    const bear = isBull(prev) && isBear(curr);
    if (!bull && !bear) return null;
    return {
      name: bull ? 'Bullish Harami' : 'Bearish Harami',
      type: bull ? 'bullish' : 'bearish',
      candles: 2,
      confidence: 67,
      desc: 'Small candle contained within prior candle. Momentum pause or reversal.'
    };
  }

  function detectPiercingDarkCloud(prev, curr) {
    const piercing = isBear(prev) && isBull(curr) &&
                     curr.open < prev.low &&
                     curr.close > midpoint(prev) &&
                     curr.close < prev.open;
    const darkCloud = isBull(prev) && isBear(curr) &&
                      curr.open > prev.high &&
                      curr.close < midpoint(prev) &&
                      curr.close > prev.open;
    if (piercing) return { name: 'Piercing Line', type: 'bullish', candles: 2, confidence: 74, desc: 'Opens below prior low, closes above midpoint. Buyers absorbing selling pressure.' };
    if (darkCloud) return { name: 'Dark Cloud Cover', type: 'bearish', candles: 2, confidence: 74, desc: 'Opens above prior high, closes below midpoint. Sellers taking control.' };
    return null;
  }

  function detectTweezer(prev, curr) {
    const topTol = (prev.high * 0.002);
    const botTol = (prev.low  * 0.002);
    if (Math.abs(prev.high - curr.high) <= topTol && isBull(prev) && isBear(curr)) {
      return { name: 'Tweezer Top', type: 'bearish', candles: 2, confidence: 70, desc: 'Equal highs after bullish candle. Strong resistance level.' };
    }
    if (Math.abs(prev.low - curr.low) <= botTol && isBear(prev) && isBull(curr)) {
      return { name: 'Tweezer Bottom', type: 'bullish', candles: 2, confidence: 70, desc: 'Equal lows after bearish candle. Strong support level.' };
    }
    return null;
  }

  // ─── Three-Candle Patterns ────────────────────────────────────────────────

  function detectMorningStar(a, b, c) {
    if (!isBear(a) || !isBull(c)) return null;
    const bBody = body(b);
    const aBody = body(a), cBody = body(c);
    if (bBody > aBody * 0.3) return null;
    if (b.high < Math.min(a.open, a.close) && c.close > midpoint(a)) {
      return { name: 'Morning Star', type: 'bullish', candles: 3, confidence: 83, desc: 'Three-candle bullish reversal. Gap down → indecision → strong recovery.' };
    }
    return null;
  }

  function detectEveningStar(a, b, c) {
    if (!isBull(a) || !isBear(c)) return null;
    const bBody = body(b);
    const aBody = body(a);
    if (bBody > aBody * 0.3) return null;
    if (b.low > Math.max(a.open, a.close) && c.close < midpoint(a)) {
      return { name: 'Evening Star', type: 'bearish', candles: 3, confidence: 83, desc: 'Three-candle bearish reversal. Gap up → indecision → sharp decline.' };
    }
    return null;
  }

  function detectThreeSoldiers(a, b, c) {
    if (isBull(a) && isBull(b) && isBull(c) &&
        b.open > a.open && b.close > a.close &&
        c.open > b.open && c.close > b.close &&
        lowerWick(a) / range(a) < 0.25 &&
        lowerWick(b) / range(b) < 0.25 &&
        lowerWick(c) / range(c) < 0.25) {
      return { name: 'Three White Soldiers', type: 'bullish', candles: 3, confidence: 87, desc: 'Three consecutive bullish candles. Sustained buying pressure over multiple sessions.' };
    }
    if (isBear(a) && isBear(b) && isBear(c) &&
        b.open < a.open && b.close < a.close &&
        c.open < b.open && c.close < b.close &&
        upperWick(a) / range(a) < 0.25 &&
        upperWick(b) / range(b) < 0.25 &&
        upperWick(c) / range(c) < 0.25) {
      return { name: 'Three Black Crows', type: 'bearish', candles: 3, confidence: 87, desc: 'Three consecutive bearish candles. Sustained selling pressure, avoid longs.' };
    }
    return null;
  }

  function detectInsideBar(a, b) {
    if (b.high < a.high && b.low > a.low) {
      return { name: 'Inside Bar', type: 'neutral', candles: 2, confidence: 62, desc: 'Full price range contained within prior bar. Compression — breakout pending.' };
    }
    return null;
  }

  // ─── Chart Patterns (multi-candle) ───────────────────────────────────────

  function detectDoubleTopBottom(candles) {
    const results = [];
    const n = candles.length;
    if (n < 10) return results;

    const highs = candles.map(c => c.high);
    const lows  = candles.map(c => c.low);

    // Find two local maxima (Double Top)
    const localMaxima = [];
    for (let i = 2; i < n - 2; i++) {
      if (highs[i] > highs[i-1] && highs[i] > highs[i-2] &&
          highs[i] > highs[i+1] && highs[i] > highs[i+2]) {
        localMaxima.push({ idx: i, val: highs[i] });
      }
    }
    for (let i = 0; i < localMaxima.length - 1; i++) {
      for (let j = i + 1; j < localMaxima.length; j++) {
        const m1 = localMaxima[i], m2 = localMaxima[j];
        if (Math.abs(m2.idx - m1.idx) < 4) continue;
        const diff = Math.abs(m1.val - m2.val) / m1.val;
        if (diff < 0.03) {
          const conf = Math.round(75 + (1 - diff / 0.03) * 15);
          results.push({ name: 'Double Top', type: 'bearish', candles: m2.idx - m1.idx, confidence: conf, idx: m2.idx, desc: 'Two equal highs with valley between. Classic reversal — neckline break triggers short.' });
        }
      }
    }

    // Find two local minima (Double Bottom)
    const localMinima = [];
    for (let i = 2; i < n - 2; i++) {
      if (lows[i] < lows[i-1] && lows[i] < lows[i-2] &&
          lows[i] < lows[i+1] && lows[i] < lows[i+2]) {
        localMinima.push({ idx: i, val: lows[i] });
      }
    }
    for (let i = 0; i < localMinima.length - 1; i++) {
      for (let j = i + 1; j < localMinima.length; j++) {
        const m1 = localMinima[i], m2 = localMinima[j];
        if (Math.abs(m2.idx - m1.idx) < 4) continue;
        const diff = Math.abs(m1.val - m2.val) / m1.val;
        if (diff < 0.03) {
          const conf = Math.round(75 + (1 - diff / 0.03) * 15);
          results.push({ name: 'Double Bottom', type: 'bullish', candles: m2.idx - m1.idx, confidence: conf, idx: m2.idx, desc: 'Two equal lows with peak between. Bullish reversal — entry on neckline breakout.' });
        }
      }
    }

    return results;
  }

  function detectHeadAndShoulders(candles) {
    const results = [];
    const n = candles.length;
    if (n < 12) return results;
    const highs = candles.map(c => c.high);
    const lows  = candles.map(c => c.low);

    // Search for three-peak structure
    const peaks = [];
    for (let i = 2; i < n - 2; i++) {
      if (highs[i] > highs[i-1] && highs[i] > highs[i-2] &&
          highs[i] > highs[i+1] && highs[i] > highs[i+2]) {
        peaks.push({ idx: i, val: highs[i] });
      }
    }
    for (let i = 0; i < peaks.length - 2; i++) {
      const [ls, head, rs] = [peaks[i], peaks[i+1], peaks[i+2]];
      if (head.idx - ls.idx < 3 || rs.idx - head.idx < 3) continue;
      const shoulderSim = Math.abs(ls.val - rs.val) / head.val;
      const headHigher  = head.val > ls.val * 1.01 && head.val > rs.val * 1.01;
      if (headHigher && shoulderSim < 0.05) {
        results.push({ name: 'Head & Shoulders', type: 'bearish', candles: rs.idx - ls.idx, confidence: Math.round(80 + (1 - shoulderSim / 0.05) * 10), idx: rs.idx, desc: 'Classic topping pattern. Neckline break = high-probability short entry.' });
      }
    }

    // Inverse
    const troughs = [];
    for (let i = 2; i < n - 2; i++) {
      if (lows[i] < lows[i-1] && lows[i] < lows[i-2] &&
          lows[i] < lows[i+1] && lows[i] < lows[i+2]) {
        troughs.push({ idx: i, val: lows[i] });
      }
    }
    for (let i = 0; i < troughs.length - 2; i++) {
      const [ls, head, rs] = [troughs[i], troughs[i+1], troughs[i+2]];
      if (head.idx - ls.idx < 3 || rs.idx - head.idx < 3) continue;
      const shoulderSim = Math.abs(ls.val - rs.val) / Math.abs(head.val);
      const headLower   = head.val < ls.val * 0.99 && head.val < rs.val * 0.99;
      if (headLower && shoulderSim < 0.05) {
        results.push({ name: 'Inv. Head & Shoulders', type: 'bullish', candles: rs.idx - ls.idx, confidence: Math.round(80 + (1 - shoulderSim / 0.05) * 10), idx: rs.idx, desc: 'Classic bottoming pattern. Neckline breakout = strong long entry signal.' });
      }
    }
    return results;
  }

  function detectTriangle(candles) {
    const results = [];
    const n = candles.length;
    if (n < 8) return results;

    const highs = candles.map(c => c.high);
    const lows  = candles.map(c => c.low);

    // Slope of highs (linear regression)
    function slope(arr) {
      const nx = arr.length;
      const sumX = (nx * (nx - 1)) / 2;
      const sumY = arr.reduce((a, b) => a + b, 0);
      const sumXY = arr.reduce((s, v, i) => s + i * v, 0);
      const sumX2 = arr.reduce((s, _, i) => s + i * i, 0);
      return (nx * sumXY - sumX * sumY) / (nx * sumX2 - sumX * sumX);
    }

    const hSlope = slope(highs);
    const lSlope = slope(lows);
    const avgPrice = avg(candles.map(c => c.close));

    const hSlopeNorm = hSlope / avgPrice * 100;
    const lSlopeNorm = lSlope / avgPrice * 100;

    if (Math.abs(hSlopeNorm) < 0.05 && lSlope > 0) {
      results.push({ name: 'Ascending Triangle', type: 'bullish', candles: n, confidence: 76, desc: 'Flat resistance + rising support. Bullish bias — breakout above resistance expected.' });
    } else if (Math.abs(lSlopeNorm) < 0.05 && hSlope < 0) {
      results.push({ name: 'Descending Triangle', type: 'bearish', candles: n, confidence: 76, desc: 'Falling resistance + flat support. Bearish bias — breakdown below support expected.' });
    } else if (hSlope < -0.01 && lSlope > 0.01) {
      results.push({ name: 'Symmetrical Triangle', type: 'neutral', candles: n, confidence: 70, desc: 'Converging trendlines. Compression — direction undetermined, watch for breakout.' });
    }

    return results;
  }

  function detectFlagPennant(candles) {
    const n = candles.length;
    if (n < 8) return null;

    const poleEnd  = Math.floor(n * 0.35);
    const poleCandles = candles.slice(0, poleEnd);
    const bodyCandles = candles.slice(poleEnd);

    const poleMove = (poleCandles[poleEnd-1].close - poleCandles[0].open) / poleCandles[0].open;
    const bodyRange = Math.max(...bodyCandles.map(c => c.high)) - Math.min(...bodyCandles.map(c => c.low));
    const poleRange = Math.max(...poleCandles.map(c => c.high)) - Math.min(...poleCandles.map(c => c.low));

    if (Math.abs(poleMove) < 0.02) return null;
    if (bodyRange > poleRange * 0.5) return null;

    const bull = poleMove > 0;
    const tight = bodyRange < poleRange * 0.25;

    return {
      name: tight ? (bull ? 'Bull Pennant' : 'Bear Pennant') : (bull ? 'Bull Flag' : 'Bear Flag'),
      type: bull ? 'bullish' : 'bearish',
      candles: n,
      confidence: tight ? 79 : 74,
      desc: bull
        ? 'Strong pole followed by tight consolidation. Continuation signal — breakout likely.'
        : 'Downward pole followed by consolidation. Bearish continuation — short on breakdown.'
    };
  }

  // ─── Main Scan Function ───────────────────────────────────────────────────

  function scan(candles) {
    if (!candles || candles.length === 0) return [];
    const results = [];
    const n = candles.length;
    const ctx = candles.slice(Math.max(0, n - 20)); // recent context for body sizing

    // Single-candle on last 3 bars
    for (let i = Math.max(0, n - 3); i < n; i++) {
      const c = candles[i];
      const local = candles.slice(Math.max(0, i - 20), i + 1);
      const checks = [detectDoji, detectHammer, detectShootingStar, detectMarubozu, detectSpinningTop];
      for (const fn of checks) {
        const r = fn(c, local);
        if (r) { results.push({ ...r, barIndex: i }); break; }
      }
    }

    // Two-candle patterns on recent bars
    for (let i = Math.max(1, n - 4); i < n; i++) {
      const [prev, curr] = [candles[i-1], candles[i]];
      const fns = [detectEngulfing, detectHarami, detectPiercingDarkCloud, detectTweezer, detectInsideBar];
      for (const fn of fns) {
        const r = fn(prev, curr);
        if (r) { results.push({ ...r, barIndex: i }); break; }
      }
    }

    // Three-candle patterns
    if (n >= 3) {
      for (let i = Math.max(2, n - 5); i < n; i++) {
        const [a, b, c] = [candles[i-2], candles[i-1], candles[i]];
        const r = detectMorningStar(a, b, c) || detectEveningStar(a, b, c) || detectThreeSoldiers(a, b, c);
        if (r) results.push({ ...r, barIndex: i });
      }
    }

    // Chart patterns over full dataset
    const chartPatterns = [
      ...detectDoubleTopBottom(candles),
      ...detectHeadAndShoulders(candles),
      ...detectTriangle(candles),
    ];
    for (const p of chartPatterns) results.push({ ...p, barIndex: n - 1 });

    // Flag/Pennant on last 15-25 bars
    if (n >= 10) {
      const window = candles.slice(Math.max(0, n - 20));
      const fp = detectFlagPennant(window);
      if (fp) results.push({ ...fp, barIndex: n - 1 });
    }

    // Deduplicate by name, keep highest confidence
    const seen = {};
    for (const r of results) {
      if (!seen[r.name] || seen[r.name].confidence < r.confidence) seen[r.name] = r;
    }

    return Object.values(seen).sort((a, b) => b.confidence - a.confidence);
  }

  // ─── Validation ─────────────────────────────────────────────────────────

  function validate(candles) {
    const errors = [];
    if (!Array.isArray(candles)) return ['Input must be an array of candles'];
    candles.forEach((c, i) => {
      if (c.high < c.low) errors.push(`Bar ${i}: high < low`);
      if (c.high < Math.max(c.open, c.close)) errors.push(`Bar ${i}: high < max(open,close)`);
      if (c.low  > Math.min(c.open, c.close)) errors.push(`Bar ${i}: low > min(open,close)`);
      if (c.volume !== undefined && c.volume < 0) errors.push(`Bar ${i}: negative volume`);
    });
    return errors;
  }

  // ─── Demo data ──────────────────────────────────────────────────────────

  function generateDemo(n = 50, seed = 42) {
    let price = 150;
    const candles = [];
    let rng = seed;
    const next = () => { rng = (rng * 1664525 + 1013904223) & 0xffffffff; return (rng >>> 0) / 0xffffffff; };

    for (let i = 0; i < n; i++) {
      const trend = Math.sin(i / 8) * 0.5;
      const move  = (next() - 0.48 + trend * 0.02) * price * 0.025;
      const open  = price;
      const close = price + move;
      const hi    = Math.max(open, close) + next() * price * 0.01;
      const lo    = Math.min(open, close) - next() * price * 0.01;
      const vol   = Math.round(500000 + next() * 1000000);
      candles.push({ open: +open.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), close: +close.toFixed(2), volume: vol });
      price = close;
    }
    return candles;
  }

  return { scan, validate, generateDemo };
})();

// Export for content.js
if (typeof window !== 'undefined') window.PatternEngine = PatternEngine;
