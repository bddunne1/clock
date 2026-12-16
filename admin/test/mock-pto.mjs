// PTO bank part of the in-memory API mock (docs/API.md "PTO bank"). Used by mock-api.mjs.
const r2 = (n) => Math.round(n * 100) / 100;
const err = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });
const effect = (x) => (x.kind === 'use' ? -x.hours : x.hours);

/**
 * h = { S, today, addDays, pd, localDate, live, eligible, audit, clock?, nextId }.
 * Seeds: Garcia +80 grant and 8 h used on a weekday of the last full period (her punches that day removed);
 * Johnson +4 starting balance and 8 h used (balance −4, shown in the danger color).
 */
export function createPto(h) {
  const { S, today, addDays, pd, localDate, live, eligible, audit } = h;
  S.pto = [];
  const now = () => (h.clock ? h.clock() : new Date()).toISOString(), stamp = now();
  const seed = (employee_id, kind, date, hours, note) => S.pto.push({ id: h.nextId(), employee_id, kind, date, hours, note, created_by_username: 'manager', created_at: stamp, updated_at: stamp });
  let ptoDay = addDays(S.lastStart, 3);
  while ([0, 6].includes(pd(ptoDay).getDay()) || ptoDay === S.founders) ptoDay = addDays(ptoDay, 1);
  S.ptoDay = ptoDay;
  seed(1, 'add', addDays(today, -60), 80, 'Annual grant');
  seed(1, 'use', ptoDay, 8, 'Personal day');
  seed(3, 'add', addDays(today, -60), 4, 'Starting balance');
  seed(3, 'use', addDays(today, -30), 8, null);
  S.entries = S.entries.filter((x) => !(x.employee_id === 1 && localDate(x.clock_in) === ptoDay));

  const balance = (empId) => r2(S.pto.filter((x) => x.employee_id === empId).reduce((s, x) => s + effect(x), 0));
  const useOn = (empId, date) => r2(S.pto.filter((x) => x.employee_id === empId && x.kind === 'use' && x.date === date).reduce((s, x) => s + x.hours, 0));
  const sorted = (empId) => S.pto.filter((x) => x.employee_id === empId).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const out = (x) => ({ ...x });

  function validate(row, cur) {
    if (!['add', 'use'].includes(row.kind)) return err(400, 'INVALID_PTO', 'Kind must be add or use.', { field: 'kind' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || row.date < '2000-01-01' || row.date > '2100-12-31') return err(400, 'INVALID_PTO', 'Date must be a real date (YYYY-MM-DD).', { field: 'date' });
    const n = typeof row.hours === 'string' && row.hours.trim() !== '' ? Number(row.hours) : row.hours;
    if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n * 4)) return err(400, 'INVALID_PTO', 'Hours must be in quarter hours (like 7.75).', { field: 'hours' });
    if (row.kind === 'use' && (n < 0.25 || n > 24)) return err(400, 'INVALID_PTO', 'PTO used must be 0.25 to 24 hours.', { field: 'hours' });
    if (row.kind === 'add' && (n === 0 || n < -2000 || n > 2000)) return err(400, 'INVALID_PTO', 'Hours must be between −2000 and 2000, and not 0.', { field: 'hours' });
    row.hours = n;
    if (row.note != null) { row.note = String(row.note).trim() || null; if (row.note && row.note.length > 200) return err(400, 'INVALID_PTO', 'Note must be 200 characters or fewer.', { field: 'note' }); }
    if (row.kind === 'use' && useOn(row.employee_id, row.date) - (cur && cur.kind === 'use' && cur.date === row.date ? cur.hours : 0) + n > 24) return err(400, 'INVALID_PTO', 'PTO used on one day can’t be more than 24 hours.', { field: 'hours' });
    return null;
  }

  function warnings(row, cur) {
    const w = [];
    const before = balance(row.employee_id);
    const after = r2(before - (cur ? effect(cur) : 0) + effect(row));
    if (after < before && after < 0) w.push({ code: 'NEGATIVE_BALANCE', message: `This leaves a negative PTO balance (${after} h).` });
    if (row.kind === 'use') {
      const emp = S.employees.find((e) => e.id === row.employee_id);
      const hol = S.holidays.find((x) => x.date === row.date);
      if (hol && eligible(emp, row.date)) w.push({ code: 'HOLIDAY', message: `${row.date} is a paid holiday (${hol.name}).` });
      if (live().some((x) => x.employee_id === row.employee_id && localDate(x.clock_in) === row.date)) w.push({ code: 'WORKED', message: `This employee has time entries on ${row.date}.` });
      if (S.pto.some((x) => x !== cur && x.employee_id === row.employee_id && x.kind === 'use' && x.date === row.date)) w.push({ code: 'SAME_DAY', message: `There is already PTO used on ${row.date}.` });
    }
    return w;
  }

  function save(row, cur, body) {
    const bad = validate(row, cur);
    if (bad) return bad;
    const w = warnings(row, cur);
    if (w.length && body.confirm !== true) return err(409, 'PTO_WARNINGS', 'Confirm to save.', { warnings: w });
    const ts = now();
    if (cur) { const before = out(cur); Object.assign(cur, row, { updated_at: ts }); audit('pto.update', 'pto', cur.id, before, cur, body.reason); }
    const saved = cur || { id: h.nextId(), ...row, created_by_username: S.me.username, created_at: ts, updated_at: ts };
    if (!cur) { S.pto.push(saved); audit('pto.create', 'pto', saved.id, null, saved, body.reason); }
    return { status: cur ? 200 : 201, body: { pto_entry: out(saved), balance: balance(row.employee_id), warnings: w } };
  }

  /** Returns a response, or undefined when the path is not a PTO route. */
  function handle(method, path, q, body) {
    let m;
    if ((m = path.match(/^\/api\/admin\/employees\/(\d+)\/pto$/))) {
      const empId = Number(m[1]);
      if (!S.employees.some((e) => e.id === empId)) return err(404, 'NOT_FOUND', 'No such employee');
      if (method === 'GET') return { body: { balance: balance(empId), entries: sorted(empId).map(out) } };
      if (method === 'POST') return save({ employee_id: empId, kind: body.kind, date: body.date, hours: body.hours, note: body.note ?? null }, null, body);
    }
    if ((m = path.match(/^\/api\/admin\/pto\/(\d+)$/))) {
      const cur = S.pto.find((x) => x.id === Number(m[1]));
      if (!cur) return err(404, 'NOT_FOUND', 'No such PTO entry');
      if (method === 'DELETE') { S.pto = S.pto.filter((x) => x !== cur); audit('pto.delete', 'pto', cur.id, cur, null, body && body.reason); return { status: 204 }; }
      if (method === 'PATCH') {
        if ('kind' in body && body.kind !== cur.kind) return err(400, 'INVALID_PTO', 'Kind cannot change.', { field: 'kind' });
        const row = { ...cur };
        for (const k of ['date', 'hours', 'note']) if (k in body) row[k] = body[k];
        return save(row, cur, body);
      }
    }
    return undefined;
  }

  return { handle, balance, useOn };
}
