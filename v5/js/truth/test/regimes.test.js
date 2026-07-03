const test = require('node:test');
const assert = require('node:assert');
const { aggregateD1, adxSeries, tagRegimes, regimeLookup } = require('../regimes.js');

const DAY = 86400;

test('aggregateD1 groups by UTC day', () => {
  const bars = [];
  for (let h = 0; h < 48; h++) {
    bars.push({ time: h * 3600, open: h, high: h + 1, low: h - 1, close: h + 0.5 });
  }
  const d1 = aggregateD1(bars);
  assert.strictEqual(d1.length, 2);
  assert.strictEqual(d1[0].time, 0);
  assert.strictEqual(d1[0].open, 0);
  assert.strictEqual(d1[0].close, 23.5);
  assert.strictEqual(d1[0].high, 24);
  assert.strictEqual(d1[1].time, DAY);
});

function mkTrend(n, step) {
  const d1 = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + i * step;
    d1.push({ time: i * DAY, open: c - step, high: c + 0.3, low: c - step - 0.3, close: c });
  }
  return d1;
}

function mkRange(n) {
  const d1 = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + Math.sin(i / 2) * 0.4;
    d1.push({ time: i * DAY, open: c, high: c + 0.5, low: c - 0.5, close: c });
  }
  return d1;
}

test('steady uptrend tags trend_up once warmed up', () => {
  const tags = tagRegimes(mkTrend(90, 1));
  assert.strictEqual(tags.length, 90);
  assert.strictEqual(tags[tags.length - 1].regime, 'trend_up');
});

test('steady downtrend tags trend_down', () => {
  const tags = tagRegimes(mkTrend(90, -1));
  assert.strictEqual(tags[tags.length - 1].regime, 'trend_down');
});

test('oscillating series tags range', () => {
  const tags = tagRegimes(mkRange(90));
  assert.strictEqual(tags[tags.length - 1].regime, 'range');
});

test('adxSeries is high in trend, low in range', () => {
  const at = adxSeries(mkTrend(90, 1));
  const ar = adxSeries(mkRange(90));
  assert.ok(at[89] > 25, `trend adx ${at[89]}`);
  assert.ok(ar[89] < 20, `range adx ${ar[89]}`);
});

test('regimeLookup uses the PREVIOUS completed day (no lookahead)', () => {
  const tags = [
    { time: 0, regime: 'range' },
    { time: DAY, regime: 'trend_up' },
    { time: 2 * DAY, regime: 'trend_down' },
  ];
  const lk = regimeLookup(tags);
  assert.strictEqual(lk(DAY + 3600), 'range');        // during day 1 -> day 0's tag
  assert.strictEqual(lk(2 * DAY + 3600), 'trend_up'); // during day 2 -> day 1's tag
  assert.strictEqual(lk(1800), 'unknown');            // during day 0 -> nothing before
});

test('regimeLookup walks back across gaps (weekend: Friday tag serves Monday)', () => {
  const tags = [{ time: 0, regime: 'trend_up' }];   // only "Friday" tagged
  const lk = regimeLookup(tags);
  assert.strictEqual(lk(3 * DAY + 3600), 'trend_up');  // 3 days later still finds it
  assert.strictEqual(lk(9 * DAY + 3600), 'unknown');   // beyond 7-day walk-back
  assert.strictEqual(lk(1800), 'unknown');             // same day 0 -> nothing strictly before
});
