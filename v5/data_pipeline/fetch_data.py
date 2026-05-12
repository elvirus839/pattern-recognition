"""
PatternScout v5 — Real Market Data Fetcher
==========================================
Run this script ONCE on your own machine to download historical OHLCV data.
It writes CSV files that the backtest.js reads automatically.

Requirements:
    pip install yfinance requests pandas

Usage:
    python fetch_data.py

Output: ./data/*.csv  (one file per asset)

Sources:
    Crypto   → Binance public API  (no key needed)
    Prop     → Yahoo Finance via yfinance  (no key needed)

Data coverage:
    2 years of M5 data where available (Yahoo gives 60d M5, so we stack with 1d for longer context)
    For the backtest we use: 60 days M5 + 2 years D1 for HTF context
"""

import os, time, json, requests, sys
from datetime import datetime, timedelta, timezone
import pandas as pd

OUT_DIR = os.path.join(os.path.dirname(__file__), "data")
os.makedirs(OUT_DIR, exist_ok=True)
TWELVEDATA_KEY = os.environ.get("TWELVEDATA_KEY", "")
ALPACA_API_KEY = os.environ.get("ALPACA_API_KEY", "")
ALPACA_SECRET_KEY = os.environ.get("ALPACA_SECRET_KEY", "")

# ── Binance API (no auth, rate limit: 1200 req/min) ─────────────────────────
BINANCE_BASE = "https://api.binance.com"

def binance_klines(symbol, interval, start_ms, end_ms=None, limit=1000):
    """Fetch klines from Binance. Returns list of OHLCV dicts."""
    url = f"{BINANCE_BASE}/api/v3/klines"
    candles = []
    while True:
        params = {"symbol": symbol, "interval": interval,
                  "startTime": start_ms, "limit": limit}
        if end_ms:
            params["endTime"] = end_ms
        try:
            r = requests.get(url, params=params, timeout=15)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            print(f"  Binance error for {symbol}: {e}")
            break
        if not data:
            break
        for d in data:
            candles.append({
                "time":   d[0] // 1000,   # Unix seconds
                "open":   float(d[1]),
                "high":   float(d[2]),
                "low":    float(d[3]),
                "close":  float(d[4]),
                "volume": float(d[5]),
            })
        if len(data) < limit:
            break
        start_ms = data[-1][0] + 1
        time.sleep(0.12)  # be nice to rate limit
    return candles

def fetch_crypto(symbol_binance, symbol_out, interval="5m", days=90):
    """Download crypto OHLCV from Binance."""
    print(f"  Fetching {symbol_out} ({interval}, {days}d) from Binance...")
    end_ms   = int(datetime.now(timezone.utc).timestamp() * 1000)
    start_ms = int((datetime.now(timezone.utc) - timedelta(days=days)).timestamp() * 1000)
    candles  = binance_klines(symbol_binance, interval, start_ms, end_ms)
    if not candles:
        print(f"  ⚠ No data for {symbol_out}")
        return
    df = pd.DataFrame(candles)
    df['datetime'] = pd.to_datetime(df['time'], unit='s', utc=True)
    tf = "M1" if interval == "1m" else "M5"
    path = os.path.join(OUT_DIR, f"{symbol_out}_{tf}.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out}: {len(df)} bars → {path}")


