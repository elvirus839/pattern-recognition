#!/usr/bin/env bash
# Wave-2 candidate matrix: {10/40,20/50,50/200} x {2,2,2|3,3,3|trail} x {none,volexp} x {H1,H4}.
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
ASSETS=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT,DOTUSDT,NEARUSDT,ATOMUSDT,GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100,US30,DAX40,FTSE100,NIK225,STOXX50,CAC40,AAPL,MSFT,NVDA,TSLA,AMZN,META,GOOG
LOG=wave2_runs.log
: > "$LOG"
for TF in H1 H4; do
  for EMA in 10_40 20_50 50_200; do
    F=${EMA%_*}; S=${EMA#*_}
    for BR in 2,2,2 3,3,3 trail; do
      BRS=$(echo "$BR" | tr -d ',')
      for GATE in none volexp; do
        ENG="strategy:ema_trend?fast=$F&slow=$S&stopatr=2"
        [ "$GATE" = volexp ] && ENG="$ENG&gate=volexp"
        SLUG="ema${F}_${S}-${TF}-${BRS}-${GATE}"
        echo "=== $SLUG ===" | tee -a "$LOG"
        node backtest_truth.js --datadir=$DATA --assets=$ASSETS \
          --engine="$ENG" --tf=$TF --bracket=$BR --maxbars=240 \
          --window=512 --end=2026-03-31 \
          --out=truth_report/wave2/$SLUG >> "$LOG" 2>&1
      done
    done
  done
done
echo "DONE" | tee -a "$LOG"
