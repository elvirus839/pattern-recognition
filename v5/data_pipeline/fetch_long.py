#!/usr/bin/env python3
"""Full-history Binance klines -> data_long/. Keyless, paginated, resumable.
Never touches data/ (frozen Dec25-Mar26 window)."""
import argparse, csv, hashlib, json, os, sys, time as _t
import requests

BASE = "https://api.binance.com/api/v3/klines"
OUT = os.path.join(os.path.dirname(__file__), "data_long")
STARTS = {  # earliest fetch date per symbol (listing-aware)
    "BTCUSDT": "2020-01-01", "ETHUSDT": "2020-01-01", "SOLUSDT": "2020-08-11",
    "WIFUSDT": "2024-03-05", "JUPUSDT": "2024-01-31",
}
TF = {"5m": ("M5", 300), "1h": ("H1", 3600)}

def fetch(symbol, interval, start_ms):
    rows, cur = [], start_ms
    while True:
        r = requests.get(BASE, params={
            "symbol": symbol, "interval": interval,
            "startTime": cur, "limit": 1000}, timeout=30)
        r.raise_for_status()
        batch = r.json()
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

def write(symbol, tfname, rows):
    os.makedirs(OUT, exist_ok=True)
    fp = os.path.join(OUT, f"{symbol}_{tfname}.csv")
    with open(fp, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "open", "high", "low", "close", "volume"])
        w.writerows(rows)
    h = hashlib.sha256(open(fp, "rb").read()).hexdigest()
    meta = {"rows": len(rows), "first": rows[0][0], "last": rows[-1][0],
            "sha256": h, "source": "binance"}
    json.dump(meta, open(fp + ".meta.json", "w"), indent=1)
    print(f"{fp}: {len(rows)} rows {meta['first']}..{meta['last']}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default=",".join(STARTS))
    ap.add_argument("--intervals", default="5m,1h")
    ap.add_argument("--start", default=None, help="override start date")
    a = ap.parse_args()
    for sym in a.symbols.split(","):
        start = a.start or STARTS.get(sym)
        if not start:
            sys.exit(f"no start date known for {sym}; pass --start")
        start_ms = int(_t.mktime(_t.strptime(start, "%Y-%m-%d"))) * 1000
        for iv in a.intervals.split(","):
            tfname, _step = TF[iv]
            rows = fetch(sym, iv, start_ms)
            if rows:
                write(sym, tfname, rows)

if __name__ == "__main__":
    main()
