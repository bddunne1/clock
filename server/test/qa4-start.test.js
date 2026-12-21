// QA round 4 — start-of-day rule (API "Start-of-day rule", 2026-12-16), black-box through the real server:
// every band boundary via timesheet + timesheet.xlsx + kiosk hours_today, first-entry-only semantics,
// interplay with end-of-day rounding/lunch, caps, open entries, edits, settings validation/cross-check/audit.
// 2026-12-18 (backend, rule change): late band now → O + W (8:31–8:40 → 8:40); late_penalty_minutes removed.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

const KEYS = ['start_rule_enabled', 'early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes'];
const DEFAULTS = [true, '08:00', 10, '08:30', 10];
const HOUR = 3600e3;
const r2 = (x) => Math.round(x * 100) / 100;

async function boot(at = local(2026, 12, 20, 9, 0)) {
  const srv = await startServer({ at });
  const s = { srv, c: await setupAdmin(srv) };
  s.emp = async (first, last, extra = {}) => (await s.c.post('/api/admin/employees', { first_name: first, last_name: last, ...extra })).data.employee;
  s.entry = (employee_id, a, b) => s.c.post('/api/admin/entries', { employee_id, clock_in: Array.isArray(a) ? iso(...a) : a, clock_out: b ? (Array.isArray(b) ? iso(...b) : b) : null, reason: 'qa' });
  s.set = (body) => s.c.patch('/api/admin/settings', body);
  s.ts = async (start, end, id) => (await s.c.get(`/api/admin/reports/timesheet?start=${start}&end=${end}${id ? `&employee_id=${id}` : ''}`)).data;
  s.day = async (id, date) => {
    const t = await s.ts(date, date, id);
    const e = t.employees[0];
    return { e, d: e.weeks.flatMap((w) => w.days).find((x) => x.date === date), t };
  };
  s.sheet = async (start, end) => {
    const x = readXlsx((await s.c.get(`/api/admin/export/timesheet.xlsx?start=${start}&end=${end}`)).data);
    const out = { head: rowValues(x.cells, 4) };
    for (let r = 5; x.cells.has(`A${r}`); r++) out[x.cells.get(`A${r}`).v] = rowValues(x.cells, r);
    return out;
  };
  return s;
}
const hms = (t) => t.split(':').map(Number);
const err = (r) => `${r.status} ${r.data.error || ''}:${r.data.field || ''}`;

// Defaults: [punch h:m:s, expected paid clock-in h:m:s | null (= as punched), kind]
const BANDS = [
  ['07:00:00', '08:00:00', 'early'], ['07:59:59', '08:00:00', 'early'],
  ['08:00:00', null], ['08:00:30', null], ['08:07:00', null], ['08:10:00', null], ['08:10:59', null],
  ['08:11:00', '08:30:00', 'open'], ['08:20:00', '08:30:00', 'open'], ['08:29:59', '08:30:00', 'open'],
  ['08:30:00', null], ['08:30:59', '08:30:00', 'open'],
  ['08:31:00', '08:40:00', 'late'], ['08:35:00', '08:40:00', 'late'], ['08:35:30', '08:40:00', 'late'],
  ['08:40:00', null], ['08:40:30', '08:40:00', 'late'], ['08:40:59', '08:40:00', 'late'],
  ['08:41:00', null], ['09:00:00', null],
];