def fetch_alpaca_1m(symbol, symbol_out, days=90):
    """Download 1m bars from Alpaca IEX feed for indices proxies (SPY/QQQ)."""
    if not ALPACA_API_KEY or not ALPACA_SECRET_KEY:
        print(f"  ⚠ Alpaca keys missing, skipping {symbol_out} 1m")
        print("    Set ALPACA_API_KEY and ALPACA_SECRET_KEY in your environment")
        return

    print(f"  Fetching {symbol_out} (1m, {days}d) from Alpaca IEX ({symbol})...")
    end_dt = datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=days)
    url = "https://data.alpaca.markets/v2/stocks/bars"
    headers = {
        "accept": "application/json",
        "APCA-API-KEY-ID": ALPACA_API_KEY,
        "APCA-API-SECRET-KEY": ALPACA_SECRET_KEY,
    }
    params = {
        "symbols": symbol,
        "timeframe": "1Min",
        "start": start_dt.isoformat().replace('+00:00', 'Z'),
        "end": end_dt.isoformat().replace('+00:00', 'Z'),
        "limit": 10000,
        "feed": "iex",
        "sort": "asc",
    }

    rows = []
    page_token = None
    for _ in range(30):
        p = dict(params)
        if page_token:
            p["page_token"] = page_token
        try:
            r = requests.get(url, params=p, headers=headers, timeout=20)
            if r.status_code == 401:
                print(f"  ✗ Alpaca unauthorized for {symbol}. Check ALPACA_API_KEY / ALPACA_SECRET_KEY")
                break
            r.raise_for_status()
            payload = r.json()
        except Exception as e:
            print(f"  ✗ Alpaca error for {symbol}: {e}")
            break

        bars_map = payload.get("bars", {})
        bars = bars_map.get(symbol, [])
        for b in bars:
            ts = b.get("t")
            if not ts:
                continue
            t = pd.to_datetime(ts, utc=True)
            rows.append({
                "time": int(t.timestamp()),
                "open": float(b.get("o", 0)),
                "high": float(b.get("h", 0)),
                "low": float(b.get("l", 0)),
                "close": float(b.get("c", 0)),
                "volume": float(b.get("v", 0)),
                "datetime": t.isoformat(),
            })

        page_token = payload.get("next_page_token")
        if not page_token:
            break
        time.sleep(0.15)

    if not rows:
        print(f"  ⚠ No Alpaca 1m data for {symbol_out}")
        return

    df = pd.DataFrame(rows).drop_duplicates(subset=["time"]).sort_values("time")
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} M1: {len(df)} bars → {path}")


def fetch_twelvedata_1m(symbol, symbol_out, outputsize=5000):
    """Download 1m bars from TwelveData (newest-first response, reverse to ascending)."""
    if not TWELVEDATA_KEY:
        print(f"  ⚠ TWELVEDATA_KEY missing, skipping {symbol_out} 1m")
        return

    print(f"  Fetching {symbol_out} (1m) from TwelveData ({symbol})...")
    url = "https://api.twelvedata.com/time_series"
    params = {
        "symbol": symbol,
        "interval": "1min",
        "outputsize": outputsize,
        "timezone": "UTC",
        "apikey": TWELVEDATA_KEY,
    }

    try:
        r = requests.get(url, params=params, timeout=20)
        r.raise_for_status()
        payload = r.json()
    except Exception as e:
        print(f"  ✗ TwelveData error for {symbol}: {e}")
        return

    if payload.get("status") == "error":
        msg = payload.get('message', 'unknown error')
        code = payload.get('code', 'n/a')
        print(f"  ✗ TwelveData API error for {symbol}: [{code}] {msg}")
        if 'api key' in str(msg).lower() or 'unauthorized' in str(msg).lower():
            print("    Check TWELVEDATA_KEY in this same terminal session")
        return

    values = payload.get("values", [])
    if not values:
        print(f"  ⚠ No TwelveData 1m data for {symbol_out}")
        return

    # TwelveData sends newest-first; reverse to chronological order.
    values = list(reversed(values))
    rows = []
    for v in values:
        try:
            dt = pd.to_datetime(v["datetime"], utc=True)
            rows.append({
                "time": int(dt.timestamp()),
                "open": float(v["open"]),
                "high": float(v["high"]),
                "low": float(v["low"]),
                "close": float(v["close"]),
                "volume": float(v.get("volume", 0) or 0),
                "datetime": dt.isoformat(),
            })
        except Exception:
            continue

    if not rows:
        print(f"  ⚠ No parseable TwelveData bars for {symbol_out}")
        return

    df = pd.DataFrame(rows).drop_duplicates(subset=["time"]).sort_values("time")
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} M1: {len(df)} bars → {path}")
    time.sleep(0.5)

