#!/usr/bin/env bash
# Wave-3 holdout nulls: matched geometries for the frozen selections,
# window 2026-04-01 onward (~3 months; --minbars=400 because H4 windows are
# ~540 bars). Asset lists come verbatim from wave3_holdout.js --mode=select.
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
LOG=wave3_holdout_nulls.log
: > "$LOG"
run() { # tf bracket assets
  local TF=$1 BR=$2 AS=$3
  for SEED in 42 1337 7 2024 555; do
    echo "=== tf=$TF bracket=$BR seed=$SEED ===" >> "$LOG"
    node truth/null_baseline.js --datadir=$DATA --assets=$AS --n=3000 --seed=$SEED \
      --tf=$TF --stopatr=2 --bracket=$BR --maxbars=240 --start=2026-04-01 \
      --minbars=400 >> "$LOG" 2>&1
  done
}
run H4 trail BTCUSDT,ETHUSDT,LINKUSDT,FTSE100,SOLUSDT,NAS100,NIK225,MSFT,AAPL,NVDA,TSLA,AMZN,META,GOOG,ADAUSDT,CAC40
run H1 3,3,3 WIFUSDT,LTCUSDT,ATOMUSDT,AAPL
run H4 2,2,2 JUPUSDT,SPX500
run H4 3,3,3 BNBUSDT,DOTUSDT,NEARUSDT,BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT,ATOMUSDT,DAX40,GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD
run H1 trail AVAXUSDT,STOXX50,US30,META,GOOG
run H1 2,2,2 NVDA
echo "DONE" >> "$LOG"
