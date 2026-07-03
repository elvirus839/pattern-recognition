const fs = require('fs');
const path = require('path');
const { ASSETS } = require('./assets.js');

// Header-based CSV parsing (tolerates extra columns like the TwelveData
// 'datetime' column). Volume is kept verbatim — zero means zero; the
// legacy `|| 1000` coercion is banned here.
function loadCSV(filePath, { dropWeekends }) {
  const raw = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  const header = raw[0].toLowerCase().split(',').map(s => s.trim());
  const col = name => header.indexOf(name);
  const [iT, iO, iH, iL, iC, iV] =
    ['time', 'open', 'high', 'low', 'close', 'volume'].map(col);
  if ([iT, iO, iH, iL, iC].some(i => i < 0)) {
    throw new Error(`${filePath}: missing required column`);
  }
  const bars = [];
  for (let r = 1; r < raw.length; r++) {
    const p = raw[r].split(',');
    const time = Number(p[iT]);
    const open = Number(p[iO]), high = Number(p[iH]);
    const low = Number(p[iL]), close = Number(p[iC]);
    const volume = iV >= 0 ? Number(p[iV]) : 0;
    if (![time, open, high, low, close].every(Number.isFinite)) continue;
    const d = new Date(time * 1000);
    const dow = d.getUTCDay();
    if (dropWeekends && (dow === 0 || dow === 6)) continue;
    bars.push({
      time, open, high, low, close,
      volume: Number.isFinite(volume) ? volume : 0,
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), dow,
    });
  }
  return bars;
}

function loadAsset(dataDir, asset) {
  const meta = ASSETS[asset];
  if (!meta) throw new Error(`unknown asset ${asset} — add it to truth/assets.js`);
  const dropWeekends = meta.type !== 'crypto';
  const read = tf => {
    const fp = path.join(dataDir, `${asset}_${tf}.csv`);
    return fs.existsSync(fp) ? loadCSV(fp, { dropWeekends }) : null;
  };
  return { m5: read('M5'), h1: read('H1') };
}

module.exports = { loadCSV, loadAsset };
