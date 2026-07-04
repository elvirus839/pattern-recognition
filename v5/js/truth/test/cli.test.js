'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { parseArg } = require('../cli.js');

// ─── parseArg: shared CLI flag-value parsing (backtest_truth.js + null_baseline.js) ───
// Regression for the Critical bug: the old file-local `arg()` helpers in both
// CLIs did `hit.split('=')[1]`, which truncates a flag VALUE at its OWN first
// '=' (e.g. `'--x=a=b'.split('=')` -> `['--x', 'a', 'b']`, so `[1]` is only
// `'a'`, silently dropping `=b`). `parseArg` must instead split only on the
// FIRST '=' (the one between `--name` and its value).

test('parseArg returns the default when the flag is absent', () => {
  assert.strictEqual(parseArg(['node', 'script.js'], 'engine', 'v6f'), 'v6f');
});

test('parseArg extracts a simple flag value', () => {
  assert.strictEqual(parseArg(['--foo=bar'], 'foo', null), 'bar');
});

test('parseArg round-trips a value containing "=" intact (the truncation bug)', () => {
  assert.strictEqual(parseArg(['--x=a=b'], 'x', null), 'a=b');
});

test('parseArg round-trips a value containing "?" and "&" intact (strategy engine query strings)', () => {
  const argv = ['--engine=strategy:ema_trend?stopatr=2&gate=trend'];
  assert.strictEqual(parseArg(argv, 'engine', null), 'strategy:ema_trend?stopatr=2&gate=trend');
});

test('parseArg only matches the exact "--name=" prefix, not a longer flag name', () => {
  // Guards against `--name` accidentally matching `--namefoo=...`.
  const argv = ['--enginefoo=nope', '--engine=v6f'];
  assert.strictEqual(parseArg(argv, 'engine', null), 'v6f');
});

test('parseArg picks the first matching occurrence when the flag is repeated', () => {
  const argv = ['--tf=H1', '--tf=M5'];
  assert.strictEqual(parseArg(argv, 'tf', null), 'H1');
});
