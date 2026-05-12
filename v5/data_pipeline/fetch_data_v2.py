"""
PatternScout v8 — Data Fetcher v2
Reliable 1m data pipeline with free-source fallback order:
- Forex/Metals: OANDA (preferred) -> Yahoo chunked fallback
- Indices: Polygon (preferred) -> Yahoo chunked fallback
- Crypto: Binance (direct)
Also writes M5/H1/D1 for prop assets for v6/v8 structural scans.
"""

import os
import time
from datetime import datetime, timedelta, timezone

import pandas as pd
import requests

OUT_DIR = os.path.join(os.path.dirname(__file__), "data")
os.makedirs(OUT_DIR, exist_ok=True)

POLYGON_KEY = os.environ.get("POLYGON_KEY", "")
OANDA_TOKEN = os.environ.get("OANDA_TOKEN", "")

BINANCE_BASE = "https://api.binance.com"


def binance_klines(symbol, interval, start_ms, end_ms=None, limit=1000):
    url = f"{BINANCE_BASE}/api/v3/klines"
    candles = []
    while True:
        params = {"symbol": symbol, "interval": interval, "startTime": start_ms, "limit": limit}
        if end_ms:
            params["endTime"] = end_ms
        try:
            r = requests.get(url, params=params, timeout=20)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            print(f"  Binance error for {symbol}: {e}")
            break

        if not data:
            break

        for d in data:
            candles.append({
                "time": d[0] // 1000,
                "open": float(d[1]),
                "high": float(d[2]),
                "low": float(d[3]),
                "close": float(d[4]),
                "volume": float(d[5]),
            })

        if len(data) < limit:
            break
        start_ms = data[-1][0] + 1
        time.sleep(0.12)

    return candles


def fetch_crypto(symbol_binance, symbol_out, interval="1m", days=90):
    print(f"  Fetching {symbol_out} ({interval}, {days}d) from Binance...")
    end_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    start_ms = int((datetime.now(timezone.utc) - timedelta(days=days)).timestamp() * 1000)
    candles = binance_klines(symbol_binance, interval, start_ms, end_ms)
    if not candles:
        print(f"  ⚠ No data for {symbol_out}")
        return 0

    df = pd.DataFrame(candles)
    tf = "M1" if interval == "1m" else "M5"
    path = os.path.join(OUT_DIR, f"{symbol_out}_{tf}.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} {tf}: {len(df):,} bars")
    return len(df)


def fetch_yahoo_1m_chunked(ticker, symbol_out, total_days=60):
    """Yahoo 1m allows short windows; stitch 6-day chunks for up to ~60d."""
    try:
        import yfinance as yf
    except ImportError:
        print("  ✗ yfinance not installed. Run: pip install yfinance")
        return 0

    print(f"  Fetching {symbol_out} 1m from Yahoo (chunked, {total_days}d)...")
    all_dfs = []
    end = datetime.now(timezone.utc)

    for chunk in range(0, total_days, 6):
        chunk_end = end - timedelta(days=chunk)
        chunk_start = chunk_end - timedelta(days=6)
        try:
            df = yf.download(
                ticker,
                start=chunk_start.strftime("%Y-%m-%d"),
                end=chunk_end.strftime("%Y-%m-%d"),
                interval="1m",
                auto_adjust=True,
                progress=False,
                threads=False,
            )
            if not df.empty:
                all_dfs.append(df)
        except Exception as e:
            print(f"    chunk error {ticker}: {e}")
        time.sleep(0.8)

    if not all_dfs:
        print(f"  ⚠ No Yahoo chunked data for {symbol_out}")
        return 0

    combined = pd.concat(all_dfs).drop_duplicates().sort_index().reset_index()
    if isinstance(combined.columns, pd.MultiIndex):
        combined.columns = [c[0].lower() for c in combined.columns]
    else:
        combined.columns = [c.lower() for c in combined.columns]

    dt_col = next(c for c in combined.columns if "date" in c or "datetime" in c)
    combined["time"] = pd.to_datetime(combined[dt_col], utc=True).astype("int64") // 10**9
    out = combined[["time", "open", "high", "low", "close", "volume"]].dropna()
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    out.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} 1m (Yahoo): {len(out):,} bars")
    return len(out)


