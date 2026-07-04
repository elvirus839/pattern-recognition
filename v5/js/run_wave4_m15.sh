#!/usr/bin/env bash
# Wave-4 Arm 1: fx-metals M15 screen (prereg 2026-07-04-phase1-wave4-fx-m15.md).
# Nulls: M15 x {3,3,3|trail} x 6 assets x 5 seeds. Candidates: 12 ema_trend configs.
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
ASSETS=GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD
NLOG=wave4_m15_nulls.log
RLOG=wave4_m15_runs.log
: > "$NLOG"; : > "$RLOG"
for BR in 3,3,3 trail; do
  for SEED in 42 1337 7 2024 555; do
    echo "=== tf=M15 bracket=$BR seed=$SEED ===" >> "$NLOG"
    node truth/null_baseline.js --datadir=$DATA --assets=$ASSETS --n=3000 --seed=$SEED \
      --tf=M15 --stopatr=2 --bracket=$BR --maxbars=240 --end=2026-03-31 >> "$NLOG" 2>&1
  done
done
for EMA in 10_40 20_50 50_200; do
  F=${EMA%_*}; S=${EMA#*_}
  for BR in 3,3,3 trail; do
    BRS=$(echo "$BR" | tr -d ',')
    for GATE in none volexp; do
      ENG="strategy:ema_trend?fast=$F&slow=$S&stopatr=2"
      [ "$GATE" = volexp ] && ENG="$ENG&gate=volexp"
      SLUG="ema${F}_${S}-M15-${BRS}-${GATE}"
      echo "=== $SLUG ===" >> "$RLOG"
      node backtest_truth.js --datadir=$DATA --assets=$ASSETS \
        --engine="$ENG" --tf=M15 --bracket=$BR --maxbars=240 \
        --window=512 --end=2026-03-31 \
        --out=truth_report/wave4/$SLUG >> "$RLOG" 2>&1
    done
  done
done
echo DONE | tee -a "$NLOG" >> "$RLOG"
