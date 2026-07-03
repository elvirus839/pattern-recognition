// Asset registry for the truth harness.
// minGrade mirrors legacy backtest_real.js behavior (A+ only for WIF/JUP).
// Names cover both the frozen data/ window (ES, NQ, BTCUSD) and the
// data_long/ window (SPX500, NAS100 from Dukascopy; BTCUSDT from Binance).
const ASSETS = {
  BTCUSDT: { type: 'crypto', minGrade: 'A' },
  BTCUSD:  { type: 'crypto', minGrade: 'A' },   // frozen-window name
  ETHUSDT: { type: 'crypto', minGrade: 'A' },
  SOLUSDT: { type: 'crypto', minGrade: 'A' },
  WIFUSDT: { type: 'crypto', minGrade: 'A+' },
  JUPUSDT: { type: 'crypto', minGrade: 'A+' },
  GBPJPY:  { type: 'prop', minGrade: 'A' },
  USDJPY:  { type: 'prop', minGrade: 'A' },
  EURUSD:  { type: 'prop', minGrade: 'A' },     // negative control
  GBPUSD:  { type: 'prop', minGrade: 'A' },     // negative control
  XAUUSD:  { type: 'prop', minGrade: 'A' },
  XAGUSD:  { type: 'prop', minGrade: 'A' },
  ES:      { type: 'prop', minGrade: 'A' },     // frozen-window name (SPY prices)
  NQ:      { type: 'prop', minGrade: 'A' },     // frozen-window name (QQQ prices)
  SPX500:  { type: 'prop', minGrade: 'A' },     // Dukascopy usa500idxusd
  NAS100:  { type: 'prop', minGrade: 'A' },     // Dukascopy usatechidxusd
};
module.exports = { ASSETS };
