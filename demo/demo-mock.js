// Demo-only fake server: the admin test mock (admin/test/mock-api.mjs) plus kiosk punches,
// health and real-looking CSV exports. One shared in-memory state; nothing is saved.
import { createMock } from './mock-api.js';

const pad = (n) => String(n).padStart(2, '0');
const ds = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const r2 = (n) => Math.round(n * 100) / 100;
const fx = (n) => Number(n || 0).toFixed(2);
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const fail = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });

export function createDemo() {
  const m = createMock({ loggedIn: true });
  const S = m.S;
  Object.assign(S.settings, {
    min_punch_interval_seconds: 5, // real default is 60; shortened so the demo can clock in and out quickly
    kiosk_confirm_seconds: 5,
    backup_dir: 'C:\\Users\\Kiosk\\OneDrive\\PunchClock backups',
    last_backup: { at: new Date(Date.now() - 9 * 3600e3).toISOString(), ok: true, path: 'C:\\Users\\Kiosk\\OneDrive\\PunchClock backups\\punchclock-nightly.db', error: null },
  });
  // Seeded "clocked in today" times are fixed mornings; move them to a little before now so any time of day looks right.
  for (const x of S.entries) if (!x.clock_out) x.clock_in = new Date(Date.now() - (35 + x.employee_id * 19) * 60e3).toISOString();
  const nightly = new Date(); nightly.setHours(2, 0, 0, 0); if (nightly > new Date()) nightly.setDate(nightly.getDate() - 1);
  S.settings.last_backup.at = nightly.toISOString();
  const pins = { 1: '1111', 2: '2222', 4: '4444', 5: '5555', 7: '7777', 8: '8888' };
  const lastPunch = {};
  let wrong = 0, lockedUntil = 0;
  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => { try { fn(); } catch { /* frame gone */ } });

  const live = () => S.entries.filter((x) => !x.deleted);
  const openEntry = (id) => live().find((x) => x.employee_id === id && !x.clock_out);
  const hoursToday = (id) => r2(live().filter((x) => x.employee_id === id && ds(new Date(x.clock_in)) === ds(new Date()))
    .reduce((s, x) => s + ((x.clock_out ? new Date(x.clock_out) : new Date()) - new Date(x.clock_in)) / 3600e3, 0));

  function status() {
    const today = ds(new Date());
    const hol = S.holidays.find((x) => x.date === today);
    return { body: { company_name: S.settings.company_name, announcement: S.settings.announcement || '', server_time: new Date().toISOString(),
      confirm_seconds: S.settings.kiosk_confirm_seconds, holiday: hol ? { name: hol.name } : null } };
  }

  function punch(body) {
    const method = body && body.method, value = String((body && body.value) || '').trim();
    if (!['badge', 'pin'].includes(method) || !value) return fail(400, 'BAD_REQUEST', 'Bad request');
    const now = Date.now();
    let emp = null, source = method;
    if (method === 'badge') emp = S.employees.find((e) => e.badge_id && e.badge_id === value);
    if (!emp && (method === 'pin' || /^\d{4,6}$/.test(value))) {
      if (now < lockedUntil) return fail(429, 'LOCKED_OUT', 'Too many wrong PINs', { retry_after: Math.ceil((lockedUntil - now) / 1000) });
      const id = Object.keys(pins).find((k) => pins[k] === value);
      emp = id ? S.employees.find((e) => e.id === Number(id)) : null;
      source = 'pin';
      if (!emp) {
        if (method === 'badge' && !/^\d{4,6}$/.test(value)) return fail(404, 'UNKNOWN_BADGE', 'Unknown badge');
        wrong += 1;
        if (wrong >= 5) { wrong = 0; lockedUntil = now + 60e3; return fail(429, 'LOCKED_OUT', 'Too many wrong PINs', { retry_after: 60 }); }
        return fail(401, 'WRONG_PIN', 'Wrong PIN');
      }
      wrong = 0;
    }
    if (!emp) return fail(404, 'UNKNOWN_BADGE', 'Unknown badge');
    if (!emp.active) return fail(403, 'INACTIVE', 'Inactive');
    const gap = S.settings.min_punch_interval_seconds * 1000;
    if (lastPunch[emp.id] && now - lastPunch[emp.id] < gap) return fail(409, 'TOO_SOON', 'Too soon', { retry_after: Math.ceil((gap - (now - lastPunch[emp.id])) / 1000) });
    lastPunch[emp.id] = now;
    const time = new Date(now).toISOString();
    let entry = openEntry(emp.id), action = 'OUT';
    if (entry) Object.assign(entry, { clock_out: time, out_source: source });
    else {
      action = 'IN';
      entry = { id: S.nextId++, employee_id: emp.id, clock_in: time, clock_out: null, in_source: source, out_source: null, auto_closed: 0, flagged: 0, flag_reason: null };
      S.entries.push(entry);
    }
    return { body: { action, time, entry_id: entry.id, employee: { id: emp.id, first_name: emp.first_name, last_name: emp.last_name },
      message: emp.message || null, announcement: S.settings.announcement || null, hours_today: action === 'OUT' ? hoursToday(emp.id) : 0 } };
  }

  // Same layout as the real timesheet.xlsx (docs/API.md "Pay rules + Excel timesheet"), as rows for the on-screen preview.
  function sheet(q) {
    const t = m.handle('GET', '/api/admin/reports/timesheet', q, {}).body;
    const ot = t.ot_enabled === true;
    const days = [];
    for (let d = new Date(`${t.start}T12:00:00`); ds(d) <= t.end; d.setDate(d.getDate() + 1)) days.push(ds(d));
    const hol = Object.fromEntries((t.holidays || []).map((h) => [h.date, h.name]));
    const label = (x) => { const d = new Date(`${x}T12:00:00`); return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getMonth() + 1}/${d.getDate()}${hol[x] ? ` (${hol[x]})` : ''}`; };
    const tail = ot ? ['Regular', 'Overtime', 'Holiday', 'Total'] : ['Worked', 'Holiday', 'Total'];
    const rows = [['Employee', ...days.map(label), ...tail]];
    const sums = new Array(days.length + tail.length).fill(0);
    for (const e of t.employees) {
      const byDay = {}; for (const w of e.weeks) for (const d of w.days) byDay[d.date] = d.hours;
      const vals = [...days.map((x) => byDay[x] || 0), ...(ot ? [e.regular, e.overtime] : [e.total]), e.holiday, e.paid_total ?? e.total + e.holiday];
      vals.forEach((v, i) => { sums[i] += v; });
      rows.push([e.name, ...vals.map((v) => (v ? fx(v) : ''))]);
    }
    rows.push(['Total', ...sums.map((v) => fx(v))]);
    return rows;
  }

  function handle(method, path, q = {}, body = {}) {
    let r;
    if (path === '/api/health') r = { body: { ok: true } };
    else if (path === '/api/kiosk/status') r = status();
    else if (path === '/api/kiosk/punch' && method === 'POST') r = punch(body);
    else if (path === '/api/admin/export/timesheet.xlsx') r = { contentType: 'text/csv', raw: csv(sheet(q)) }; // demo: preview rows, not a real .xlsx
    else {
      r = m.handle(method, path, q, body);
      const em = path.match(/^\/api\/admin\/employees(?:\/(\d+))?$/);
      const emp = r.body && r.body.employee;
      if (em && emp && method !== 'GET' && (!r.status || r.status < 300)) {
        if (body.pin) pins[emp.id] = String(body.pin);
        if (body.pin === null || !emp.has_pin || !emp.active) delete pins[emp.id];
      }
    }
    if (method !== 'GET') changed();
    return r;
  }

  return { S, pins, handle, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
}