test('qa4 bands with defaults: kiosk hours_today, timesheet, xlsx agree (Mon 12/7, out 12:00)', async () => {
  const s = await boot(local(2026, 12, 7, 6, 0));
  try {
    const emps = [];
    for (let i = 0; i < BANDS.length; i++) emps.push(await s.emp('Q', `Band${String(i).padStart(2, '0')}`, { badge_id: `QAB${i}` }));
    const inOut = [];
    for (let i = 0; i < BANDS.length; i++) { // punch IN in time order
      s.srv.setTime(local(2026, 12, 7, ...hms(BANDS[i][0])));
      const r = await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: `QAB${i}` });
      assert.equal(r.data.action, 'IN', BANDS[i][0]);
      inOut.push(r.data);
    }
    s.srv.setTime(local(2026, 12, 7, 12, 0, 0));
    const outs = [];
    for (let i = 0; i < BANDS.length; i++) outs.push((await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: `QAB${i}` })).data);
    s.srv.setTime(local(2026, 12, 7, 18, 0)); s.c = s.srv.client();
    await s.c.post('/api/admin/login', { username: 'boss', password: 'password123' });
    const sheet = await s.sheet('2026-12-07', '2026-12-07');
    const fails = [];
    for (let i = 0; i < BANDS.length; i++) {
      const [punch, paid, kind] = BANDS[i];
      const pIn = local(2026, 12, 7, ...hms(paid || punch));
      const want = r2((local(2026, 12, 7, 12, 0) - pIn) / HOUR);
      const { e, d } = await s.day(emps[i].id, '2026-12-07');
      const got = {
        kiosk_in: inOut[i].hours_today, kiosk_out: outs[i].hours_today, day: d.hours,
        paid_in: e.entries[0].paid_clock_in, rounded: d.clock_in_rounded, xlsx: sheet[`Band${String(i).padStart(2, '0')}, Q`]?.[1],
      };
      const exp = {
        kiosk_in: 0, kiosk_out: want, day: want, paid_in: pIn.toISOString(),
        rounded: paid ? { entry_id: e.entries[0].id, from: local(2026, 12, 7, ...hms(punch)).toISOString(), to: pIn.toISOString(), kind } : null,
        xlsx: want,
      };
      try { assert.deepEqual(got, exp); } catch { fails.push(`${punch}: got ${JSON.stringify(got)} want ${JSON.stringify(exp)}`); }
    }
    assert.deepEqual(fails, []);
    const t = await s.ts('2026-12-07', '2026-12-07');
    assert.deepEqual(KEYS.map((k) => t.rules[k]), DEFAULTS, 'timesheet rules carry the five keys');
    assert.equal('late_penalty_minutes' in t.rules, false);
  } finally { await s.srv.stop(); }
});

test('qa4 milliseconds: 8:10:59.999 paid as punched, 7:59:59.999 → 8:00, 8:40:59.999 → 8:40', async () => {
  const s = await boot();
  try {
    const cases = [['08:10:59.999', null], ['07:59:59.999', '08:00:00.000'], ['08:40:59.999', '08:40:00.000'], ['08:30:00.001', '08:30:00.000']];
    for (const [i, [t, paid]] of cases.entries()) {
      const E = await s.emp('M', `Ms${i}`);
      const inIso = new Date(`2026-12-08T${t}`).toISOString(); // local (TZ set)
      const r = await s.entry(E.id, inIso, [2026, 12, 8, 12, 0]);
      assert.equal(r.status, 201, JSON.stringify(r.data));
      const { e, d } = await s.day(E.id, '2026-12-08');
      assert.equal(e.entries[0].paid_clock_in, paid ? new Date(`2026-12-08T${paid}`).toISOString() : inIso, t);
      assert.equal(d.clock_in_rounded === null, paid === null, t);
    }
  } finally { await s.srv.stop(); }
});

test('qa4 first clock-in only: lunch return at 8:35 untouched; overnight shift from yesterday is not today\'s first', async () => {
  const s = await boot();
  try {
    const A = await s.emp('A', 'Lunch');
    await s.entry(A.id, [2026, 12, 8, 8, 5], [2026, 12, 8, 8, 20]);
    await s.entry(A.id, [2026, 12, 8, 8, 35], [2026, 12, 8, 12, 0]);
    let { e, d } = await s.day(A.id, '2026-12-08');
    assert.deepEqual(e.entries.map((x) => x.paid_clock_in), e.entries.map((x) => x.clock_in));
    assert.equal(d.clock_in_rounded, null);
    assert.equal(d.hours, r2((15 + 205) / 60));
    // first 8:20 → 8:30 (open), second 8:35 untouched
    const B = await s.emp('B', 'Second');
    await s.entry(B.id, [2026, 12, 8, 8, 20], [2026, 12, 8, 8, 33]);
    await s.entry(B.id, [2026, 12, 8, 8, 35], [2026, 12, 8, 12, 0]);
    ({ e, d } = await s.day(B.id, '2026-12-08'));
    assert.deepEqual(e.entries.map((x) => x.paid_clock_in), [iso(2026, 12, 8, 8, 30), iso(2026, 12, 8, 8, 35)]);
    assert.equal(d.clock_in_rounded.kind, 'open');
    assert.equal(d.hours, r2((3 + 205) / 60));
    // Overnight Sun 22:00 → Mon 02:00, then Mon 8:35: Monday's first clock-in is 8:35 (late)
    const C = await s.emp('C', 'Night');
    await s.entry(C.id, [2026, 12, 6, 22, 0], [2026, 12, 7, 2, 0]);
    await s.entry(C.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 12, 0]);
    ({ e, d } = await s.day(C.id, '2026-12-07'));
    assert.equal(d.clock_in_rounded?.kind, 'late');
    assert.equal(d.hours, r2(2 + 200 / 60)); // 2 h spill from Sunday's shift + 8:40–12:00
    const sun = await s.day(C.id, '2026-12-06');
    assert.equal(sun.d.clock_in_rounded, null, '22:00 is after O + W → as punched');
  } finally { await s.srv.stop(); }
});