def fetch_polygon_1m(ticker, symbol_out, days=180):
    if not POLYGON_KEY:
        print("  ⚠ POLYGON_KEY not set. polygon.io free key required for this path")
        return 0

    end_dt = datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=days)

    url = (
        f"https://api.polygon.io/v2/aggs/ticker/{ticker}/range/1/minute/"
        f"{start_dt.strftime('%Y-%m-%d')}/{end_dt.strftime('%Y-%m-%d')}"
    )
    params = {"adjusted": "true", "sort": "asc", "limit": 50000, "apiKey": POLYGON_KEY}

    bars = []
    while url:
        try:
            r = requests.get(url, params=params, timeout=20)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            print(f"  ✗ Polygon error for {ticker}: {e}")
            break

        results = data.get("results", [])
        for b in results:
            bars.append({
                "time": b["t"] // 1000,
                "open": b["o"],
                "high": b["h"],
                "low": b["l"],
                "close": b["c"],
                "volume": b.get("v", 0),
            })

        next_url = data.get("next_url")
        if not next_url:
            break
        url = next_url
        params = {"apiKey": POLYGON_KEY}
        time.sleep(0.12)

    if not bars:
        print(f"  ⚠ No Polygon data for {symbol_out}")
        return 0

    df = pd.DataFrame(bars).drop_duplicates(subset=["time"]).sort_values("time")
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} 1m (Polygon): {len(df):,} bars")
    return len(df)


def fetch_oanda_1m(instrument, symbol_out, count=5000):
    if not OANDA_TOKEN:
        print("  ⚠ OANDA_TOKEN not set. Using fallback where configured")
        return 0

    url = f"https://api-fxpractice.oanda.com/v3/instruments/{instrument}/candles"
    headers = {"Authorization": f"Bearer {OANDA_TOKEN}"}
    params = {"granularity": "M1", "count": count, "price": "M"}

    try:
        r = requests.get(url, headers=headers, params=params, timeout=20)
        r.raise_for_status()
        candles = r.json().get("candles", [])
    except Exception as e:
        print(f"  ✗ OANDA error for {instrument}: {e}")
        return 0

    rows = []
    for c in candles:
        if not c.get("complete"):
            continue
        mid = c.get("mid", {})
        rows.append({
            "time": int(pd.to_datetime(c["time"], utc=True).timestamp()),
            "open": float(mid.get("o", 0)),
            "high": float(mid.get("h", 0)),
            "low": float(mid.get("l", 0)),
            "close": float(mid.get("c", 0)),
            "volume": float(c.get("volume", 0)),
        })

    if not rows:
        print(f"  ⚠ No OANDA candles for {symbol_out}")
        return 0

    df = pd.DataFrame(rows).drop_duplicates(subset=["time"]).sort_values("time")
    path = os.path.join(OUT_DIR, f"{symbol_out}_M1.csv")
    df.to_csv(path, index=False)
    print(f"  ✓ {symbol_out} 1m (OANDA): {len(df):,} bars")
    return len(df)


def fetch_yahoo_m5_h1_d1(ticker, symbol_out, daily_ticker=None):
    """Keep v6/v8 structure context available for backtests."""
    try:
        import yfinance as yf
    except ImportError:
        return

    # M5
    try:
        df = yf.download(ticker, period="60d", interval="5m", auto_adjust=True, progress=False, threads=False)
        if not df.empty:
            df = df.reset_index()
            if isinstance(df.columns, pd.MultiIndex):
                df.columns = [c[0].lower() if c[1] == "" else c[0].lower() for c in df.columns]
            else:
                df.columns = [c.lower() for c in df.columns]
            dt_col = next(c for c in df.columns if "date" in c or "datetime" in c or c == "timestamp")
            df["time"] = pd.to_datetime(df[dt_col], utc=True).astype("int64") // 10**9
            out = df[["time", "open", "high", "low", "close", "volume"]].dropna()
            out.to_csv(os.path.join(OUT_DIR, f"{symbol_out}_M5.csv"), index=False)
    except Exception:
        pass

    if not daily_ticker:
        return

    # H1
    try:
        h1 = yf.download(daily_ticker, period="1y", interval="1h", auto_adjust=True, progress=False, threads=False)
        if not h1.empty:
            h1 = h1.reset_index()
            if isinstance(h1.columns, pd.MultiIndex):
                h1.columns = [c[0].lower() for c in h1.columns]
            else:
                h1.columns = [c.lower() for c in h1.columns]
            dt_col = next(c for c in h1.columns if "date" in c or "datetime" in c or c == "timestamp")
            h1["time"] = pd.to_datetime(h1[dt_col], utc=True).astype("int64") // 10**9
            h1[["time", "open", "high", "low", "close", "volume"]].dropna().to_csv(
                os.path.join(OUT_DIR, f"{symbol_out}_H1.csv"), index=False
            )
    except Exception:
        pass

    # D1
    try:
        d1 = yf.download(daily_ticker, period="2y", interval="1d", auto_adjust=True, progress=False, threads=False)
        if not d1.empty:
            d1 = d1.reset_index()
            if isinstance(d1.columns, pd.MultiIndex):
                d1.columns = [c[0].lower() for c in d1.columns]
            else:
                d1.columns = [c.lower() for c in d1.columns]
            dt_col = next(c for c in d1.columns if "date" in c)
            d1["time"] = pd.to_datetime(d1[dt_col], utc=True).astype("int64") // 10**9
            d1[["time", "open", "high", "low", "close", "volume"]].dropna().to_csv(
                os.path.join(OUT_DIR, f"{symbol_out}_D1.csv"), index=False
            )
    except Exception:
        pass


