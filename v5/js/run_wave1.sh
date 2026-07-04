#!/bin/bash
set -u
cd "$(dirname "$0")"
A=BTCUSDT,SOLUSDT,GBPJPY,XAUUSD,SPX500,NVDA
D=../data_pipeline/data_long
R=../data_pipeline/data_long/regimes
E=2026-03-31
echo "=== NULL BASELINES ==="
for B in 1,1.5,2 2,2,2 1.5,2.5,4; do for S in 42 1337; do
  echo "--- null bracket=$B seed=$S ---"
  node truth/null_baseline.js --datadir=$D --assets=$A --n=3000 --seed=$S --tf=H1 --stopatr=2 --bracket=$B --end=$E
done; done
echo "=== CANDIDATES ==="
for STRAT in ema_trend donchian; do for B in 1,1.5,2 2,2,2 1.5,2.5,4; do for G in none trend; do
  TAG="${STRAT}_${G}_$(echo $B | tr ',.' '__')"
  ENG="strategy:${STRAT}?stopatr=2"
  if [ "$G" = "trend" ]; then ENG="${ENG}&gate=trend"; fi
  echo "--- $TAG ---"
  node backtest_truth.js --engine="$ENG" --bracket=$B --tf=H1 --end=$E --datadir=$D --assets=$A --window=0 --regimedir=$R --out=truth_report/wave1_$TAG
done; done; done
echo "=== WAVE1 DONE ==="