test('qa4 every weekday incl. Fri/Sat/Sun and DST days; Friday close interplay', async () => {
  const s = await boot();
  try {
    const A = await s.emp('A', 'Week');
    for (const d of [6, 7, 8, 9, 10, 11, 12]) await s.entry(A.id, [2026, 12, d, 8, 35], [2026, 12, d, 12, 0]);
    const t = await s.ts('2026-12-06', '2026-12-12', A.id);
    assert.deepEqual(t.employees[0].weeks[0].days.map((d) => [d.date, d.hours, d.clock_in_rounded?.kind]),
      [6, 7, 8, 9, 10, 11, 12].map((d) => [`2026-12-${String(d).padStart(2, '0')}`, 3.33, 'late']));
    // Friday with close 14:30: 8:35 → 8:40, out 14:35 paid as punched (2026-12-18) → 5h55 (≤ 7 h: no Friday lunch)
    const F = await s.emp('F', 'Friday');
    await s.entry(F.id, [2026, 12, 11, 8, 35], [2026, 12, 11, 14, 35]);
    const { d } = await s.day(F.id, '2026-12-11');
    assert.deepEqual([d.hours, d.lunch_deducted_minutes, d.clock_in_rounded.kind, d.clock_out_rounded?.to], [5.92, 0, 'late', undefined]);
    // DST start (Sun 2026-03-08) and end (Sun 2026-11-01)
    const D = await s.emp('D', 'Dst');
    await s.entry(D.id, [2026, 3, 8, 8, 35], [2026, 3, 8, 12, 0]);
    await s.entry(D.id, [2026, 11, 1, 7, 30], [2026, 11, 1, 12, 0]);
    assert.deepEqual([(await s.day(D.id, '2026-03-08')).d.hours, (await s.day(D.id, '2026-03-08')).e.entries[0].paid_clock_in], [3.33, iso(2026, 3, 8, 8, 40)]);
    assert.deepEqual([(await s.day(D.id, '2026-11-01')).d.hours, (await s.day(D.id, '2026-11-01')).e.entries[0].paid_clock_in], [4, iso(2026, 11, 1, 8, 0)]);
  } finally { await s.srv.stop(); }
});

test('qa4 interplay with end-of-day rounding and lunch (threshold on paid time, gaps on punched time)', async () => {
  const s = await boot();
  try {
    // 8:35–16:55 → 8:40–16:50 = 8h10 > 6 h, no break → −30 → 7h40
    const A = await s.emp('A', 'Full');
    await s.entry(A.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 16, 55]);
    let { d } = await s.day(A.id, '2026-12-07');
    assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes, d.clock_out_rounded?.to], [r2(7 + 40 / 60), r2(8 + 20 / 60), 30, iso(2026, 12, 7, 16, 50)]);
    // 8:35–12:00, 12:20–17:05: gap 20 punched → deduct 10. Paid 8:40–12:00 + 12:20–17:05 (as punched since
    // 2026-12-18) = 8h05 − 10 = 7h55
    const B = await s.emp('B', 'Split');
    await s.entry(B.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 12, 0]);
    await s.entry(B.id, [2026, 12, 7, 12, 20], [2026, 12, 7, 17, 5]);
    ({ d } = await s.day(B.id, '2026-12-07'));
    assert.deepEqual([d.hours, d.lunch_deducted_minutes], [7.92, 10]);
    // 7:00–14:00 punched 7 h; paid 8:00–14:00 = 6 h, not MORE than 6 → no lunch
    const C = await s.emp('C', 'Thresh');
    await s.entry(C.id, [2026, 12, 7, 7, 0], [2026, 12, 7, 14, 0]);
    ({ d } = await s.day(C.id, '2026-12-07'));
    assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes], [6, 7, 0]);
    // Early 7:30 → 8:00, out 17:20 as punched, gap none → 9h20 − 0.5 = 8h50
    const D = await s.emp('D', 'Early');
    await s.entry(D.id, [2026, 12, 7, 7, 30], [2026, 12, 7, 17, 20]);
    ({ d } = await s.day(D.id, '2026-12-07'));
    assert.deepEqual([d.hours, d.clock_in_rounded.kind, d.lunch_deducted_minutes], [8.83, 'early', 30]);
  } finally { await s.srv.stop(); }
});

