// Run: node --test kiosk/test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRepeatGuard, repeatWindowMs, REPEAT_BUFFER_MS, normalizeBadge } from '../js/repeat-guard.js';

function setup(confirmSeconds = 4) {
  let t = 1_000_000;
  const cfg = { confirmSeconds };
  const g = createRepeatGuard({ windowMs: () => repeatWindowMs(cfg.confirmSeconds), now: () => t });
  return { g, cfg, advance: (ms) => { t += ms; } };
}

test('window = max(10 s, confirm time)', () => {
  assert.equal(REPEAT_BUFFER_MS, 10000);
  assert.equal(repeatWindowMs(4), 10000);
  assert.equal(repeatWindowMs(10), 10000);
  assert.equal(repeatWindowMs(15), 15000);
  assert.equal(repeatWindowMs(undefined), 10000);
  assert.equal(repeatWindowMs(0), 10000);
});

test('nothing recorded -> nothing ignored', () => {
  const { g } = setup();
  assert.equal(g.shouldIgnore('12345678'), false);
});

test('same badge within window is ignored (normalized)', () => {
  const { g, advance } = setup();
  g.recordSuccess('12345678');
  assert.equal(g.shouldIgnore('12345678'), true);
  advance(1000);
  assert.equal(g.shouldIgnore(' 12345678 '), true, 'trimmed value matches');
  advance(8999); // 9999 ms after success
  assert.equal(g.shouldIgnore('12345678'), true);
});

test('same badge after window is allowed', () => {
  const { g, advance } = setup();
  g.recordSuccess('12345678');
  advance(10000);
  assert.equal(g.shouldIgnore('12345678'), false);
  advance(10000);
  assert.equal(g.shouldIgnore('12345678'), false);
});

test('different badge within window is allowed', () => {
  const { g, advance } = setup();
  g.recordSuccess('12345678');
  advance(500);
  assert.equal(g.shouldIgnore('87654321'), false);
  assert.equal(g.shouldIgnore(''), false);
});

test('a new success moves the window to the new badge', () => {
  const { g, advance } = setup();
  g.recordSuccess('11111111');
  advance(2000);
  g.recordSuccess('22222222');
  assert.equal(g.shouldIgnore('22222222'), true);
  assert.equal(g.shouldIgnore('11111111'), false, 'next person in line punched; first badge works again');
});

test('window respects confirmSeconds > 10 (read at check time)', () => {
  const { g, cfg, advance } = setup(15);
  g.recordSuccess('12345678');
  advance(12000);
  assert.equal(g.shouldIgnore('12345678'), true, '12 s < 15 s confirm time');
  advance(3000);
  assert.equal(g.shouldIgnore('12345678'), false, '15 s reached');
  g.recordSuccess('12345678');
  cfg.confirmSeconds = 4; // status poll lowered it
  advance(11000);
  assert.equal(g.shouldIgnore('12345678'), false, 'falls back to 10 s');
});

test('TOO_SOON inside window keeps the confirmation; outside window it does not', () => {
  const { g, advance } = setup();
  g.recordSuccess('12345678');
  advance(800);
  assert.equal(g.keepConfirmation('12345678', 'TOO_SOON'), true);
  assert.equal(g.keepConfirmation('12345678 ', 'TOO_SOON'), true);
  assert.equal(g.keepConfirmation('87654321', 'TOO_SOON'), false, 'other badge');
  assert.equal(g.keepConfirmation('12345678', 'UNKNOWN_BADGE'), false, 'other errors still show');
  assert.equal(g.keepConfirmation('12345678', 'SERVER_ERROR'), false);
  advance(20000);
  assert.equal(g.keepConfirmation('12345678', 'TOO_SOON'), false, 'deliberate re-swipe 20 s later shows the countdown');
});

test('reset clears; clock going backwards does not ignore forever', () => {
  const { g, advance } = setup();
  g.recordSuccess('12345678');
  g.reset();
  assert.equal(g.shouldIgnore('12345678'), false);
  g.recordSuccess('12345678');
  advance(-5000);
  assert.equal(g.shouldIgnore('12345678'), false);
  assert.equal(normalizeBadge(null), '');
});
