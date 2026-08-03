# PatternScout — Chrome Extension

Real-time candlestick and chart pattern recognition.  
Injects a floating panel into any browser tab — works on TradingView, Yahoo Finance, Finviz, or any page.

---

## Installation

1. Open Chrome and go to `chrome://extensions/`
2. Toggle **Developer mode** (top-right)
3. Click **Load unpacked**
4. Select this `pattern-scout-extension` folder

The PatternScout icon will appear in your toolbar.

---

## Usage

### Method A — Open from Toolbar
1. Navigate to any chart page (e.g. TradingView)
2. Click the **PatternScout** toolbar icon
3. Click **Open Panel on Tab**
4. A floating panel appears — drag it anywhere

### Method B — Quick Demo Scan
1. Click the toolbar icon
2. Click **Load Demo Scan** — this injects the panel AND runs a demo scan automatically

### Scanning Your Own Data
1. Copy OHLCV data from your platform (open, high, low, close per row)
2. Paste into the **Scan** tab text area
3. Click **Run Pattern Scan**
4. View results in the **Results** tab, chart in the **Chart** tab

### Data Format
One bar per line, comma-separated:
```
open,high,low,close[,volume]

Example:
150.00,152.40,149.20,151.80,850000
151.80,154.10,151.50,153.90
```

---

## Patterns Detected (20+)

### Bullish
- Hammer, Inverted Hammer
- Bullish Engulfing, Bullish Harami
- Morning Star, Three White Soldiers
- Piercing Line, Tweezer Bottom
- Double Bottom, Inv. Head & Shoulders
- Ascending Triangle, Bull Flag, Bull Pennant
- Bullish Marubozu, Dragonfly Doji

### Bearish
- Shooting Star, Hanging Man
- Bearish Engulfing, Bearish Harami
- Evening Star, Three Black Crows
- Dark Cloud Cover, Tweezer Top
- Double Top, Head & Shoulders
- Descending Triangle, Bear Flag, Bear Pennant
- Bearish Marubozu, Gravestone Doji

### Neutral / Continuation
- Doji, Long-Legged Doji
- Spinning Top, Inside Bar
- Symmetrical Triangle

---

## Validation

Data is validated before scanning:
- `high >= max(open, close)`
- `low <= min(open, close)`
- `high >= low`
- Volume ≥ 0 (if provided)

Errors are shown inline before the scan runs.

---

## Tech Stack

- Manifest V3 Chrome Extension
- Vanilla JS (no dependencies)
- JetBrains Mono + Syne fonts
- Canvas-based mini chart renderer
- Pure algorithmic pattern detection (no ML)

---

## Extending the Engine

Add your own pattern in `patterns.js`:

```js
function detectMyPattern(candle, context) {
  // Your logic here
  if (/* condition */) {
    return {
      name: 'My Pattern',
      type: 'bullish',   // 'bullish' | 'bearish' | 'neutral'
      candles: 1,
      confidence: 75,    // 0-100
      desc: 'Description of the pattern and trading implication.'
    };
  }
  return null;
}

// Then add it to the single-candle loop in scan():
const checks = [detectDoji, detectHammer, ..., detectMyPattern];
```

---

## Roadmap Ideas

- [ ] TradingView data scraper (auto-extract candles from DOM)
- [ ] Backtesting mode (pattern hit rate over historical data)
- [ ] Alert notifications when pattern appears
- [ ] Export detected patterns to CSV
- [ ] Support for CSV file upload
- [ ] ATR, RSI, MACD overlay indicators
