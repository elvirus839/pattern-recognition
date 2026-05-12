# PatternScout v5 — Real Data Pipeline

## Quick start (3 steps)

### 1. Install dependencies
```bash
pip install yfinance requests pandas
```

### 2. Download historical data
```bash
python fetch_data.py
```

This fetches:
- **Crypto** (Binance, no auth): SOL, ETH, BTC, WIF, JUP — 90 days M5
- **Prop** (Yahoo Finance): XAUUSD, XAGUSD, ES/SPY, NQ/QQQ, EURUSD, GBPJPY, USDJPY, GBPUSD — 60 days M5 + 2yr D1

Output: `./data/*.csv`

### 3. Run the backtest
```bash
# From the js/ directory:
cd ../js
node backtest_real.js
```

Report: `PatternScout-RealData-Report.html`

## Options
```bash
node backtest_real.js --asset XAUUSD    # single asset only
node backtest_real.js                   # all available assets
```

## Adding your own data
Any CSV with these columns works:
```
time,open,high,low,close,volume
1672617600,2050.10,2052.40,2049.80,2051.60,45000
```
- `time`: Unix timestamp (seconds)
- File naming: `{ASSET}_M5.csv` (e.g. `XAUUSD_M5.csv`)
- Place in `./data/`
- Add the asset to `ASSET_META` in `backtest_real.js`

## Data sources used
| Asset | Source | API | Auth needed |
|---|---|---|---|
| Crypto | Binance | `api.binance.com/api/v3/klines` | None |
| Gold, Silver | Yahoo Finance | via yfinance | None |
| S&P 500, Nasdaq | Yahoo Finance (SPY, QQQ) | via yfinance | None |
| Forex | Yahoo Finance | via yfinance | None |

## v8 quality 1m data

### Fast path (no keys)
```bash
python fetch_data_v2.py
```
This uses Yahoo 1m chunk fallback where premium APIs are not configured.

### Better path for forex/metals (OANDA practice)
1. Create free OANDA practice account.
2. Generate API token.
3. Set env var in your terminal:
```powershell
$env:OANDA_TOKEN="your_token"
python fetch_data_v2.py
```

### Better path for indices (Polygon free)
1. Get free key at polygon.io.
2. Set env var in your terminal:
```powershell
$env:POLYGON_KEY="your_key"
python fetch_data_v2.py
```

Expected rough bar counts:
- Crypto (Binance 90d M1): ~129,600 bars per asset
- Forex/metals (Yahoo 60d chunked): ~20,000 to 30,000 bars
- Indices (Yahoo 60d chunked): ~20,000+ bars

Then run:
```bash
cd ../js
node backtest_real.js
```
Output report: `PatternScout-RealData-Report-v8.html`