test('qa4 paid clock-in capped at clock-out (kind kept); rule 1 never before the paid clock-in', async () => {
  const s = await boot();
  try {
    const A = await s.emp('A', 'Cap');
    await s.entry(A.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 8, 38]); // late → 8:40, capped at 8:38
    await s.entry(A.id, [2026, 12, 7, 9, 0], [2026, 12, 7, 12, 0]);
    let { e, d } = await s.day(A.id, '2026-12-07');
    assert.deepEqual(d.clock_in_rounded, { entry_id: e.entries[0].id, from: iso(2026, 12, 7, 8, 35), to: iso(2026, 12, 7, 8, 38), kind: 'late' });
    assert.equal(d.hours, 3);
    const B = await s.emp('B', 'CapEarly');
    await s.entry(B.id, [2026, 12, 7, 6, 0], [2026, 12, 7, 7, 45]);
    ({ e, d } = await s.day(B.id, '2026-12-07'));
    assert.deepEqual([d.hours, d.clock_in_rounded?.kind, d.clock_in_rounded?.to, e.entries[0].paid_clock_in, e.entries[0].paid_clock_out], [0, 'early', iso(2026, 12, 7, 7, 45), iso(2026, 12, 7, 7, 45), iso(2026, 12, 7, 7, 45)]);
    // Open band, capped: 8:15–8:25 → paid in 8:25, kind open
    const C = await s.emp('C', 'CapOpen');
    await s.entry(C.id, [2026, 12, 7, 8, 15], [2026, 12, 7, 8, 25]);
    ({ d } = await s.day(C.id, '2026-12-07'));
    assert.deepEqual([d.hours, d.clock_in_rounded?.kind, d.clock_in_rounded?.to], [0, 'open', iso(2026, 12, 7, 8, 25)]);
    // Rule 1 vs paid clock-in: close 08:45 grace 10; 8:35–8:42 → paid in 8:40, out in [8:35,8:45) → 8:35 but not before 8:40
    assert.equal((await s.set({ close_time: '08:45' })).status, 200);
    const D = await s.emp('D', 'Close');
    await s.entry(D.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 8, 42]);
    ({ e, d } = await s.day(D.id, '2026-12-07'));
    assert.deepEqual([e.entries[0].paid_clock_in, e.entries[0].paid_clock_out, d.hours], [iso(2026, 12, 7, 8, 40), iso(2026, 12, 7, 8, 40), 0]);
  } finally { await s.srv.stop(); }
});

test('qa4 open first entry: paid_clock_in shown, counts 0; kiosk IN hours_today 0', async () => {
  const s = await boot(local(2026, 12, 7, 8, 0));
  try {
    const A = await s.emp('A', 'Open', { badge_id: 'QAOPEN' });
    s.srv.setTime(local(2026, 12, 7, 8, 35, 20));
    const r = await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'QAOPEN' });
    assert.deepEqual([r.data.action, r.data.hours_today], ['IN', 0]);
    s.srv.setTime(local(2026, 12, 7, 10, 0));
    const { e, d } = await s.day(A.id, '2026-12-07');
    assert.deepEqual([e.entries[0].paid_clock_in, e.entries[0].paid_clock_out, d.hours, e.open_entries, d.clock_in_rounded?.kind],
      [iso(2026, 12, 7, 8, 40), null, 0, 1, 'late']);
    s.srv.setTime(local(2026, 12, 7, 12, 0));
    const o = await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'QAOPEN' });
    assert.deepEqual([o.data.action, o.data.hours_today], ['OUT', r2(200 / 60)]); // 8:40–12:00
    // back from lunch 12:30 (IN): hours_today still 3h20; out 16:55 → 16:50; worked 3h20 + 4h20 > 6 h, gap 30 → no deduction
    s.srv.setTime(local(2026, 12, 7, 12, 30));
    assert.equal((await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'QAOPEN' })).data.hours_today, r2(200 / 60));
    s.srv.setTime(local(2026, 12, 7, 16, 55));
    assert.equal((await s.srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'QAOPEN' })).data.hours_today, r2(200 / 60 + 4 + 20 / 60));
  } finally { await s.srv.stop(); }
});

