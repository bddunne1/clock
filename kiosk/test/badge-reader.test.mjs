// Run: node --test kiosk/test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBadgeReader } from '../js/badge-reader.js';

// Deterministic fake clock + timers.
function fakeTime() {
  let t = 0, seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer(fn, ms) { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimer(id) { timers.delete(id); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [id, x];
        if (!next) break;
        timers.delete(next[0]); t = next[1].at; next[1].fn();
      }
      t = end;
    },
  };
}

function setup(opts = {}) {
  const clock = fakeTime();
  const badges = [], keys = [];
  const r = createBadgeReader({ ...opts, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    onBadge: (v) => badges.push(v), onKey: (k) => keys.push(k) });
  const type = (str, gap, enter = false) => {
    for (const c of str) { r.handleKey(c); clock.advance(gap); }
    if (enter) r.handleKey('Enter');
  };
  return { r, clock, badges, keys, type };
}

test('fast burst + Enter -> badge, Enter swallowed', () => {
  const s = setup();
  s.type('0012345678', 8, true);
  s.clock.advance(500);
  assert.deepEqual(s.badges, ['0012345678']);
  assert.deepEqual(s.keys, []);
});

test('fast burst without Enter -> badge after idle timeout', () => {
  const s = setup();
  s.type('A1B2C3D4', 10);
  assert.deepEqual(s.badges, [], 'not before idle');
  s.clock.advance(100);
  assert.deepEqual(s.badges, ['A1B2C3D4']);
  assert.deepEqual(s.keys, []);
});

test('two back-to-back scans without Enter', () => {
  const s = setup();
  s.type('11112222', 5); s.clock.advance(300);
  s.type('33334444', 5); s.clock.advance(300);
  assert.deepEqual(s.badges, ['11112222', '33334444']);
});

test('slow typing -> keypad digits, in order, including Enter', () => {
  const s = setup();
  s.type('1234', 150, true);
  s.clock.advance(500);
  assert.deepEqual(s.badges, []);
  assert.deepEqual(s.keys, ['1', '2', '3', '4', 'Enter']);
});

test('moderate typing at 60 ms gaps is still human', () => {
  const s = setup();
  s.type('987654', 60);
  s.clock.advance(500);
  assert.deepEqual(s.badges, []);
  assert.deepEqual(s.keys, ['9', '8', '7', '6', '5', '4']);
});

test('short fast burst (< minLength) -> keys', () => {
  const s = setup();
  s.type('12', 10); s.clock.advance(500);
  assert.deepEqual(s.badges, []);
  assert.deepEqual(s.keys, ['1', '2']);
});

test('human key then Enter quickly -> key then Enter, not a badge', () => {
  const s = setup();
  s.r.handleKey('5'); s.clock.advance(10); s.r.handleKey('Enter');
  s.clock.advance(500);
  assert.deepEqual(s.keys, ['5', 'Enter']);
});

test('named keys flush pending chars first and pass through', () => {
  const s = setup();
  s.r.handleKey('7'); s.clock.advance(5); s.r.handleKey('Backspace');
  assert.deepEqual(s.keys, ['7', 'Backspace']);
});

test('lone key released within interKeyMs', () => {
  const s = setup();
  s.r.handleKey('3');
  s.clock.advance(49); assert.deepEqual(s.keys, []);
  s.clock.advance(1); assert.deepEqual(s.keys, ['3']);
});

test('slow typing followed by a scan', () => {
  const s = setup();
  s.type('12', 200);
  s.type('55556666', 6, true);
  assert.deepEqual(s.keys, ['1', '2']);
  assert.deepEqual(s.badges, ['55556666']);
});

test('custom timing params', () => {
  const s = setup({ interKeyMs: 30, idleMs: 60, minLength: 6 });
  s.type('12345', 10); s.clock.advance(100);   // too short for minLength 6
  s.type('123456', 40); s.clock.advance(100);  // too slow for interKeyMs 30
  assert.deepEqual(s.badges, []);
  s.type('ABCDEF', 10); s.clock.advance(60);
  assert.deepEqual(s.badges, ['ABCDEF']);
});