ASSETS_V2 = [
    ("SOLUSDT", "SOLUSDT", "binance_1m"),
    ("ETHUSDT", "ETHUSDT", "binance_1m"),
    ("BTCUSDT", "BTCUSD", "binance_1m"),
    ("WIFUSDT", "WIFUSDT", "binance_1m"),
    ("JUPUSDT", "JUPUSDT", "binance_1m"),

    ("SPY", "ES", "polygon_or_yahoo_1m"),
    ("QQQ", "NQ", "polygon_or_yahoo_1m"),

    ("EUR_USD", "EURUSD", "oanda_or_yahoo_1m"),
    ("GBP_JPY", "GBPJPY", "oanda_or_yahoo_1m"),
    ("GBP_USD", "GBPUSD", "oanda_or_yahoo_1m"),
    ("USD_JPY", "USDJPY", "oanda_or_yahoo_1m"),
    ("XAU_USD", "XAUUSD", "oanda_or_yahoo_1m"),
    ("XAG_USD", "XAGUSD", "oanda_or_yahoo_1m"),
]

YAHOO_MAP = {
    "ES": ("SPY", "^GSPC"),
    "NQ": ("QQQ", "^NDX"),
    "EURUSD": ("EURUSD=X", "EURUSD=X"),
    "GBPJPY": ("GBPJPY=X", "GBPJPY=X"),
    "GBPUSD": ("GBPUSD=X", "GBPUSD=X"),
    "USDJPY": ("USDJPY=X", "USDJPY=X"),
    "XAUUSD": ("GC=F", "GC=F"),
    "XAGUSD": ("SI=F", "SI=F"),
}


def main():
    print("\n╔══════════════════════════════════════════════════════════╗")
    print("║   PatternScout v8 — Data Fetcher v2                     ║")
    print("╚══════════════════════════════════════════════════════════╝\n")

    # 1m pipeline
    for sym, name, src in ASSETS_V2:
        print(f"\n{name}: {src}")
        if src == "binance_1m":
            fetch_crypto(sym, name, interval="1m", days=90)
            fetch_crypto(sym, name, interval="5m", days=90)

        elif src == "polygon_or_yahoo_1m":
            got = 0
            if POLYGON_KEY:
                got = fetch_polygon_1m(sym, name, days=180)
            if not got:
                got = fetch_yahoo_1m_chunked(sym, name, total_days=60)

        elif src == "oanda_or_yahoo_1m":
            got = 0
            if OANDA_TOKEN:
                got = fetch_oanda_1m(sym, name, count=5000)
            if not got:
                yahoo_ticker = sym.replace("_", "") + "=X"
                if name in ("XAUUSD", "XAGUSD"):
                    yahoo_ticker = "XAUUSD=X" if name == "XAUUSD" else "XAGUSD=X"
                got = fetch_yahoo_1m_chunked(yahoo_ticker, name, total_days=60)

        time.sleep(0.4)

    # Ensure prop M5/H1/D1 context is present
    print("\n── Refreshing prop M5/H1/D1 context ───────────────────────")
    for name, (m5_ticker, htf_ticker) in YAHOO_MAP.items():
        fetch_yahoo_m5_h1_d1(m5_ticker, name, htf_ticker)
        time.sleep(0.4)

    # Summary
    print("\n── Data files written ──────────────────────────────────────")
    total = 0
    for f in sorted(os.listdir(OUT_DIR)):
        if not f.endswith(".csv"):
            continue
        path = os.path.join(OUT_DIR, f)
        try:
            n = max(0, sum(1 for _ in open(path, "r", encoding="utf8")) - 1)
            total += n
            print(f"  {f:<30} {n:>8,} bars")
        except Exception:
            pass

    print(f"\n  Total bars: {total:,}")
    print("\n✓ Done. Next: node ../js/backtest_real.js\n")


if __name__ == "__main__":
    main()