test('qa4 edits: a different entry becoming first is re-evaluated (patch, delete, create)', async () => {
  const s = await boot();
  try {
    const A = await s.emp('A', 'Edit');
    const a = (await s.entry(A.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 10, 0])).data.entry;
    const b = (await s.entry(A.id, [2026, 12, 7, 10, 30], [2026, 12, 7, 12, 0])).data.entry;
    const look = async () => { const { e, d } = await s.day(A.id, '2026-12-07'); return [d.clock_in_rounded?.entry_id ?? null, d.clock_in_rounded?.kind ?? null, d.hours]; };
    assert.deepEqual(await look(), [a.id, 'late', r2(80 / 60 + 1.5)]); // a 8:40–10:00
    assert.equal((await s.c.patch(`/api/admin/entries/${b.id}`, { clock_in: iso(2026, 12, 7, 7, 50), clock_out: iso(2026, 12, 7, 8, 20), reason: 'qa' })).status, 200);
    assert.deepEqual(await look(), [b.id, 'early', r2(20 / 60 + 85 / 60)]); // b 8:00–8:20, a as punched 8:35–10:00
    assert.equal((await s.c.del(`/api/admin/entries/${b.id}`, { reason: 'qa' })).status, 204);
    assert.deepEqual(await look(), [a.id, 'late', r2(80 / 60)]);
    assert.equal((await s.c.patch(`/api/admin/entries/${a.id}`, { clock_in: iso(2026, 12, 7, 8, 5), reason: 'qa' })).status, 200);
    assert.deepEqual(await look(), [null, null, r2(115 / 60)]);
    const c = (await s.entry(A.id, [2026, 12, 7, 6, 30], [2026, 12, 7, 7, 0])).data.entry; // new earliest → capped 0
    assert.deepEqual(await look(), [c.id, 'early', r2(115 / 60)]);
    // moving an entry to the previous day makes it that day's first
    assert.equal((await s.c.patch(`/api/admin/entries/${c.id}`, { clock_in: iso(2026, 12, 6, 8, 12), clock_out: iso(2026, 12, 6, 9, 0), reason: 'qa' })).status, 200);
    assert.deepEqual([(await s.day(A.id, '2026-12-06')).d.clock_in_rounded?.kind, (await s.day(A.id, '2026-12-06')).d.hours], ['open', 0.5]);
  } finally { await s.srv.stop(); }
});

