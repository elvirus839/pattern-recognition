#!/usr/bin/env python3
"""Full-history Binance klines -> data_long/. Keyless, paginated, re-runnable per symbol (a rerun refetches that symbol from its start date).
Never touches data/ (frozen Dec25-Mar26 window)."""
import argparse, calendar, csv, hashlib, json, os, sys, time as _t
import requests

BASE = "https://api.binance.com/api/v3/klines"
OUT = os.path.join(os.path.dirname(__file__), "data_long")
STARTS = {  # earliest fetch date per symbol (listing-aware)
    "BTCUSDT": "2020-01-01", "ETHUSDT": "2020-01-01", "SOLUSDT": "2020-08-11",
    "WIFUSDT": "2024-03-05", "JUPUSDT": "2024-01-31",
    "BNBUSDT": "2020-01-01", "XRPUSDT": "2020-01-01", "ADAUSDT": "2020-01-01",
    "DOGEUSDT": "2020-01-01", "AVAXUSDT": "2020-01-01", "LINKUSDT": "2020-01-01",
    "LTCUSDT": "2020-01-01", "DOTUSDT": "2020-01-01", "NEARUSDT": "2020-01-01",
    "ATOMUSDT": "2020-01-01",
}
TF = {"5m": ("M5", 300), "1h": ("H1", 3600)}

def _get(params):
    for attempt in range(5):
        try:
            r = requests.get(BASE, params=params, timeout=30)
            if r.status_code in (418, 429) or r.status_code >= 500:
                raise requests.HTTPError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError) as e:
            if attempt == 4:
                raise
            wait = 2 ** attempt * 2
            print(f"  retry {attempt+1}/5 in {wait}s: {e}", flush=True)
            _t.sleep(wait)

def fetch(symbol, interval, start_ms):
    rows, cur = [], start_ms
    while True:
        batch = _get({
            "symbol": symbol, "interval": interval,
            "startTime": cur, "limit": 1000})
        if not batch:
            break
        for k in batch:
            rows.append((k[0] // 1000, k[1], k[2], k[3], k[4], k[5]))
        cur = batch[-1][0] + 1
        if len(batch) < 1000:
            break
        if len(rows) % 50000 < 1000:
            print(f"  {symbol} {interval}: {len(rows)} rows...", flush=True)
        _t.sleep(0.15)
    return rows

def write(symbol, tfname, rows, interval_sec):
    os.makedirs(OUT, exist_ok=True)
    fp = os.path.join(OUT, f"{symbol}_{tfname}.csv")
    with open(fp, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "open", "high", "low", "close", "volume"])
        w.writerows(rows)
    h = hashlib.sha256(open(fp, "rb").read()).hexdigest()
    meta = {"rows": len(rows), "first": rows[0][0], "last": rows[-1][0],
            "sha256": h, "source": "binance", "interval_sec": interval_sec}
    json.dump(meta, open(fp + ".meta.json", "w"), indent=1)
    print(f"{fp}: {len(rows)} rows {meta['first']}..{meta['last']}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default=",".join(STARTS))
    ap.add_argument("--intervals", default="5m,1h")
    ap.add_argument("--start", default=None, help="override start date")
    a = ap.parse_args()
    for sym in [s.strip() for s in a.symbols.split(",")]:
        start = a.start or STARTS.get(sym)
        if not start:
            sys.exit(f"no start date known for {sym}; pass --start")
        start_ms = calendar.timegm(_t.strptime(start, "%Y-%m-%d")) * 1000
        for iv in [i.strip() for i in a.intervals.split(",")]:
            if iv not in TF:
                sys.exit(f"unknown interval {iv}; known: {', '.join(TF.keys())}")
            tfname, step = TF[iv]
            rows = fetch(sym, iv, start_ms)
            if rows:
                write(sym, tfname, rows, step)

if __name__ == "__main__":
    main()
