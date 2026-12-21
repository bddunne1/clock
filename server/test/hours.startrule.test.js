// Start-of-day rule (API "Start-of-day rule", 2026-12-16; grace band paid as punched per user correction):
// rule 0 moves the paid clock-in of the day's first entry. 2026-12-18: late band → O + W (8:31–8:40 → 8:40), no penalty. Pure lib + settings validation. TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, hoursOnDate, payRules, applyPayRules } from '../src/lib/hours.js';
import { defaultSettings, validatePatch } from '../src/lib/settings.js';

const RULES = payRules(defaultSettings()); // E 8:00, G 10, O 8:30, W 10; close 17:00 / Fri 14:30
const L = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();
let nextId = 1;
const E = (a, b) => ({ id: nextId++, clock_in: a, clock_out: b });
// Mon Nov 30 2026: [h, m, s] → ISO
const M = (h, m, s = 0) => L(2026, 11, 30, h, m, s);
const day = (entries, date = '2026-11-30', rules = RULES) => {
  const s = summarize({ entries, start: date, end: date, rules });
  return { ...s.weeks[0].days[0], paidIn: s.paidIn, paidOut: s.paidOut };
};

test('defaults: rule on, 8:00 / 10 / 8:30 / 10; no late_penalty_minutes', () => {
  const s = defaultSettings();
  assert.deepEqual(
    [s.start_rule_enabled, s.early_start_time, s.early_start_grace_minutes, s.open_time, s.late_window_minutes],
    [true, '08:00', 10, '08:30', 10],
  );
  assert.equal(Object.hasOwn(s, 'late_penalty_minutes'), false);
  assert.equal(Object.hasOwn(payRules(s), 'late_penalty_minutes'), false);
});

test('every band boundary with the defaults (first entry, out at 12:00)', () => {
  // [punched h, m, s] → [paid h, m] | null (unchanged), kind
  const cases = [
    [[7, 45, 0], [8, 0], 'early'],
    [[7, 59, 59], [8, 0], 'early'],
    [[8, 0, 0], null],
    [[8, 0, 30], null], // grace band keeps the seconds
    [[8, 7, 0], null], // 8:07 pays from 8:07 (never rounded back to 8:00)
    [[8, 10, 0], null],
    [[8, 10, 59], null],
    [[8, 11, 0], [8, 30], 'open'],
    [[8, 20, 0], [8, 30], 'open'],
    [[8, 30, 0], null], // exactly open: paid = punched
    [[8, 30, 59], [8, 30], 'open'], // minute-truncated: counts as 8:30
    [[8, 31, 0], [8, 40], 'late'], // late band: rounded to the end of the window (O + W)
    [[8, 31, 30], [8, 40], 'late'],
    [[8, 35, 0], [8, 40], 'late'],
    [[8, 40, 0], null], // exactly O + W: paid = punched
    [[8, 40, 30], [8, 40], 'late'], // minute-truncated: counts as 8:40
    [[8, 40, 59], [8, 40], 'late'],
    [[8, 41, 0], null], // after the window: as punched
    [[8, 41, 30], null],
    [[9, 0, 0], null],
  ];
  for (const [p, paid, kind] of cases) {
    const e = E(M(...p), M(12, 0));
    const d = day([e]);
    const label = p.join(':');
    if (!paid) {
      assert.equal(d.clock_in_rounded, null, label);
      assert.equal(d.paidIn.get(e), e.clock_in, label);
      assert.equal(d.hours, d.punched_hours, label);
    } else {
      assert.deepEqual(d.clock_in_rounded, { entry_id: e.id, from: e.clock_in, to: M(...paid), kind }, label);
      assert.equal(d.paidIn.get(e), M(...paid), label);
      const ms = Date.parse(M(12, 0)) - Date.parse(M(...paid));
      assert.equal(d.hours, Math.round(ms / 36_000) / 100, label);
    }
  }
});

test('only the first entry of a day changes; later entries (back from lunch at 8:35) do not', () => {
  const a = E(M(7, 50), M(8, 20)), b = E(M(8, 35), M(12, 0));
  const d = day([b, a]); // order of input does not matter: earliest clock-in is first
  assert.deepEqual(d.clock_in_rounded, { entry_id: a.id, from: a.clock_in, to: M(8, 0), kind: 'early' });
  assert.equal(d.paidIn.get(b), b.clock_in);
  assert.equal(d.hours, 3.75); // 8:00–8:20 + 8:35–12:00
  // Each local day has its own first entry.
  const tue = E(L(2026, 12, 1, 8, 35), L(2026, 12, 1, 12, 0));
  const s = summarize({ entries: [a, b, tue], start: '2026-11-30', end: '2026-12-01', rules: RULES });
  assert.equal(s.weeks[0].days[1].clock_in_rounded.to, L(2026, 12, 1, 8, 40));
  assert.equal(s.weeks[0].days[1].hours, 3.33);
});