test('qa4 settings: defaults with no stored rows; validation of all five keys (+ removed late_penalty_minutes); nothing saved on error', async () => {
  const s = await boot();
  try {
    let st = (await s.c.get('/api/admin/settings')).data.settings;
    assert.deepEqual(KEYS.map((k) => st[k]), DEFAULTS);
    const del = s.srv.ctx.db.prepare('DELETE FROM settings WHERE key = ?');
    for (const k of KEYS) del.run(k);
    st = (await s.c.get('/api/admin/settings')).data.settings;
    assert.deepEqual(KEYS.map((k) => st[k]), DEFAULTS, 'defaults fill in when rows are missing');
    const A = await s.emp('A', 'Rows');
    await s.entry(A.id, [2026, 12, 7, 8, 35], [2026, 12, 7, 12, 0]);
    assert.equal((await s.day(A.id, '2026-12-07')).d.hours, 3.33);
    // PATCH one key with no stored rows: cross-check uses defaults for the rest
    assert.equal(err(await s.set({ early_start_time: '08:20' })), '400 INVALID_SETTING:early_start_time');
    assert.equal(err(await s.set({ late_window_minutes: 15 })), '200 :');
    const auditBefore = (await s.c.get('/api/admin/audit?entity=settings&limit=500')).data.total;
    const bad = {
      start_rule_enabled: ['true', 1, 0, null, 'yes', [], {}],
      early_start_time: ['8:00', '08:00:00', '24:00', '08:60', '0800', 800, null, '', ' 08:00', '08:00 ', '25:00', '-1:00', '08.00'],
      open_time: ['8:30', '24:00', '08:61', 830, null, '', 'noon'],
      early_start_grace_minutes: [-1, 121, 1.5, '1.5', null, true, 'x', 1e9, ''],
      late_window_minutes: [-1, 121, 2.5, '-1', null, false],
      late_penalty_minutes: [0, 10, 120, '10', -1, null], // removed 2026-12-18: any value → 400
    };
    const fails = [];
    for (const [k, vals] of Object.entries(bad)) {
      for (const v of vals) {
        const r = await s.set({ [k]: v });
        if (err(r) !== `400 INVALID_SETTING:${k}`) fails.push(`${k}=${JSON.stringify(v)} → ${err(r)}`);
      }
    }
    assert.deepEqual(fails, []);
    assert.equal((await s.c.get('/api/admin/audit?entity=settings&limit=500')).data.total, auditBefore, 'no audit on rejected PATCH');
    // Numeric strings are coerced (same convention as other int settings) and the cross-check sees numbers
    assert.equal(err(await s.set({ early_start_grace_minutes: '30' })), '400 INVALID_SETTING:early_start_grace_minutes');
    assert.equal(err(await s.set({ early_start_grace_minutes: '29' })), '200 :');
    assert.equal((await s.c.get('/api/admin/settings')).data.settings.early_start_grace_minutes, 29);
    assert.equal(err(await s.set({ early_start_grace_minutes: 10 })), '200 :');
    // Valid edges
    for (const body of [{ late_window_minutes: 0 }, { late_window_minutes: 120 },
      { early_start_grace_minutes: 0 }, { early_start_grace_minutes: 29 }, { open_time: '23:59', early_start_time: '00:00', early_start_grace_minutes: 120 },
      { start_rule_enabled: false }, { start_rule_enabled: true }]) {
      assert.equal(err(await s.set(body)), '200 :', JSON.stringify(body));
    }
    st = (await s.c.get('/api/admin/settings')).data.settings;
    assert.deepEqual(KEYS.map((k) => st[k]), [true, '00:00', 120, '23:59', 120]);
  } finally { await s.srv.stop(); }
});

test('qa4 cross-check E + G < O: boundaries, error field order, merged values, rejected even when switched off', async () => {
  const s = await boot();
  try {
    const cases = [
      [{ early_start_time: '08:20' }, 'early_start_time'], // 8:30 = O → reject
      [{ early_start_time: '08:19' }, null],
      [{ early_start_time: '08:00' }, null],
      [{ early_start_grace_minutes: 30 }, 'early_start_grace_minutes'],
      [{ early_start_grace_minutes: 29 }, null],
      [{ early_start_grace_minutes: 10 }, null],
      [{ open_time: '08:10' }, 'open_time'],
      [{ open_time: '08:11' }, null],
      [{ open_time: '08:30' }, null],
      [{ open_time: '07:00', early_start_time: '06:00' }, null], // merged: both change together
      [{ open_time: '08:30', early_start_time: '08:00' }, null],
      [{ open_time: '08:00', early_start_grace_minutes: 5 }, 'early_start_grace_minutes'], // body order O then G → first in list = G
      [{ open_time: '08:00', early_start_grace_minutes: 5, early_start_time: '07:00' }, null],
      [{ open_time: '08:00', early_start_time: '07:59' }, 'early_start_time'],
      [{ early_start_time: '23:50', early_start_grace_minutes: 20, open_time: '23:59' }, 'early_start_time'], // past midnight
      [{ start_rule_enabled: false, open_time: '07:00' }, 'open_time'],
      [{ late_window_minutes: 120, open_time: '08:30' }, null],
      [{ early_start_time: '08:00', early_start_grace_minutes: 10, open_time: '08:30', start_rule_enabled: true }, null],
    ];
    const fails = [];
    for (const [body, field] of cases) {
      const r = await s.set(body);
      const exp = field ? `400 INVALID_SETTING:${field}` : '200 :';
      if (err(r) !== exp) fails.push(`${JSON.stringify(body)} → ${err(r)} want ${exp}`);
    }
    assert.deepEqual(fails, []);
    const st = (await s.c.get('/api/admin/settings')).data.settings;
    assert.deepEqual(KEYS.map((k) => st[k]), [true, '08:00', 10, '08:30', 120]);
    // An invalid type in the same body wins over the cross-check (the field names the bad key)
    assert.equal(err(await s.set({ early_start_time: '08:25', open_time: 'x' })), '400 INVALID_SETTING:open_time');
  } finally { await s.srv.stop(); }
});

