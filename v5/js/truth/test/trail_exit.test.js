'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { simulateExits } = require('../exits.js');
const { parseBracket } = require('../engines.js');

const B = (o, h, l, c, t) => ({ open: o, high: h, low: l, close: c, time: t });
// BUY entry 100, sl 90 (risk 10). trail r=2 => stop ratchets to close-20.
const trade = { dir: 'BUY', entry: 100, sl: 90 };

test('trail: stop never loosens, ratchets on closes, exits on touch', () => {
  const bars = [
    B(100, 105, 95, 104, 1000),  // fill bar: stop 90 untouched; ratchet cand 84 < 90 -> stays 90
    B(104, 125, 103, 124, 1001), // stop 90 untouched; cand 104 -> stop 104
    B(124, 126, 103, 105, 1002), // low 103 <= 104 -> exit at 104 => +0.4R
  ];
  const ex = simulateExits(trade, bars, 0, { maxBars: 80, trail: { r: 2 } });
  assert.strictEqual(ex.outcome, 'trail');
  assert.ok(Math.abs(ex.grossR - 0.4) < 1e-12);
  assert.strictEqual(ex.exitBarIdx, 2);
  assert.strictEqual(ex.legs.length, 1);
  assert.strictEqual(ex.legs[0].frac, 1);
});

test('trail: stop check precedes ratchet (no same-bar lookahead)', () => {
  // Bar 1 both touches old stop 90 AND closes high; must exit at 90, not trail.
  const bars = [
    B(100, 101, 99, 100, 1000),
    B(100, 130, 89, 129, 1001),
  ];
  const ex = simulateExits(trade, bars, 0, { maxBars: 80, trail: { r: 2 } });
  assert.strictEqual(ex.outcome, 'sl');      // never moved
  assert.ok(Math.abs(ex.grossR - (-1)) < 1e-12);
});

test('trail: SELL mirror', () => {
  const t = { dir: 'SELL', entry: 100, sl: 110 };
  const bars = [
    B(100, 101, 80, 81, 1000),   // cand 81+20=101 -> stop 101
    B(81, 102, 79, 100, 1001),   // high 102 >= 101 -> exit 101 => -0.1R
  ];
  const ex = simulateExits(t, bars, 0, { maxBars: 80, trail: { r: 2 } });
  assert.strictEqual(ex.outcome, 'trail');
  assert.ok(Math.abs(ex.grossR - (-0.1)) < 1e-12);
});

test('trail: timeout marks to close; eod when data runs out', () => {
  const bars = [B(100, 105, 95, 104, 1000), B(104, 106, 103, 105, 1001)];
  const to = simulateExits(trade, bars, 0, { maxBars: 2, trail: { r: 2 } });
  assert.strictEqual(to.outcome, 'timeout');
  assert.ok(Math.abs(to.grossR - 0.5) < 1e-12);
  const eod = simulateExits(trade, bars, 0, { maxBars: 80, trail: { r: 2 } });
  assert.strictEqual(eod.outcome, 'eod');
});

test('trail: ladder path untouched when opts.trail absent', () => {
  // NOTE: bar0 deviates from the brief's literal fixture (109/99/105 instead
  // of 111/99/110). The brief's bar0 both hit tp1 AND had low(99) <= entry
  // (100) in the fill bar itself, which is the documented same-bar-retrace
  // ambiguity (see exits.test.js "tp1 then BE stop-out") - that combination
  // deterministically produces 'be_exit' under the pre-existing, unmodified
  // ladder logic, not 'tp3'. Lowering bar0's high below tp1 defers the whole
  // ladder to bar1 (mirrors exits.test.js's "full ladder" fixture), which
  // exercises the intended assertion: ladder path reaches tp3 untouched by
  // the trail feature when opts.trail is absent.
  const bars = [B(100, 109, 99, 105, 1000), B(110, 121, 109, 120, 1001)];
  const t = { dir: 'BUY', entry: 100, sl: 90, tp1: 110, tp2: 115, tp3: 120 };
  const ex = simulateExits(t, bars, 0, { maxBars: 80 });
  assert.strictEqual(ex.outcome, 'tp3');
});

test('parseBracket accepts trail sentinel, still validates ladders', () => {
  assert.strictEqual(parseBracket('trail'), 'trail');
  assert.strictEqual(parseBracket('trail'), parseBracket(parseBracket('trail'))); // idempotent
  assert.deepStrictEqual(parseBracket('2,2,2'), [2, 2, 2]);
  assert.throws(() => parseBracket('2,2'), /bracket/);
});