test('switch off (or rules without the start keys) = no change', () => {
  const e = E(M(7, 30), M(12, 0));
  for (const rules of [{ ...RULES, start_rule_enabled: false }, { ...RULES, start_rule_enabled: undefined }]) {
    const d = day([e], '2026-11-30', rules);
    assert.deepEqual([d.clock_in_rounded, d.paidIn.get(e), d.hours], [null, e.clock_in, 4.5]);
  }
  assert.equal(applyPayRules([e], null).started.size, 0); // raw hours
});

test('W = 0: no late band (paid as punched); 8:30:30 still → 8:30; custom W = 15 → 8:45', () => {
  const rules = { ...RULES, late_window_minutes: 0 };
  assert.equal(day([E(M(8, 31), M(12, 0))], '2026-11-30', rules).clock_in_rounded, null);
  assert.equal(day([E(M(8, 35), M(12, 0))], '2026-11-30', rules).clock_in_rounded, null);
  assert.equal(day([E(M(8, 30, 30), M(12, 0))], '2026-11-30', rules).clock_in_rounded.to, M(8, 30));
  for (const t of [[8, 35, 20], [8, 31, 0], [8, 40, 59]]) { // seconds kept
    const e = E(M(...t), M(12, 0));
    const d = day([e], '2026-11-30', rules);
    assert.deepEqual([d.clock_in_rounded, d.paidIn.get(e), d.hours], [null, e.clock_in, d.punched_hours], t.join(':'));
  }
  assert.equal(day([E(M(8, 20), M(12, 0))], '2026-11-30', rules).clock_in_rounded.kind, 'open'); // other bands unaffected
  assert.equal(day([E(M(7, 45), M(12, 0))], '2026-11-30', rules).clock_in_rounded.kind, 'early');
  // Custom W = 15: 8:31 → 8:45, 8:44:59 → 8:45, 8:45 as punched, 8:46 as punched
  const w15 = { ...RULES, late_window_minutes: 15 };
  for (const t of [[8, 31, 0], [8, 40, 0], [8, 44, 59]]) {
    assert.deepEqual(day([E(M(...t), M(12, 0))], '2026-11-30', w15).clock_in_rounded?.to, M(8, 45), t.join(':'));
  }
  assert.equal(day([E(M(8, 45), M(12, 0))], '2026-11-30', w15).clock_in_rounded, null);
  assert.equal(day([E(M(8, 46), M(12, 0))], '2026-11-30', w15).clock_in_rounded, null);
  // A rules object from an old install that still carries late_penalty_minutes: ignored
  assert.equal(day([E(M(8, 35), M(12, 0))], '2026-11-30', { ...RULES, late_penalty_minutes: 30 }).clock_in_rounded.to, M(8, 40));
});

test('paid clock-in is clamped to the clock-out (entry counts 0); open first entry gets a display time only', () => {
  let e = E(M(8, 35), M(8, 38)); // late → 8:40, capped at the 8:38 clock-out, kind kept
  let d = day([e]);
  assert.deepEqual([d.clock_in_rounded.to, d.clock_in_rounded.kind, d.hours], [M(8, 38), 'late', 0]);
  e = E(M(8, 35, 10), M(8, 40, 30)); // cap only applies when the target is after the clock-out
  d = day([e]);
  assert.deepEqual([d.clock_in_rounded.to, d.hours], [M(8, 40), 0.01]);
  e = E(M(7, 30), M(7, 50));
  d = day([e]);
  assert.deepEqual([d.clock_in_rounded.to, d.clock_in_rounded.kind, d.hours, d.punched_hours], [M(7, 50), 'early', 0, 0.33]);
  // A later entry still counts normally
  assert.equal(day([e, E(M(9, 0), M(12, 0))]).hours, 3);
  const open = E(M(8, 35), null);
  d = day([open]);
  assert.deepEqual([d.clock_in_rounded.to, d.hours, d.paidIn.get(open), d.paidOut.has(open)], [M(8, 40), 0, M(8, 40), false]);
});