test('qa4 switch off, W = 0, removed P rejected, custom values; audit rows; reports recompute at request time', async () => {
  const s = await boot();
  try {
    const A = await s.emp('A', 'Cfg');
    const times = [[7, 0], [8, 10, 59], [8, 20], [8, 31], [8, 35], [8, 40, 59], [9, 0], [9, 15], [9, 16]];
    times.forEach((t, i) => i); // days 2026-12-01.. (one first entry per day)
    for (const [i, t] of times.entries()) await s.entry(A.id, [2026, 12, i + 1, ...t], [2026, 12, i + 1, 12, 0]);
    const paidIns = async () => {
      const t = await s.ts('2026-12-01', `2026-12-${String(times.length).padStart(2, '0')}`, A.id);
      return t.employees[0].entries.map((e) => {
        const p = new Date(e.paid_clock_in);
        return e.paid_clock_in === e.clock_in ? '=' : `${p.getHours()}:${String(p.getMinutes()).padStart(2, '0')}:${String(p.getSeconds()).padStart(2, '0')}`;
      });
    };
    assert.deepEqual(await paidIns(), ['8:00:00', '=', '8:30:00', '8:40:00', '8:40:00', '8:40:00', '=', '=', '=']);
    assert.equal((await s.set({ start_rule_enabled: false })).status, 200);
    assert.deepEqual(await paidIns(), Array(times.length).fill('='));
    let t = await s.ts('2026-12-01', '2026-12-09', A.id);
    assert.ok(t.employees[0].weeks.flatMap((w) => w.days).every((d) => d.clock_in_rounded === null));
    assert.equal(t.rules.start_rule_enabled, false);
    assert.equal((await s.set({ start_rule_enabled: true, late_window_minutes: 0 })).status, 200);
    assert.deepEqual(await paidIns(), ['8:00:00', '=', '8:30:00', '=', '=', '=', '=', '=', '=']);
    assert.equal(err(await s.set({ late_window_minutes: 10, late_penalty_minutes: 0 })), '400 INVALID_SETTING:late_penalty_minutes');
    assert.deepEqual(await paidIns(), ['8:00:00', '=', '8:30:00', '=', '=', '=', '=', '=', '=']); // nothing saved: W still 0
    // E 07:30, G 0, O 09:00, W 15 (9:15 = O + W exactly → as punched)
    assert.equal((await s.set({ early_start_time: '07:30', early_start_grace_minutes: 0, open_time: '09:00', late_window_minutes: 15 })).status, 200);
    assert.deepEqual(await paidIns(), ['7:30:00', '9:00:00', '9:00:00', '9:00:00', '9:00:00', '9:00:00', '=', '=', '=']);
    t = await s.ts('2026-12-01', '2026-12-01', A.id);
    assert.deepEqual(KEYS.map((k) => t.rules[k]), [true, '07:30', 0, '09:00', 15]);
    // Audit: one settings.update row per changed PATCH, before/after only the changed keys
    const items = (await s.c.get('/api/admin/audit?entity=settings&limit=10')).data.items;
    assert.equal(items[0].action, 'settings.update');
    assert.deepEqual(items[0].before, { early_start_time: '08:00', early_start_grace_minutes: 10, open_time: '08:30', late_window_minutes: 0 });
    assert.deepEqual(items[0].after, { early_start_time: '07:30', early_start_grace_minutes: 0, open_time: '09:00', late_window_minutes: 15 });
    assert.deepEqual([items[2].before, items[2].after], [{ start_rule_enabled: true }, { start_rule_enabled: false }]); // rejected PATCH: no row
    const n = (await s.c.get('/api/admin/audit?entity=settings&limit=500')).data.total;
    assert.equal((await s.set({ open_time: '09:00' })).status, 200); // unchanged → no audit
    assert.equal((await s.c.get('/api/admin/audit?entity=settings&limit=500')).data.total, n);
  } finally { await s.srv.stop(); }
});
