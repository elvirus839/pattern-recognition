#!/usr/bin/env bash
# Wave-5 ICT-primitive grid (prereg 2026-07-04-phase1-wave5-ict-primitives.md):
# 3 primitives x {none,kz} x {M15,H1} x {3,3,3|trail} = 24 configs x 36 assets,
# plus the M15 null matrix for the full universe (H1 floors reused from wave 2).
set -u
cd "$(dirname "$0")"
DATA=../data_pipeline/data_long
ASSETS=BTCUSDT,ETHUSDT,SOLUSDT,WIFUSDT,JUPUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT,DOTUSDT,NEARUSDT,ATOMUSDT,GBPJPY,USDJPY,EURUSD,GBPUSD,XAUUSD,XAGUSD,SPX500,NAS100,US30,DAX40,FTSE100,NIK225,STOXX50,CAC40,AAPL,MSFT,NVDA,TSLA,AMZN,META,GOOG
NLOG=wave5_m15_nulls.log
RLOG=wave5_runs.log
: > "$NLOG"; : > "$RLOG"
for BR in 3,3,3 trail; do
  for SEED in 42 1337 7 2024 555; do
    echo "=== tf=M15 bracket=$BR seed=$SEED ===" >> "$NLOG"
    node truth/null_baseline.js --datadir=$DATA --assets=$ASSETS --n=3000 --seed=$SEED \
      --tf=M15 --stopatr=2 --bracket=$BR --maxbars=240 --end=2026-03-31 >> "$NLOG" 2>&1
  done
done
for STRAT in liq_sweep ob_retest fvg_fill; do
  for TF in M15 H1; do
    for BR in 3,3,3 trail; do
      BRS=$(echo "$BR" | tr -d ',')
      for GATE in none kz; do
        ENG="strategy:$STRAT"
        [ "$GATE" = kz ] && ENG="$ENG?gate=kz"
        SLUG="${STRAT}-${TF}-${BRS}-${GATE}"
        echo "=== $SLUG ===" >> "$RLOG"
        node backtest_truth.js --datadir=$DATA --assets=$ASSETS \
          --engine="$ENG" --tf=$TF --bracket=$BR --maxbars=240 \
          --window=512 --end=2026-03-31 \
          --out=truth_report/wave5/$SLUG >> "$RLOG" 2>&1
      done
    done
  done
done
echo DONE | tee -a "$NLOG" >> "$RLOG"
