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
  BNBUSDT: { type: 'crypto', minGrade: 'A' },
  XRPUSDT: { type: 'crypto', minGrade: 'A' },
  ADAUSDT: { type: 'crypto', minGrade: 'A' },
  DOGEUSDT:{ type: 'crypto', minGrade: 'A' },
  AVAXUSDT:{ type: 'crypto', minGrade: 'A' },
  LINKUSDT:{ type: 'crypto', minGrade: 'A' },
  LTCUSDT: { type: 'crypto', minGrade: 'A' },
  DOTUSDT: { type: 'crypto', minGrade: 'A' },
  NEARUSDT:{ type: 'crypto', minGrade: 'A' },
  ATOMUSDT:{ type: 'crypto', minGrade: 'A' },
  US30:    { type: 'prop', minGrade: 'A' },     // Dukascopy usa30idxusd
  DAX40:   { type: 'prop', minGrade: 'A' },     // Dukascopy deuidxeur
  FTSE100: { type: 'prop', minGrade: 'A' },     // Dukascopy gbridxgbp
  NIK225:  { type: 'prop', minGrade: 'A' },     // Dukascopy jpnidxjpy
  STOXX50: { type: 'prop', minGrade: 'A' },     // Dukascopy eusidxeur
  CAC40:   { type: 'prop', minGrade: 'A' },     // Dukascopy fraidxeur
  AAPL:    { type: 'prop', minGrade: 'A' },     // Dukascopy aaplususd
  MSFT:    { type: 'prop', minGrade: 'A' },     // Dukascopy msftususd
  NVDA:    { type: 'prop', minGrade: 'A' },     // Dukascopy nvdaususd
  TSLA:    { type: 'prop', minGrade: 'A' },     // Dukascopy tslaususd
  AMZN:    { type: 'prop', minGrade: 'A' },     // Dukascopy amznususd
  META:    { type: 'prop', minGrade: 'A' },     // Dukascopy fbususd (legacy FB ticker)
  GOOG:    { type: 'prop', minGrade: 'A' },     // Dukascopy googususd
};
module.exports = { ASSETS };