# ── Yahoo Finance (via yfinance) ─────────────────────────────────────────────
def fetch_yahoo(ticker, symbol_out, interval="5m", period="60d"):
    """Download OHLCV from Yahoo Finance via yfinance."""
    try:
        import yfinance as yf
    except ImportError:
        print("  ✗ yfinance not installed. Run: pip install yfinance")
        return
    print(f"  Fetching {symbol_out} ({interval}) from Yahoo Finance ({ticker})...")
    try:
        df = yf.download(ticker, period=period, interval=interval,
                         auto_adjust=True, progress=False, threads=False)
        if df.empty:
            print(f"  ⚠ No data returned for {ticker}")
            return
        df = df.reset_index()
        # Handle MultiIndex columns from yfinance
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = [c[0].lower() if c[1]=='' else c[0].lower() for c in df.columns]
        else:
            df.columns = [c.lower() for c in df.columns]
        # Rename datetime column
        dt_col = [c for c in df.columns if 'datetime' in c or 'date' in c or c=='timestamp'][0]
        df = df.rename(columns={dt_col: 'datetime'})
        df['time'] = pd.to_datetime(df['datetime'], utc=True).astype('int64') // 10**9
        df = df.rename(columns={'adj close': 'close'}) if 'adj close' in df.columns else df
        out = df[['time','open','high','low','close','volume','datetime']].copy()
        out = out.dropna()
        path = os.path.join(OUT_DIR, f"{symbol_out}_M5.csv")
        out.to_csv(path, index=False)
        print(f"  ✓ {symbol_out}: {len(out)} bars → {path}")
    except Exception as e:
        print(f"  ✗ Error fetching {ticker}: {e}")

def fetch_yahoo_daily(ticker, symbol_out, period="2y"):
    """Download daily data for HTF context."""
    try:
        import yfinance as yf
    except ImportError:
        return
    print(f"  Fetching {symbol_out} (D1, {period}) from Yahoo Finance...")
    try:
        df = yf.download(ticker, period=period, interval="1d",
                         auto_adjust=True, progress=False, threads=False)
        if df.empty:
            return
        df = df.reset_index()
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = [c[0].lower() for c in df.columns]
        else:
            df.columns = [c.lower() for c in df.columns]
        dt_col = [c for c in df.columns if 'date' in c][0]
        df['time'] = pd.to_datetime(df[dt_col], utc=True).astype('int64') // 10**9
        path = os.path.join(OUT_DIR, f"{symbol_out}_D1.csv")
        df[['time','open','high','low','close','volume']].dropna().to_csv(path, index=False)
        print(f"  ✓ {symbol_out} D1: {len(df)} bars → {path}")
    except Exception as e:
        print(f"  ✗ Error (D1) {ticker}: {e}")

def fetch_yahoo_h1(ticker, symbol_out, period="1y"):
    """Download hourly data for real H4 aggregation in v6."""
    try:
        import yfinance as yf
    except ImportError:
        return
    print(f"  Fetching {symbol_out} (H1, {period}) from Yahoo Finance...")
    try:
        df = yf.download(ticker, period=period, interval="1h",
                         auto_adjust=True, progress=False, threads=False)
        if df.empty:
            return
        df = df.reset_index()
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = [c[0].lower() for c in df.columns]
        else:
            df.columns = [c.lower() for c in df.columns]
        dt_col = next(c for c in df.columns if 'date' in c or 'datetime' in c or c == 'timestamp')
        df['time'] = pd.to_datetime(df[dt_col], utc=True).astype('int64') // 10**9
        df[['time', 'open', 'high', 'low', 'close', 'volume']].dropna().to_csv(
            os.path.join(OUT_DIR, f"{symbol_out}_H1.csv"), index=False
        )
        print(f"  ✓ {symbol_out} H1 saved")
    except Exception as e:
        print(f"  ✗ H1 error: {e}")