test('interplay with end-of-day rounding and lunch', () => {
  // 8:35 → 8:40; 17:12 paid as punched (2026-12-18); 8h32m > 6 h, no break → − 30 = 8h02m
  let d = day([E(M(8, 35), M(17, 12))]);
  assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes, d.clock_out_rounded], [8.03, 8.62, 30, null]);
  // 7:45 → 8:00; 16:55 → 16:50 (grace) = 8h50m − 30 = 8h20m
  d = day([E(M(7, 45), M(16, 55))]);
  assert.deepEqual([d.hours, d.clock_in_rounded.kind, d.clock_out_rounded.to], [8.33, 'early', M(16, 50)]);
  // Lunch gaps use punched times: 8:40–12:00, 12:10–17:00 → 3h20m + 4h50m = 8h10m, 10 min break → − 20
  d = day([E(M(8, 35), M(12, 0)), E(M(12, 10), M(17, 0))]);
  assert.deepEqual([d.hours, d.lunch_deducted_minutes], [7.83, 20]);
  // Rule 0 runs before the lunch threshold: 7:00–13:05 is 6h05m punched but 5h05m paid → no lunch
  d = day([E(M(7, 0), M(13, 5))]);
  assert.deepEqual([d.hours, d.lunch_deducted_minutes], [5.08, 0]);
  // Rule 1 never rounds below the PAID clock-in: close 08:38, 8:35–8:39 → in clamped to 8:39, out stays 8:39
  const e = E(M(8, 35), M(8, 39));
  d = day([e], '2026-11-30', { ...RULES, close_time: '08:38', close_grace_minutes: 0 });
  assert.deepEqual([d.hours, d.clock_out_rounded, d.paidOut.get(e), d.clock_in_rounded.to], [0, null, e.clock_out, M(8, 39)]);
});

test('same rule on Fridays and on DST days; hoursOnDate (kiosk) uses it', () => {
  const fri = E(L(2026, 12, 4, 7, 30), L(2026, 12, 4, 14, 26)); // → 8:00–14:20 = 6h20, ≤ 7 h: no Friday lunch
  assert.equal(day([fri], '2026-12-04').hours, 6.33);
  const dst = E(L(2026, 3, 8, 7, 45), L(2026, 3, 8, 12, 0)); // spring-forward Sunday
  assert.equal(day([dst], '2026-03-08').clock_in_rounded.to, L(2026, 3, 8, 8, 0));
  assert.equal(hoursOnDate([E(M(8, 35), M(12, 0))], '2026-11-30', RULES), 3.33);
  assert.equal(hoursOnDate([E(M(8, 35), M(12, 0))], '2026-11-30', null), 3.42);
});

test('settings validation: switch, times, minutes', () => {
  const cur = defaultSettings();
  const bad = (patch, field) => {
    const r = validatePatch(patch, cur);
    assert.deepEqual([r.ok, r.field], [false, field], JSON.stringify(patch));
  };
  for (const v of ['true', 1, null]) bad({ start_rule_enabled: v }, 'start_rule_enabled');
  for (const k of ['early_start_time', 'open_time']) for (const v of ['8:00', '08:00 ', '24:00', 800]) bad({ [k]: v }, k);
  for (const k of ['early_start_grace_minutes', 'late_window_minutes']) {
    for (const v of [-1, 121, 1.5, '', 'x']) bad({ [k]: v }, k);
  }
  for (const v of [10, 0, '10']) bad({ late_penalty_minutes: v }, 'late_penalty_minutes'); // removed setting
  bad({ late_window_minutes: 5, late_penalty_minutes: 10 }, 'late_penalty_minutes');
  const ok = validatePatch({ start_rule_enabled: false, late_window_minutes: '0', early_start_grace_minutes: 0 }, cur);
  assert.deepEqual(ok, { ok: true, values: { start_rule_enabled: false, late_window_minutes: 0, early_start_grace_minutes: 0 } });
});

test('settings cross-check E + G < O on merged values; field = first of E, G, O in the body', () => {
  const cur = defaultSettings();
  const check = (patch, current = cur) => {
    const r = validatePatch(patch, current);
    return r.ok ? 'ok' : r.field;
  };
  assert.equal(check({ open_time: '08:10' }), 'open_time'); // 8:00 + 10 = 8:10, not < 8:10
  assert.equal(check({ open_time: '08:11' }), 'ok');
  assert.equal(check({ early_start_grace_minutes: 30 }), 'early_start_grace_minutes');
  assert.equal(check({ early_start_grace_minutes: 29 }), 'ok');
  assert.equal(check({ early_start_time: '08:30' }), 'early_start_time');
  assert.equal(check({ open_time: '07:00', early_start_time: '08:00' }), 'early_start_time'); // list order, not body order
  assert.equal(check({ open_time: '07:00', early_start_grace_minutes: 5 }), 'early_start_grace_minutes');
  assert.equal(check({ early_start_time: '07:00', open_time: '07:30', early_start_grace_minutes: 29 }), 'ok');
  assert.equal(check({ early_start_time: '07:00', open_time: '07:30', early_start_grace_minutes: 30 }), 'early_start_time');
  // Unrelated keys never trip the cross-check; individual errors come first.
  assert.equal(check({ late_window_minutes: 5 }), 'ok');
  assert.equal(check({ open_time: '7:00' }), 'open_time');
});
