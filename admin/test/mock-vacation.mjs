// Vacation bank part of the in-memory API mock (docs/API.md "Vacation bank"). Used by mock-api.mjs.
// Year math mirrors server/src/lib/vacation.js: a vacation year runs from a hire-date anniversary to the day before the next
// (Feb 29 → Feb 28 in non-leap years); balance = allowance + adjust days − use days dated in that year; no carryover.
const r1 = (n) => Math.round((n + Number.EPSILON) * 10) / 10;
const err = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const realDate = (s, lo, hi) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s < lo || s > hi) return false;
  const [y, m, d] = s.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const num = (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v);

export function anniversary(hire, year) {
  const [, m, d] = hire.split('-').map(Number);
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(m === 2 && d === 29 && !isLeap(year) ? 28 : d).padStart(2, '0')}`;
}

/**
 * h = { S, today, addDays, pd, localDate, live, eligible, audit, clock?, nextId }.
 * Seeds hire dates/allowances on every employee (Smith and Wilson: no hire date) and entries:
 * Garcia 10 d/yr, −1 adjust + 1 full + a half day on the Friday of the last full period (worked the rest) → 7.5 left;
 * Johnson 5 d/yr, −5 adjust + 1 full day in the last full period (punches removed) → −1 left; a full day in her next year (next_year).
 */
export function createVacation(h) {
  const { S, addDays, pd, localDate, live, eligible, audit, today } = h;
  S.vacation = [];
  const now = () => (h.clock ? h.clock() : new Date()).toISOString(), stamp = now();
  // Garcia and Johnson relative to today (fixed test clock 2026-12-03 → 2023-03-03 and 2025-12-10), so the demo looks the same on any date.
  const rel = (dy, dm, dd = 0) => { const d = pd(today); d.setFullYear(d.getFullYear() + dy, d.getMonth() + dm, d.getDate() + dd); return d.toLocaleDateString('sv-SE'); };
  const gHire = rel(-3, -9), jHire = rel(-1, 0, 7);
  const plan = { 1: [gHire, 10], 2: [null, 0], 3: [jHire, 5], 4: ['2020-08-15', 15], 5: ['2024-01-08', 10], 6: ['2022-06-01', 10], 7: ['2021-09-13', 12.5], 8: [null, 0], 9: ['2026-02-02', 10], 10: ['2019-01-07', 10] };
  for (const e of S.employees) { const [hd, n] = plan[e.id] || [null, 0]; e.hire_date = hd; e.vacation_days_per_year = n; }
  const seed = (employee_id, kind, date, days, note) => S.vacation.push({ id: h.nextId(), employee_id, kind, date, days, hours: kind === 'use' ? days * 8 : 0, note, created_by_username: 'manager', created_at: stamp, updated_at: stamp });
  const weekday = (d) => { while ([0, 6].includes(pd(d).getDay()) || d === S.founders || d === S.ptoDay) d = addDays(d, 1); return d; };
  let fri = addDays(S.lastStart, 5); while (pd(fri).getDay() !== 5) fri = addDays(fri, 1);
  S.vacHalfDay = fri; S.vacFullDay = weekday(addDays(S.lastStart, 2));
  seed(1, 'adjust', rel(0, -9), -1, 'Days used before PunchClock');
  seed(1, 'use', weekday(rel(0, -5, 3)), 1, 'Summer trip');
  seed(1, 'use', S.vacHalfDay, 0.5, 'Half day Friday');
  seed(3, 'adjust', jHire, -5, 'Taken before tracking');
  seed(3, 'use', S.vacFullDay, 1, null);
  seed(3, 'use', weekday(addDays(today, 18)), 1, 'Family trip');
  S.entries = S.entries.filter((x) => !(x.employee_id === 3 && localDate(x.clock_in) === S.vacFullDay));

  const emp = (id) => S.employees.find((e) => e.id === id);
  const yearOf = (hire, date) => {
    if (!hire || !date || date < hire) return null;
    const y = Number(date.slice(0, 4)), sy = anniversary(hire, y) <= date ? y : y - 1;
    return { start: anniversary(hire, sy), end: addDays(anniversary(hire, sy + 1), -1) };
  };
  const rowsOf = (empId) => S.vacation.filter((x) => x.employee_id === empId);
  function summary(e, yr, rows = rowsOf(e.id)) {
    let used = 0, adj = 0;
    for (const r of rows) if (r.date >= yr.start && r.date <= yr.end) { if (r.kind === 'use') used += r.days; else adj += r.days; }
    const allow = Number(e.vacation_days_per_year) || 0;
    return { start: yr.start, end: yr.end, allowance_days: r1(allow), used_days: r1(used), adjust_days: r1(adj), balance_days: r1(allow + adj - used) };
  }
  const yearFor = (e, date, rows) => { const y = yearOf(e.hire_date, date); return y ? summary(e, y, rows) : null; };
  const balance = (e) => { const y = yearFor(e, today); return y ? y.balance_days : null; };
  const fields = (e) => ({ hire_date: e.hire_date ?? null, vacation_days_per_year: e.vacation_days_per_year ?? 0, vacation_balance: balance(e) });
  const useOn = (empId, date) => S.vacation.filter((x) => x.employee_id === empId && x.kind === 'use' && x.date === date).reduce((s, x) => s + x.days, 0);
  const hoursOn = (empId, date) => useOn(empId, date) * 8;
  const usedIn = (empId, start, end) => S.vacation.some((x) => x.employee_id === empId && x.kind === 'use' && x.date >= start && x.date <= end);
  const sorted = (empId) => rowsOf(empId).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const out = (x) => ({ ...x });

  function validate(row, cur) {
    if (!['use', 'adjust'].includes(row.kind)) return err(400, 'INVALID_VACATION', 'Kind must be use or adjust.', { field: 'kind' });
    if (!realDate(row.date, '2000-01-01', '2100-12-31')) return err(400, 'INVALID_VACATION', 'Date must be a real date (YYYY-MM-DD).', { field: 'date' });
    const n = num(row.days);
    if (typeof n !== 'number' || !Number.isFinite(n)) return err(400, 'INVALID_VACATION', 'Days must be a number.', { field: 'days' });
    if (row.kind === 'use' && n !== 0.5 && n !== 1) return err(400, 'INVALID_VACATION', 'Vacation taken must be a full day (1) or a half day (0.5).', { field: 'days' });
    if (row.kind === 'adjust' && (n === 0 || !Number.isInteger(n * 2) || n < -60 || n > 60)) return err(400, 'INVALID_VACATION', 'Adjust by −60 to 60 days in steps of 0.5, not 0.', { field: 'days' });
    row.days = n; row.hours = row.kind === 'use' ? n * 8 : 0;
    if (row.note != null) { row.note = String(row.note).trim() || null; if (row.note && row.note.length > 200) return err(400, 'INVALID_VACATION', 'Note must be 200 characters or fewer.', { field: 'note' }); }
    if (row.kind === 'use' && useOn(row.employee_id, row.date) - (cur && cur.kind === 'use' && cur.date === row.date ? cur.days : 0) + n > 1) return err(400, 'INVALID_VACATION', 'Vacation on one day can’t be more than a full day.', { field: 'days' });
    return null;
  }

  function warnings(row, cur) {
    const e = emp(row.employee_id), w = [];
    const dayChecks = !cur || row.date !== cur.date || row.days > cur.days;
    if (dayChecks && !e.hire_date) w.push({ code: 'NO_HIRE_DATE', message: 'This employee has no hire date, so their vacation balance can’t be tracked.' });
    if (dayChecks && e.hire_date && row.date < e.hire_date) w.push({ code: 'BEFORE_HIRE', message: `${row.date} is before the hire date (${e.hire_date}).` });
    const others = rowsOf(e.id).filter((x) => x !== cur);
    const after = yearFor(e, row.date, [...others, row]);
    const before = yearFor(e, row.date, rowsOf(e.id));
    if (after && after.balance_days < before.balance_days && after.balance_days < 0) w.push({ code: 'OVER_ALLOWANCE', message: `This goes over the vacation allowance for ${after.start} – ${after.end} (${after.balance_days} days left).` });
    if (row.kind === 'use' && dayChecks) {
      const hol = S.holidays.find((x) => x.date === row.date);
      if (hol && eligible(e, row.date)) w.push({ code: 'HOLIDAY', message: `${row.date} is a paid holiday (${hol.name}).` });
      if (live().some((x) => x.employee_id === e.id && localDate(x.clock_in) === row.date)) w.push({ code: 'WORKED', message: `This employee has time entries on ${row.date}.` });
      if (others.some((x) => x.kind === 'use' && x.date === row.date)) w.push({ code: 'SAME_DAY', message: `There is already vacation on ${row.date}.` });
      if ((S.pto || []).some((x) => x.employee_id === e.id && x.kind === 'use' && x.date === row.date)) w.push({ code: 'PTO_SAME_DAY', message: `There is PTO used on ${row.date}.` });
    }
    return w;
  }

  function save(row, cur, body) {
    const bad = validate(row, cur);
    if (bad) return bad;
    if (cur && ['date', 'days', 'note'].every((k) => row[k] === cur[k])) return { body: { vacation_entry: out(cur), year: yearFor(emp(cur.employee_id), cur.date), warnings: [] } };
    const w = warnings(row, cur);
    if (w.length && body.confirm !== true) return err(409, 'VACATION_WARNINGS', 'Confirm to save.', { warnings: w });
    const ts = now();
    if (cur) { const before = out(cur); Object.assign(cur, row, { updated_at: ts }); audit('vacation.update', 'vacation', cur.id, before, cur, body.reason); }
    const saved = cur || { id: h.nextId(), ...row, created_by_username: S.me.username, created_at: ts, updated_at: ts };
    if (!cur) { S.vacation.push(saved); audit('vacation.create', 'vacation', saved.id, null, saved, body.reason); }
    return { status: cur ? 200 : 201, body: { vacation_entry: out(saved), year: yearFor(emp(saved.employee_id), saved.date), warnings: w } };
  }

  /** Employee POST/PATCH: validate + normalize hire_date / vacation_days_per_year in `body` (400 BAD_REQUEST + field), else undefined. */
  function checkEmployee(body) {
    if ('hire_date' in body) {
      if (body.hire_date === '') body.hire_date = null;
      if (body.hire_date !== null && !realDate(body.hire_date, '1950-01-01', '2100-12-31')) return err(400, 'BAD_REQUEST', 'hire_date must be a real date YYYY-MM-DD between 1950 and 2100, or empty', { field: 'hire_date' });
    }
    if ('vacation_days_per_year' in body) {
      const n = num(body.vacation_days_per_year);
      if (typeof n !== 'number' || !Number.isInteger(n * 2) || n < 0 || n > 60) return err(400, 'BAD_REQUEST', 'vacation_days_per_year must be 0 to 60 in steps of 0.5', { field: 'vacation_days_per_year' });
      body.vacation_days_per_year = n;
    }
    return undefined;
  }

  /** Returns a response, or undefined when the path is not a vacation route. */
  function handle(method, path, q, body) {
    let m;
    if ((method === 'POST' && path === '/api/admin/employees') || (method === 'PATCH' && /^\/api\/admin\/employees\/\d+$/.test(path))) return checkEmployee(body || {});
    if ((m = path.match(/^\/api\/admin\/employees\/(\d+)\/vacation$/))) {
      const e = emp(Number(m[1]));
      if (!e) return err(404, 'NOT_FOUND', 'No such employee');
      if (method === 'GET') {
        const year = yearFor(e, today);
        const nyRange = year ? yearOf(e.hire_date, addDays(year.end, 1)) : null;
        const next = nyRange && rowsOf(e.id).some((x) => x.date >= nyRange.start && x.date <= nyRange.end) ? summary(e, nyRange) : null;
        return { body: { year, next_year: next, entries: sorted(e.id).map(out) } };
      }
      if (method === 'POST') return save({ employee_id: e.id, kind: body.kind, date: body.date, days: body.days, note: body.note ?? null }, null, body);
    }
    if ((m = path.match(/^\/api\/admin\/vacation\/(\d+)$/))) {
      const cur = S.vacation.find((x) => x.id === Number(m[1]));
      if (!cur) return err(404, 'NOT_FOUND', 'No such vacation entry');
      if (method === 'DELETE') { S.vacation = S.vacation.filter((x) => x !== cur); audit('vacation.delete', 'vacation', cur.id, cur, null, (body && body.reason) || q.reason); return { status: 204 }; }
      if (method === 'PATCH') {
        if ('kind' in body && body.kind !== cur.kind) return err(400, 'INVALID_VACATION', 'Kind cannot change.', { field: 'kind' });
        const row = { ...cur };
        for (const k of ['date', 'days', 'note']) if (k in body) row[k] = body[k];
        return save(row, cur, body);
      }
    }
    return undefined;
  }

  return { handle, fields, hoursOn, usedIn, balance };
}