# ── Asset map ─────────────────────────────────────────────────────────────────
# (source_symbol, output_name, source_type, [daily_ticker])
ASSETS = [
    # Crypto — Binance (most liquid, best M5 data)
    ("SOLUSDT",  "SOLUSDT",  "binance"),
    ("ETHUSDT",  "ETHUSDT",  "binance"),
    ("BTCUSDT",  "BTCUSD",   "binance"),
    ("WIFUSDT",  "WIFUSDT",  "binance"),
    ("JUPUSDT",  "JUPUSDT",  "binance"),

    # Prop — Yahoo Finance
    # Gold: GC=F (futures continuous) or IAU (ETF, more liquid)
    ("GC=F",     "XAUUSD",   "yahoo",   "GC=F"),
    # Silver
    ("SI=F",     "XAGUSD",   "yahoo",   "SI=F"),
    # S&P 500 via SPY ETF (excellent M5 liquidity)
    ("SPY",      "ES",       "yahoo",   "^GSPC"),
    # Nasdaq via QQQ ETF
    ("QQQ",      "NQ",       "yahoo",   "^NDX"),
    # Forex via Yahoo (limited but workable)
    ("EURUSD=X", "EURUSD",   "yahoo",   "EURUSD=X"),
    ("GBPJPY=X", "GBPJPY",   "yahoo",   "GBPJPY=X"),
    ("USDJPY=X", "USDJPY",   "yahoo",   "USDJPY=X"),
    ("GBPUSD=X", "GBPUSD",   "yahoo",   "GBPUSD=X"),
]

if __name__ == "__main__":
    print("\n╔══════════════════════════════════════════════════════════╗")
    print("║   PatternScout v7 — Real Data Fetcher                   ║")
    print("╚══════════════════════════════════════════════════════════╝\n")

    # Check yfinance
    try:
        import yfinance as yf
        print("✓ yfinance available")
    except ImportError:
        print("✗ yfinance missing. Installing...")
        os.system("pip install yfinance --quiet")

    print(f"\nFetching {len(ASSETS)} assets → {OUT_DIR}\n")

    for entry in ASSETS:
        sym, name, src = entry[0], entry[1], entry[2]
        daily_ticker = entry[3] if len(entry) > 3 else None

        if src == "binance":
            # 90 days of M5 + M1 for crypto
            fetch_crypto(sym, name, interval="5m", days=90)
            fetch_crypto(sym, name, interval="1m", days=90)
        elif src == "yahoo":
            # 60 days M5 (Yahoo limit for intraday)
            fetch_yahoo(sym, name, interval="5m", period="60d")
            if daily_ticker:
                fetch_yahoo_h1(daily_ticker, name, period="1y")
            # Also get 2yr daily for HTF context
            if daily_ticker:
                fetch_yahoo_daily(daily_ticker, name, period="2y")
        time.sleep(0.5)

    print("\n── Fetching M1 for prop assets (Alpaca + TwelveData) ───────────")
    # Indices (via Alpaca IEX)
    fetch_alpaca_1m("SPY", "ES", days=90)
    fetch_alpaca_1m("QQQ", "NQ", days=90)

    # Forex + metals (via TwelveData)
    td_symbols = [
        ("EUR/USD", "EURUSD"),
        ("GBP/JPY", "GBPJPY"),
        ("GBP/USD", "GBPUSD"),
        ("USD/JPY", "USDJPY"),
        ("XAU/USD", "XAUUSD"),
        ("XAG/USD", "XAGUSD"),
    ]
    for td_sym, out_sym in td_symbols:
        fetch_twelvedata_1m(td_sym, out_sym, outputsize=5000)

    # Verify outputs
    print("\n── Data files written ──────────────────────────────────────")
    total_bars = 0
    for f in sorted(os.listdir(OUT_DIR)):
        if f.endswith('.csv'):
            path = os.path.join(OUT_DIR, f)
            try:
                n = sum(1 for _ in open(path)) - 1  # rows minus header
                total_bars += n
                size_kb = os.path.getsize(path) // 1024
                print(f"  {f:<30} {n:>7,} bars  ({size_kb} KB)")
            except:
                pass
    print(f"\n  Total bars: {total_bars:,}")
    print(f"\n✓ Done. Now run:  node backtest_real.js\n")
