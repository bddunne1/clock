// End-of-day rule 1 since 2026-12-18 (user): only a last clock-out in [close − grace, close) is rounded
// (→ close − grace); at or after closing it is paid as punched (was capped at close), auto clock-outs too.
// Pure, TZ=America/Chicago. Mon Nov 30 2026 / Fri Dec 4 2026.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, hoursOnDate, payRules } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';

const RULES = payRules(defaultSettings()); // 17:00 / Fri 14:30, grace 10, lunch 30 after 6 h, start rule on
const L = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();
let nextId = 1;
const E = (a, b) => ({ id: nextId++, clock_in: a, clock_out: b });
const day = (entries, date = '2026-11-30', rules = RULES) => {
  const s = summarize({ entries, start: date, end: date, rules });
  return { ...s.weeks[0].days[0], paidOut: s.paidOut };
};
// Monday 12:00 → out (≤ 6 h for out ≤ 18:00: no lunch); Friday 9:00 → out (≤ 7 h for out ≤ 16:00: no Friday lunch)
const mon = (h, m, s = 0) => E(L(2026, 11, 30, 12), L(2026, 11, 30, h, m, s));
const fri = (h, m, s = 0) => E(L(2026, 12, 4, 9), L(2026, 12, 4, h, m, s));

test('at or after closing: paid as punched, no clock_out_rounded (5:00:00, 5:00:30, 5:20)', () => {
  for (const [h, m, s, hours] of [[17, 0, 0, 5], [17, 0, 30, 5.01], [17, 20, 0, 5.33]]) {
    const e = mon(h, m, s);
    const d = day([e]);
    assert.deepEqual([d.hours, d.clock_out_rounded, d.paidOut.get(e)], [hours, null, e.clock_out], `${h}:${m}:${s}`);
  }
});

test('grace window [4:50, 5:00) → 4:50 (4:50, 4:55, 4:59:59); 4:49:59 unchanged', () => {
  for (const [h, m, s] of [[16, 50, 0], [16, 55, 0], [16, 59, 59]]) {
    const e = mon(h, m, s);
    const d = day([e]);
    assert.equal(d.hours, 4.83, `${h}:${m}:${s}`);
    assert.equal(d.paidOut.get(e), L(2026, 11, 30, 16, 50));
    // 4:50:00 itself is already the target → not reported as rounded
    assert.deepEqual(d.clock_out_rounded, m === 50 ? null : { entry_id: e.id, from: e.clock_out, to: L(2026, 11, 30, 16, 50) });
  }
  const e = mon(16, 49, 59);
  assert.deepEqual([day([e]).clock_out_rounded, day([e]).paidOut.get(e)], [null, e.clock_out]);
});

test('Friday: 2:25 → 2:20; 3:10 and 2:30 paid as punched', () => {
  let e = fri(14, 25);
  let d = day([e], '2026-12-04');
  assert.deepEqual([d.hours, d.clock_out_rounded?.to], [5.33, L(2026, 12, 4, 14, 20)]);
  e = fri(15, 10);
  d = day([e], '2026-12-04');
  assert.deepEqual([d.hours, d.clock_out_rounded, d.paidOut.get(e), d.lunch_deducted_minutes], [6.17, null, e.clock_out, 0]);
  assert.deepEqual([day([fri(14, 30)], '2026-12-04').hours, day([fri(14, 30)], '2026-12-04').clock_out_rounded], [5.5, null]);
});

test('auto-closed 23:59 is paid to 23:59 (lunch rule applies to the longer day)', () => {
  const e = { ...E(L(2026, 11, 30, 8), L(2026, 11, 30, 23, 59)), auto_closed: 1, flagged: 1 };
  const d = day([e]);
  assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes, d.clock_out_rounded], [15.48, 15.98, 30, null]);
  assert.equal(d.paidOut.get(e), e.clock_out);
  assert.equal(hoursOnDate([e], '2026-11-30', RULES), 15.48);
});

test('an entry started after closing is paid as punched: 5:10–5:30 = 20 min', () => {
  const e = E(L(2026, 11, 30, 17, 10), L(2026, 11, 30, 17, 30));
  const d = day([e]);
  assert.deepEqual([d.hours, d.clock_out_rounded, d.paidOut.get(e)], [0.33, null, e.clock_out]);
  // Started inside the grace window and left after closing: 16:55–17:05 = 10 min as punched
  assert.equal(day([E(L(2026, 11, 30, 16, 55), L(2026, 11, 30, 17, 5))]).hours, 0.17);
});

test('grace 0 → every clock-out paid as punched', () => {
  const rules = { ...RULES, close_grace_minutes: 0 };
  for (const [h, m] of [[16, 50], [16, 55], [16, 59], [17, 0], [17, 20]]) {
    const e = mon(h, m);
    const d = day([e], '2026-11-30', rules);
    assert.deepEqual([d.clock_out_rounded, d.paidOut.get(e)], [null, e.clock_out], `${h}:${m}`);
  }
  assert.equal(day([E(L(2026, 12, 4, 9), L(2026, 12, 4, 14, 25))], '2026-12-04', rules).hours, 5.42);
});

test('the longer paid time now triggers the lunch deduction (was under the threshold when capped)', () => {
  // 11:00–17:30: capped at 17:00 it was exactly 6 h (no lunch); as punched it is 6h30m > 6 h → − 30 = 6 h
  const d = day([E(L(2026, 11, 30, 11), L(2026, 11, 30, 17, 30))]);
  assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes], [6, 6.5, 30]);
  // With a 20-min break: 9:00–12:00 + 12:20–17:20 = 8 h worked → deduct 10
  const d2 = day([E(L(2026, 11, 30, 9), L(2026, 11, 30, 12)), E(L(2026, 11, 30, 12, 20), L(2026, 11, 30, 17, 20))]);
  assert.deepEqual([d2.hours, d2.lunch_deducted_minutes], [7.83, 10]);
});
