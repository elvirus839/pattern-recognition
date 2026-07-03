#!/usr/bin/env python3
"""Integrity census for data_long/ CSVs. Hard-fails on structural breakage;
reports (but tolerates) gaps, since sessions/holidays legitimately gap."""
import csv, glob, hashlib, json, os, sys
from datetime import datetime, timezone

STEP = {"M5": 300, "H1": 3600}

def census(fp):
    tf = os.path.basename(fp).rsplit("_", 1)[1].split(".")[0]
    step = STEP.get(tf)
    rows = 0
    prev = None
    gaps_intra = gaps_wk = viol = zerovol = 0
    first = last = None
    with open(fp) as f:
        for r in csv.DictReader(f):
            t = int(float(r["time"]))
            o, h, l, c = (float(r[k]) for k in ("open", "high", "low", "close"))
            v = float(r.get("volume") or 0)
            if h < max(o, c) - 1e-9 or l > min(o, c) + 1e-9:
                viol += 1
            if v == 0:
                zerovol += 1
            if prev is not None:
                if t <= prev:
                    return None, f"non-monotonic time at row {rows}"
                d = t - prev
                if step and d > step:
                    dow = datetime.fromtimestamp(prev, tz=timezone.utc).weekday()
                    if dow >= 4 and d <= 3 * 86400:  # Fri/Sat/Sun bridge
                        gaps_wk += 1
                    else:
                        gaps_intra += 1
            first = first if first is not None else t
            last = t
            prev = t
            rows += 1
    if rows == 0:
        return None, "empty file (0 data rows)"
    # merge with any fetcher-written meta so provenance (source, interval_sec) survives
    meta = {}
    if os.path.exists(fp + ".meta.json"):
        try:
            meta = json.load(open(fp + ".meta.json"))
        except (ValueError, OSError):
            meta = {}
    meta.update({
        "rows": rows, "first": first, "last": last,
        "sha256": hashlib.sha256(open(fp, "rb").read()).hexdigest(),
        "gaps_intraday": gaps_intra, "gaps_weekend": gaps_wk,
        "ohlc_violations": viol,
        "zero_volume_pct": round(100 * zerovol / rows, 2),
    })
    return meta, None

def main():
    root = os.path.join(os.path.dirname(__file__), "data_long")
    bad = False
    for fp in sorted(glob.glob(os.path.join(root, "*.csv"))):
        meta, err = census(fp)
        name = os.path.basename(fp)
        if err:
            print(f"{name}: FAIL {err}")
            bad = True
            continue
        if meta["ohlc_violations"] > 0:
            print(f"{name}: FAIL {meta['ohlc_violations']} OHLC violations")
            bad = True
        json.dump(meta, open(fp + ".meta.json", "w"), indent=1)
        span_days = (meta["last"] - meta["first"]) / 86400
        print(f"{name}: {meta['rows']} rows, {span_days:.0f} days, "
              f"gaps intra/wk {meta['gaps_intraday']}/{meta['gaps_weekend']}, "
              f"zero-vol {meta['zero_volume_pct']}%")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
