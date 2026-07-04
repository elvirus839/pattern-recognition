#!/usr/bin/env bash
# Wave-2 FTSE100 supplement. FTSE100_H1.csv was generated from FTSE100_M5.csv
# (Dukascopy H1 pull gap) after the main matrices launched; this runs the same
# 30 null blocks and 36 candidate configs for FTSE100 alone. Null lines append
# to wave2_nulls.log (parser keys on tf|bracket|asset, so late blocks merge);
# candidate results land in truth_report/wave2_ftse/<slug>/ and are merged
# into the main run dirs by merge_ftse.js.
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
LOG=wave2_ftse.log
: > "$LOG"
for TF in H1 H4; do
  for BR in 2,2,2 3,3,3 trail; do
    for SEED in 42 1337 7 2024 555; do
      echo "=== tf=$TF bracket=$BR seed=$SEED ===" | tee -a wave2_nulls.log >> "$LOG"
      node truth/null_baseline.js --datadir=$DATA --assets=FTSE100 \
        --n=3000 --seed=$SEED --tf=$TF --stopatr=2 --bracket=$BR \
        --maxbars=240 --end=2026-03-31 | tee -a wave2_nulls.log >> "$LOG"
    done
  done
done
for TF in H1 H4; do
  for EMA in 10_40 20_50 50_200; do
    F=${EMA%_*}; S=${EMA#*_}
    for BR in 2,2,2 3,3,3 trail; do
      BRS=$(echo "$BR" | tr -d ',')
      for GATE in none volexp; do
        ENG="strategy:ema_trend?fast=$F&slow=$S&stopatr=2"
        [ "$GATE" = volexp ] && ENG="$ENG&gate=volexp"
        SLUG="ema${F}_${S}-${TF}-${BRS}-${GATE}"
        echo "=== $SLUG ===" >> "$LOG"
        node backtest_truth.js --datadir=$DATA --assets=FTSE100 \
          --engine="$ENG" --tf=$TF --bracket=$BR --maxbars=240 \
          --window=512 --end=2026-03-31 \
          --out=truth_report/wave2_ftse/$SLUG >> "$LOG" 2>&1
      done
    done
  done
done
node truth/merge_ftse.js >> "$LOG" 2>&1
echo "DONE" | tee -a "$LOG"
