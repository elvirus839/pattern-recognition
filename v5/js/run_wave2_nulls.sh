#!/usr/bin/env bash
# Wave-2 null matrix: 2 tf x 3 brackets x 5 seeds over the 35-asset universe.
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
ASSETS=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT,DOTUSDT,NEARUSDT,ATOMUSDT,GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100,US30,DAX40,FTSE100,NIK225,STOXX50,CAC40,AAPL,MSFT,NVDA,TSLA,AMZN,META,GOOG
LOG=wave2_nulls.log
: > "$LOG"
for TF in H1 H4; do
  for BR in 2,2,2 3,3,3 trail; do
    for SEED in 42 1337 7 2024 555; do
      echo "=== tf=$TF bracket=$BR seed=$SEED ===" | tee -a "$LOG"
      node truth/null_baseline.js --datadir=$DATA --assets=$ASSETS \
        --n=3000 --seed=$SEED --tf=$TF --stopatr=2 --bracket=$BR \
        --maxbars=240 --end=2026-03-31 >> "$LOG" 2>&1
    done
  done
done
echo "DONE" | tee -a "$LOG"
