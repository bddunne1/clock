// In-memory mock of docs/API.md admin endpoints, for Playwright UI tests without the backend.
// Not a reference implementation: timesheet math is simplified (no midnight split; pay rules roughly per docs/API.md).

const pad = (n) => String(n).padStart(2, '0');
const ds = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }; const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
const at = (day, hh, mm) => { const d = pd(day); d.setHours(hh, mm, 0, 0); return d.toISOString(); };
const r2 = (n) => Math.round(n * 100) / 100; const err = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } }); import { createPto } from './mock-pto.mjs'; import { createVacation } from './mock-vacation.mjs'; import { START_DEFAULTS, START_KEYS, validateStart, startOfDay } from './mock-start.mjs';

export function createMock({ needsSetup = false, loggedIn = true, now = Date.now(), today = ds(new Date(now)), otEnabled = false } = {}) {
  const shift = new Date(now) - Date.now(), clock = (ms = 0) => new Date(Date.now() + shift + ms); // `now`: fake start, keeps ticking
  const S = {
    needsSetup, loggedIn, me: { id: 1, username: 'manager' },
    admins: [
      { id: 1, username: 'manager', created_at: '2026-11-01T15:00:00.000Z', last_login_at: clock().toISOString() },
      { id: 2, username: 'owner', created_at: '2026-11-02T16:30:00.000Z', last_login_at: null },
    ],
    settings: {
      company_name: 'Acme Dental Group', announcement: 'Staff meeting Friday 8:30 AM in the break room.', week_start_day: 0,
      pay_period_anchor: '2026-11-15', ot_enabled: otEnabled, ot_weekly_threshold_hours: 40, auto_clockout_time: '23:59',
      close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30, lunch_after_hours: 6, lunch_after_hours_friday: 7, ...START_DEFAULTS,
      min_punch_interval_seconds: 60, kiosk_confirm_seconds: 4, kiosk_allowed_ips: ['127.0.0.1', '::1'],
      backup_dir: 'D:\\PunchClockBackups', backup_time: '02:00', backup_keep: 30,
      last_backup: { at: clock(-9 * 3600e3).toISOString(), ok: false, path: null, error: 'Folder D:\\PunchClockBackups not found (USB drive unplugged?)' },
    },
    employees: [], entries: [], audit: [], holidays: [], nextId: 100, calls: [],
  };
  const names = [['Maria', 'Garcia', 'E1001', '0004512345'], ['James', 'Smith', 'E1002', '0004512346'], ['Linda', 'Johnson', 'E1003', null],
    ['Robert', 'Brown', 'E1004', '0004512348'], ['Patricia', "O'Neil", 'E1005', '0004512349'], ['Michael', 'Davis', 'E1006', '0004512350'],
    ['Jennifer', 'Miller', 'E1007', '0004512351'], ['David', 'Wilson', null, '0004512352'], ['Susan', 'Moore', 'E1009', '0004512353'],
    ['Thomas', 'Taylor', 'E1010', '0004512354']];
  // Employee 10 is inactive: like the real backend, deactivation has cleared their badge and PIN.
  names.forEach(([f, l, c, b], i) => S.employees.push({ id: i + 1, employee_code: c, first_name: f, last_name: l, badge_id: i === 9 ? null : b,
    has_pin: i % 3 !== 2 && i !== 9, active: i !== 9, message: i === 0 ? 'Happy birthday, Maria!' : null, created_at: '2026-11-01T15:00:00.000Z', updated_at: '2026-11-01T15:00:00.000Z',
    deactivated_at: i === 9 ? at(addDays(today, -40), 17, 0) : null }));

  // Holidays: fixed ones in the current year, plus "Founders Day" on a weekday in the last full pay period (entries that day removed).
  const yr = today.slice(0, 4);
  const lastStart = (() => { const diff = Math.floor((pd(today) - pd(S.settings.pay_period_anchor)) / 86400e3); return addDays(S.settings.pay_period_anchor, Math.floor(diff / 14) * 14 - 14); })();
  let founders = addDays(lastStart, 10);
  while ([0, 6].includes(pd(founders).getDay())) founders = addDays(founders, 1);
  for (const [date, name, hrs] of [[`${yr}-01-01`, "New Year's Day", 8], [`${yr}-07-03`, 'Independence Day (observed)', 8], [founders, 'Founders Day', 8], [`${yr}-12-24`, 'Christmas Eve', 4], [`${yr}-12-25`, 'Christmas Day', 8]]) {
    if (!S.holidays.some((x) => x.date === date)) S.holidays.push({ id: S.holidays.length + 1, date, name, hours: hrs });
  }
  S.holidays.sort((a, b) => a.date.localeCompare(b.date)); S.founders = founders; S.lastStart = lastStart;

  // 3 weeks of history for employees 1–8, weekdays 8:00–16:30 with variation.
  let eid = 1;
  for (let back = 21; back >= 0; back--) {
    const day = addDays(today, -back), wd = pd(day).getDay();
    if (wd === 0 || wd === 6) continue;
    for (let e = 1; e <= 8; e++) {
      let inM = 480 + ((e * 7 + back * 3) % 25) - 10; // 7:50–8:14; some late arrivals for the start-of-day rule:
      if ((e === 6 && back % 4 === 1) || (e === 4 && back % 5 === 2)) inM = e === 6 ? 515 : 520; else if (e === 7 && back % 6 === 4) inM = 527; // 8:35/8:40 late, 8:47 as punched
      const len = 510 + ((e * 11 + back * 5) % 60) + (e === 2 ? 90 : 0); // James works long days → OT
      const entry = { id: eid++, employee_id: e, clock_in: at(day, Math.floor(inM / 60), inM % 60), clock_out: null,
        in_source: e === 3 ? 'pin' : 'badge', out_source: null, auto_closed: 0, flagged: 0, flag_reason: null };
      if (back === 0) { if (e <= 5) { S.entries.push(entry); } continue; } // today: 1–5 clocked in
      entry.clock_out = new Date(new Date(entry.clock_in).getTime() + len * 60000).toISOString();
      entry.out_source = 'badge';
      if ((e === 4 && back === 3) || (e === 7 && back === 9) || (e === 1 && back === 7)) { // Garcia (back 7): in 4:57 PM, missed punch → paid to 11:59 PM (7.03 h − 30 min lunch)
        if (e === 1) entry.clock_in = at(day, 16, 57);
        entry.clock_out = at(day, 23, 59); entry.out_source = 'auto'; entry.auto_closed = 1; entry.flagged = 1; entry.flag_reason = 'Auto clock-out: missed punch';
      }
      if (e === 1 && back % 3 === 0) { // Maria takes a 20-minute lunch on some days → split entry, 10 min deducted
        S.entries.push({ ...entry, clock_out: at(day, 12, 0), out_source: 'badge' }, { ...entry, id: eid++, clock_in: at(day, 12, 20) }); continue;
      }
      S.entries.push(entry);
    }
  }
  S.entries = S.entries.filter((x) => ds(new Date(x.clock_in)) !== S.founders);
  S.nextId = eid + 10;
  S.audit.push(
    { id: 1, ts: clock(-86400e3).toISOString(), admin_id: 1, action: 'entry.update', entity: 'entry', entity_id: 12,
      before_json: JSON.stringify({ clock_in: at(addDays(today, -6), 8, 2), clock_out: at(addDays(today, -6), 23, 59), flagged: 1 }),
      after_json: JSON.stringify({ clock_in: at(addDays(today, -6), 8, 2), clock_out: at(addDays(today, -6), 17, 0), flagged: 0 }), reason: 'Forgot to clock out, left at 5 PM per supervisor' },
    { id: 2, ts: clock(-2 * 86400e3).toISOString(), admin_id: null, action: 'entry.auto_close', entity: 'entry', entity_id: 40, before_json: null, after_json: JSON.stringify({ clock_out: at(addDays(today, -3), 23, 59), auto_closed: 1 }), reason: 'Auto clock-out: missed punch' },
    { id: 3, ts: clock(-3 * 86400e3).toISOString(), admin_id: 1, action: 'employee.update', entity: 'employee', entity_id: 3, before_json: JSON.stringify({ badge_id: '0004512347', pin_hmac: 'aa' }), after_json: JSON.stringify({ badge_id: null, pin_hmac: 'bb' }), reason: null },
    { id: 4, ts: clock(-4 * 86400e3).toISOString(), admin_id: 2, action: 'settings.update', entity: 'settings', entity_id: null, before_json: JSON.stringify({ close_grace_minutes: 0 }), after_json: JSON.stringify({ close_grace_minutes: 10 }), reason: null });

  const empName = (id) => { const e = S.employees.find((x) => x.id === id); return e ? `${e.first_name} ${e.last_name}` : '?'; };
  const hours = (en) => (en.clock_out ? r2((new Date(en.clock_out) - new Date(en.clock_in)) / 3600e3) : null);
  const outEntry = (en) => ({ ...en, employee_name: empName(en.employee_id), hours: hours(en) });
  const outEmp = (e) => ({ ...e, clocked_in: S.entries.some((x) => x.employee_id === e.id && !x.clock_out && !x.deleted), pto_balance: pto.balance(e.id), ...vac.fields(e) });
  const localDate = (iso) => ds(new Date(iso));
  const live = () => S.entries.filter((e) => !e.deleted);
  const audit = (action, entity, entity_id, before, after, reason) => S.audit.unshift({ id: S.audit.length + 10, ts: clock().toISOString(), admin_id: S.me.id, action, entity, entity_id, before_json: before ? JSON.stringify(before) : null, after_json: after ? JSON.stringify(after) : null, reason: reason || null });
  const overlaps = (empId, a, b, skip) => live().some((x) => x.employee_id === empId && x.id !== skip &&
    new Date(a) < new Date(x.clock_out || '9999-01-01') && new Date(b || '9999-01-01') > new Date(x.clock_in));

  function periods(count) {
    const anchor = S.settings.pay_period_anchor, diff = Math.floor((pd(today) - pd(anchor)) / 86400e3), out = [];
    let start = addDays(anchor, Math.floor(diff / 14) * 14);
    for (let i = 0; i < count; i++) {
      const end = addDays(start, 13);
      out.push({ start, end, label: `${pd(start).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${pd(end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`, current: i === 0 });
      start = addDays(start, -14);
    }
    return out;
  }

  // Pay rules (docs/API.md), simplified: per clock-in local date, last same-day clock-out in [close − grace, close) → close − grace, then lunch.
  const mins = (iso) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };
  const hm = (s) => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };
  function payDay(date, ents) {
    const st = S.settings, closed = ents.filter((x) => x.clock_out).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
    const { rounded: inRounded, paidIn } = startOfDay(st, date, ents, at), pin = (x) => paidIn.get(x.id) || x.clock_in; // rule 0
    const paidOut = new Map(closed.map((x) => [x.id, x.clock_out])), punched = closed.reduce((s, x) => s + hours(x), 0);
    const fri = pd(date).getDay() === 5, last = closed.reduce((a, x) => (!a || x.clock_out > a.clock_out ? x : a), null);
    let rounded = null, lunch = 0;
    if (last && localDate(last.clock_out) === date) {
      const close = hm(fri ? st.close_time_friday : st.close_time), g = st.close_grace_minutes, out = mins(last.clock_out);
      const to = out < close && out >= close - g ? Math.max(close - g, mins(pin(last))) : null; // at/after closing (incl. 23:59 auto): as punched (2026-12-18)
      if (to !== null && to !== out) { const iso = at(date, Math.floor(to / 60), Math.round(to % 60)); rounded = { entry_id: last.id, from: last.clock_out, to: iso }; paidOut.set(last.id, iso); }
    }
    let paid = closed.reduce((s, x) => s + Math.max(0, new Date(paidOut.get(x.id)) - new Date(pin(x))) / 3600e3, 0);
    if (st.lunch_minutes && paid > (fri ? st.lunch_after_hours_friday ?? Infinity : st.lunch_after_hours)) { // Fridays: own threshold (2026-12-21)
      const gaps = closed.slice(1).reduce((s, x, i) => s + (new Date(x.clock_in) - new Date(paidOut.get(closed[i].id))) / 60000, 0);
      lunch = Math.max(0, Math.round(st.lunch_minutes - gaps)); paid -= lunch / 60;
    }
    return { hours: r2(paid), punched_hours: r2(punched), lunch_deducted_minutes: lunch, clock_in_rounded: inRounded, clock_out_rounded: rounded, paidOut, paidIn };
  }

  // Holiday eligibility (docs/API.md): created on/before the date and active that day.
  const eligible = (e, date) => localDate(e.created_at) <= date && (e.active ? true : e.deactivated_at ? localDate(e.deactivated_at) > date : false); const pto = createPto({ S, today, addDays, pd, localDate, live, eligible, audit, clock, nextId: () => S.nextId++ }); const vac = createVacation({ S, today, addDays, pd, localDate, live, eligible, audit, clock, nextId: () => S.nextId++ });
  function timesheet(start, end, empId) {
    // Overtime on/off (docs/API.md): off → regular = total, overtime 0, ot_threshold null.
    const ot = S.settings.ot_enabled === true, th = ot ? S.settings.ot_weekly_threshold_hours : Infinity;
    const hols = S.holidays.filter((x) => x.date >= start && x.date <= end);
    const emps = S.employees.filter((e) => !empId || e.id === Number(empId));
    const list = [];
    for (const e of emps) {
      const ents = live().filter((x) => x.employee_id === e.id && localDate(x.clock_in) >= start && localDate(x.clock_in) <= end);
      const myHols = hols.filter((x) => eligible(e, x.date));
      if (!ents.length && !myHols.length && !S.pto.some((x) => x.employee_id === e.id && x.kind === 'use' && x.date >= start && x.date <= end) && !vac.usedIn(e.id, start, end)) continue; // PTO or vacation use alone gets a row
      const weeks = [], paidOuts = new Map(), paidIns = new Map();
      for (let ws = addDays(start, -((pd(start).getDay() - S.settings.week_start_day + 7) % 7)); ws <= end; ws = addDays(ws, 7)) {
        const days = Array.from({ length: 7 }, (_, i) => {
          const date = addDays(ws, i);
          const { paidOut, paidIn, ...pay } = payDay(date, date < start || date > end ? [] : ents.filter((x) => localDate(x.clock_in) === date));
          paidOut.forEach((v, k) => paidOuts.set(k, v)); paidIn.forEach((v, k) => paidIns.set(k, v));
          const hol = myHols.find((x) => x.date === date);
          return { date, ...pay, holiday_hours: hol ? hol.hours : 0, holiday_name: hol ? hol.name : null, pto_hours: date < start || date > end ? 0 : pto.useOn(e.id, date), vacation_hours: date < start || date > end ? 0 : vac.hoursOn(e.id, date) };
        });
        const total = r2(days.reduce((s, d) => s + d.hours, 0));
        const holiday = r2(days.reduce((s, d) => s + d.holiday_hours, 0));
        weeks.push({ week_start: ws, regular: Math.min(total, th), overtime: r2(Math.max(0, total - th)), holiday, pto: r2(days.reduce((s, d) => s + d.pto_hours, 0)), vacation: r2(days.reduce((s, d) => s + d.vacation_hours, 0)), total, days });
      }
      const sum = (k) => r2(weeks.reduce((s, w) => s + w[k], 0));
      list.push({ employee_id: e.id, employee_code: e.employee_code, name: `${e.last_name}, ${e.first_name}`, weeks, regular: sum('regular'), overtime: sum('overtime'), total: sum('total'),
        holiday: sum('holiday'), pto: sum('pto'), vacation: sum('vacation'), paid_total: r2(sum('total') + sum('holiday') + sum('pto') + sum('vacation')),
        entries: ents.map((x) => ({ ...outEntry(x), paid_clock_in: paidIns.get(x.id) || x.clock_in, paid_clock_out: x.clock_out ? paidOuts.get(x.id) || x.clock_out : null })), open_entries: ents.filter((x) => !x.clock_out).length, flagged_entries: ents.filter((x) => x.flagged).length });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    const rules = Object.fromEntries(['close_time', 'close_time_friday', 'close_grace_minutes', 'lunch_minutes', 'lunch_after_hours', 'lunch_after_hours_friday', ...START_KEYS].map((k) => [k, S.settings[k]]));
    return { start, end, rules, ot_enabled: ot, ot_threshold: ot ? th : null, holidays: hols.map(({ date, name, hours }) => ({ date, name, hours })), employees: list };
  }

  function handle(method, path, q, body) {
    S.calls.push({ method, path, q, body });
    if (path === '/api/setup/status') return { body: { needs_setup: S.needsSetup } };
    if (path === '/api/setup' && method === 'POST') {
      if (!S.needsSetup) return err(409, 'ALREADY_SETUP', 'Already set up');
      S.needsSetup = false; S.loggedIn = true; S.me = { id: 1, username: body.username }; return { status: 201, body: { admin: S.me } };
    }
    if (path === '/api/admin/login') {
      if (body.password !== 'password1') return err(401, 'BAD_LOGIN', 'Bad login');
      S.loggedIn = true; return { body: { admin: S.me } };
    }
    if (path.startsWith('/api/admin/') && !S.loggedIn) return err(401, 'UNAUTHENTICATED', 'Not logged in');
    const ptoRes = pto.handle(method, path, q, body) || vac.handle(method, path, q, body); if (ptoRes) return ptoRes; // PTO + vacation routes (mock-pto.mjs, mock-vacation.mjs)
    if (path === '/api/admin/logout') { S.loggedIn = false; return { status: 204 }; } else if (path === '/api/admin/me') return { body: { admin: S.me } };
    if (path === '/api/admin/dashboard') {
      const open = live().filter((x) => !x.clock_out);
      return { body: { clocked_in: open.map((x) => ({ employee_id: x.employee_id, name: empName(x.employee_id), clock_in: x.clock_in, entry_id: x.id })),
        flagged_count: live().filter((x) => x.flagged).length, last_backup: S.settings.last_backup, server_time: clock().toISOString() } };
    }
    let m;
    if (path === '/api/admin/employees' && method === 'GET') {
      let l = S.employees.filter((e) => (q.active === 'all' ? true : q.active === '0' ? !e.active : e.active));
      if (q.q) { const t = q.q.toLowerCase(); l = l.filter((e) => `${e.first_name} ${e.last_name} ${e.employee_code} ${e.badge_id}`.toLowerCase().includes(t)); }
      l.sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
      return { body: { employees: l.map(outEmp) } };
    }
    if (path === '/api/admin/employees' && method === 'POST') {
      if (body.badge_id && S.employees.some((e) => e.badge_id === body.badge_id)) return err(409, 'DUPLICATE_BADGE', 'dup');
      if (body.pin === '1234') return err(409, 'DUPLICATE_PIN', 'dup');
      const e = { id: S.nextId++, employee_code: null, badge_id: null, message: null, active: true, deactivated_at: null, ...body, has_pin: !!body.pin, created_at: clock().toISOString(), updated_at: clock().toISOString() };
      delete e.pin; S.employees.push(e); audit('employee.create', 'employee', e.id, null, e);
      return { status: 201, body: { employee: outEmp(e) } };
    }
    if ((m = path.match(/^\/api\/admin\/employees\/(\d+)$/))) {
      const e = S.employees.find((x) => x.id === Number(m[1]));
      if (!e) return err(404, 'NOT_FOUND', 'No such employee');
      if (method === 'GET') return { body: { employee: outEmp(e) } };
      const setsCred = (body.pin != null) || (body.badge_id != null);
      if (!e.active && body.active !== true && setsCred) return err(409, 'EMPLOYEE_INACTIVE', 'Employee is inactive');
      if (e.active && body.active === false) { body = { ...body, badge_id: null }; delete body.pin; }
      if (body.badge_id && S.employees.some((x) => x.badge_id === body.badge_id && x.id !== e.id)) return err(409, 'DUPLICATE_BADGE', 'dup');
      if (body.pin === '1234') return err(409, 'DUPLICATE_PIN', 'dup');
      const before = { ...e };
      Object.assign(e, body, { updated_at: clock().toISOString() });
      if ('pin' in body) { e.has_pin = body.pin !== null; delete e.pin; }
      if (before.active && body.active === false) { e.has_pin = false; e.deactivated_at = clock().toISOString(); }
      if (!before.active && body.active === true) e.deactivated_at = null;
      audit('employee.update', 'employee', e.id, before, e);
      return { body: { employee: outEmp(e) } };
    }
    if (path === '/api/admin/entries' && method === 'GET') {
      // Older backends require from/to even with flagged=1 (P2 backlog lifts this).
      let l = live().filter((x) => (!q.from || localDate(x.clock_in) >= q.from) && (!q.to || localDate(x.clock_in) <= q.to));
      if (q.employee_id) l = l.filter((x) => x.employee_id === Number(q.employee_id));
      if (q.flagged === '1') l = l.filter((x) => x.flagged);
      l.sort((a, b) => a.clock_in.localeCompare(b.clock_in));
      return { body: { entries: l.map(outEntry) } };
    }
    if (path === '/api/admin/entries' && method === 'POST') {
      if (!body.reason) return err(400, 'REASON_REQUIRED', 'Reason required');
      if (body.clock_out && body.clock_out <= body.clock_in) return err(400, 'INVALID_RANGE', 'bad range');
      if (overlaps(body.employee_id, body.clock_in, body.clock_out)) return err(409, 'OVERLAP', 'overlap');
      const en = { id: S.nextId++, employee_id: body.employee_id, clock_in: body.clock_in, clock_out: body.clock_out, in_source: 'admin', out_source: body.clock_out ? 'admin' : null, auto_closed: 0, flagged: 0, flag_reason: null };
      S.entries.push(en); audit('entry.create', 'entry', en.id, null, en, body.reason);
      return { status: 201, body: { entry: outEntry(en) } };
    }
    if ((m = path.match(/^\/api\/admin\/entries\/(\d+)(\/resolve)?$/))) {
      const en = live().find((x) => x.id === Number(m[1]));
      if (!en) return err(404, 'NOT_FOUND', 'No such entry');
      const before = { ...en };
      if (m[2]) { en.flagged = 0; audit('entry.resolve', 'entry', en.id, before, en, body.reason); return { body: { entry: outEntry(en) } }; }
      if (!body || !body.reason) return err(400, 'REASON_REQUIRED', 'Reason required');
      if (method === 'DELETE') { en.deleted = true; audit('entry.delete', 'entry', en.id, before, null, body.reason); return { status: 204 }; }
      const ci = body.clock_in || en.clock_in, co = 'clock_out' in body ? body.clock_out : en.clock_out;
      if (co && co <= ci) return err(400, 'INVALID_RANGE', 'bad range');
      if (overlaps(en.employee_id, ci, co, en.id)) return err(409, 'OVERLAP', 'overlap');
      Object.assign(en, { clock_in: ci, clock_out: co }); if ('clock_in' in body) en.in_source = 'admin'; if ('clock_out' in body) en.out_source = 'admin';
      if (!body.keep_flag) en.flagged = 0;
      audit('entry.update', 'entry', en.id, before, en, body.reason);
      return { body: { entry: outEntry(en) } };
    }
    if (path === '/api/admin/periods') return { body: { periods: periods(Number(q.count) || 8) } }; else if (path === '/api/admin/reports/timesheet') return { body: timesheet(q.start, q.end, q.employee_id) };
    if (path === '/api/admin/export/timesheet.xlsx') { // CSV exports are gone (404); this is a tiny stub, not a real workbook
      if (!/^\d{4}-\d{2}-\d{2}$/.test(q.start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(q.end || '')) return err(400, 'BAD_REQUEST', 'start and end must be YYYY-MM-DD');
      return { status: 200, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', raw: 'PK\u0003\u0004 mock xlsx',
        headers: { 'Content-Disposition': `attachment; filename="timesheet-${q.start}-to-${q.end}.xlsx"` } };
    }
    if (path === '/api/admin/holidays' && method === 'GET') return { body: { holidays: S.holidays.filter((x) => !q.year || x.date.startsWith(`${q.year}-`)) } };
    if ((m = path.match(/^\/api\/admin\/holidays(?:\/(\d+))?$/))) {
      const cur = m[1] ? S.holidays.find((x) => x.id === Number(m[1])) : null;
      if (m[1] && !cur) return err(404, 'NOT_FOUND', 'No such holiday');
      if (method === 'DELETE') { S.holidays = S.holidays.filter((x) => x !== cur); audit('holiday.delete', 'holiday', cur.id, cur, null); return { status: 204 }; }
      const next = { date: cur?.date, name: cur?.name, hours: cur ? cur.hours : 8, ...body };
      if (typeof next.name === 'string') next.name = next.name.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(next.date || '')) return err(400, 'INVALID_HOLIDAY', 'Date must be YYYY-MM-DD.', { field: 'date' });
      if (!next.name || next.name.length > 60) return err(400, 'INVALID_HOLIDAY', 'Name must be 1 to 60 characters.', { field: 'name' });
      if (!(typeof next.hours === 'number' && next.hours >= 0.25 && next.hours <= 24 && Number.isInteger(next.hours * 4))) return err(400, 'INVALID_HOLIDAY', 'Hours must be 0.25 to 24, in quarter hours.', { field: 'hours' });
      if (S.holidays.some((x) => x.date === next.date && x !== cur)) return err(409, 'DUPLICATE_HOLIDAY', 'There is already a holiday on that date.');
      if (cur) { const before = { ...cur }; Object.assign(cur, next); audit('holiday.update', 'holiday', cur.id, before, cur); }
      const hol = cur || { id: S.nextId++, ...next };
      if (!cur) { S.holidays.push(hol); audit('holiday.create', 'holiday', hol.id, null, hol); }
      S.holidays.sort((a, b) => a.date.localeCompare(b.date));
      return { status: cur ? 200 : 201, body: { holiday: { id: hol.id, date: hol.date, name: hol.name, hours: hol.hours } } };
    }
    if (path === '/api/admin/settings' && method === 'GET') return { body: { settings: S.settings } };
    if (path === '/api/admin/settings' && method === 'PATCH') {
      const fe = S.forceSettingError; // test hook: { field, message } → 400 INVALID_SETTING when that key is sent
      if (fe && fe.field in body) return err(400, 'INVALID_SETTING', fe.message, { field: fe.field });
      if ('rounding_minutes' in body) return err(400, 'INVALID_SETTING', 'Unknown setting: rounding_minutes.', { field: 'rounding_minutes' });
      for (const k of ['close_time', 'close_time_friday']) if (k in body && !/^([01]\d|2[0-3]):[0-5]\d$/.test(body[k])) return err(400, 'INVALID_SETTING', 'Closing time must be HH:MM.', { field: k });
      for (const [k, max] of [['close_grace_minutes', 120], ['lunch_minutes', 120], ['lunch_after_hours', 24], ['lunch_after_hours_friday', 24]]) {
        if (k in body && !(Number.isInteger(body[k]) && body[k] >= 0 && body[k] <= max)) return err(400, 'INVALID_SETTING', `Must be a whole number from 0 to ${max}.`, { field: k });
      }
      const startErr = validateStart(body, S.settings); if (startErr) return startErr; // start-of-day rule keys + E + G < O
      if ('ot_enabled' in body && typeof body.ot_enabled !== 'boolean') return err(400, 'INVALID_SETTING', 'Calculate overtime must be true or false.', { field: 'ot_enabled' });
      if ('backup_keep' in body && !(body.backup_keep >= 1)) return err(400, 'INVALID_SETTING', 'Backups to keep must be at least 1.', { field: 'backup_keep' });
      if ('ot_weekly_threshold_hours' in body && !(Number.isInteger(body.ot_weekly_threshold_hours) && body.ot_weekly_threshold_hours >= 1 && body.ot_weekly_threshold_hours <= 168)) return err(400, 'INVALID_SETTING', 'Overtime threshold must be a whole number of hours from 1 to 168.', { field: 'ot_weekly_threshold_hours' });
      if ('announcement' in body && String(body.announcement).length > 200) return err(400, 'INVALID_SETTING', 'Announcement must be 200 characters or fewer.', { field: 'announcement' });
      if (body.backup_dir && !/^([A-Za-z]:\\|\\\\|\/)/.test(body.backup_dir)) return err(400, 'INVALID_SETTING', 'Backup folder must be a full path, like D:\\PunchClockBackups.', { field: 'backup_dir' });
      const before = { ...S.settings }; Object.assign(S.settings, body); audit('settings.update', 'settings', null, before, S.settings);
      return { body: { settings: S.settings } };
    }
    if (path === '/api/admin/audit') {
      let l = S.audit.filter((a) => (!q.entity || a.entity === q.entity) && (!q.entity_id || a.entity_id === Number(q.entity_id)));
      const off = Number(q.offset) || 0, lim = Number(q.limit) || 50; return { body: { items: l.slice(off, off + lim), total: l.length } };
    }
    if (path === '/api/admin/admins' && method === 'GET') return { body: { admins: S.admins } };
    if (path === '/api/admin/admins' && method === 'POST') { const a = { id: S.nextId++, username: body.username, created_at: clock().toISOString(), last_login_at: null }; S.admins.push(a); return { status: 201, body: { admin: a } }; }
    if ((m = path.match(/^\/api\/admin\/admins\/(\d+)$/))) {
      if (method === 'PATCH') return { body: { admin: S.admins.find((a) => a.id === Number(m[1])) } };
      if (Number(m[1]) === S.me.id || S.admins.length <= 1) return err(409, 'LAST_ADMIN', 'no');
      S.admins = S.admins.filter((a) => a.id !== Number(m[1])); return { status: 204 };
    }
    if (path === '/api/admin/backup/run') { S.settings.last_backup = { at: clock().toISOString(), ok: true, path: 'D:\\PunchClockBackups\\punchclock-20261130-1500.db', error: null }; return { body: { last_backup: S.settings.last_backup } }; }
    if (path === '/api/admin/backup/status') return { body: { last_backup: S.settings.last_backup, backup_dir: S.settings.backup_dir || 'C:\\ProgramData\\PunchClock\\backups', next_run: at(addDays(today, 1), 2, 0) } };
    return err(404, 'NOT_FOUND', `Mock has no route for ${method} ${path}`);
  }

  return { S, handle };
}
