// Paid holiday calendar (API "Holidays"). Dates are local 'YYYY-MM-DD' observed dates.
import { tx } from '../db/index.js';
import { isYmd } from '../lib/time.js';
import { audit } from './store.js';
import { fail, badRequest } from './http.js';

const reasonOf = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const invalid = (field, message) => fail(400, 'INVALID_HOLIDAY', message, { field });

export const serializeHoliday = (r) => ({ id: r.id, date: r.date, name: r.name, hours: r.hours });

function getRow(db, id) {
  const r = db.prepare('SELECT * FROM holidays WHERE id = ?').get(id);
  if (!r) fail(404, 'NOT_FOUND', 'Holiday not found');
  return r;
}

export function listHolidays(db, { year } = {}) {
  if (year === undefined || year === '') {
    return db.prepare('SELECT * FROM holidays ORDER BY date').all().map(serializeHoliday);
  }
  if (!/^\d{4}$/.test(String(year))) badRequest('year must be YYYY', { field: 'year' });
  return db.prepare('SELECT * FROM holidays WHERE date >= ? AND date <= ? ORDER BY date')
    .all(`${year}-01-01`, `${year}-12-31`).map(serializeHoliday);
}

/** Holidays with start ≤ date ≤ end, as [{date,name,hours}] (no id). */
export function holidaysInRange(db, start, end) {
  return db.prepare('SELECT date, name, hours FROM holidays WHERE date >= ? AND date <= ? ORDER BY date')
    .all(start, end).map((r) => ({ date: r.date, name: r.name, hours: r.hours }));
}

export function holidayOn(db, date) {
  const r = db.prepare('SELECT name FROM holidays WHERE date = ?').get(date);
  return r ? { name: r.name } : null;
}

/** Validate body → columns. partial=true for PATCH (absent fields untouched). */
function normalize(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('Body must be a JSON object');
  const out = {};
  if (body.date !== undefined || !partial) {
    const d = body.date;
    if (!isYmd(d)) invalid('date', 'date must be a real calendar date YYYY-MM-DD');
    const y = Number(d.slice(0, 4));
    if (y < 2000 || y > 2100) invalid('date', 'date must be between 2000 and 2100');
    out.date = d;
  }
  if (body.name !== undefined || !partial) {
    const n = typeof body.name === 'string' ? body.name.trim() : '';
    if (!n) invalid('name', 'name is required');
    if (n.length > 60) invalid('name', 'name is too long (max 60)');
    out.name = n;
  }
  if (body.hours !== undefined || !partial) {
    let h = body.hours === undefined && !partial ? 8 : body.hours;
    if (typeof h === 'string' && /^\d+(\.\d+)?$/.test(h.trim())) h = Number(h.trim());
    if (typeof h !== 'number' || !Number.isFinite(h) || h < 0.25 || h > 24 || Math.round(h * 4) !== h * 4) {
      invalid('hours', 'hours must be 0.25 to 24 in steps of 0.25');
    }
    out.hours = h;
  }
  return out;
}

function checkDate(db, date, selfId = 0) {
  if (date === undefined) return;
  if (db.prepare('SELECT 1 FROM holidays WHERE date = ? AND id != ?').get(date, selfId)) {
    fail(409, 'DUPLICATE_HOLIDAY', 'There is already a holiday on that date');
  }
}

export function createHoliday(ctx, body, adminId) {
  const cols = normalize(body, false);
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    checkDate(db, cols.date);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO holidays (date, name, hours, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(cols.date, cols.name, cols.hours, ts, ts);
    const h = serializeHoliday(getRow(db, Number(lastInsertRowid)));
    audit(db, { ts, adminId, action: 'holiday.create', entity: 'holiday', entityId: h.id, after: h, reason: reasonOf(body.reason) });
    return h;
  });
}

export function updateHoliday(ctx, id, body, adminId) {
  const { db } = ctx;
  const before = serializeHoliday(getRow(db, id));
  const cols = normalize(body, true);
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    checkDate(db, cols.date, id);
    const keys = Object.keys(cols);
    if (!keys.length) return before;
    db.prepare(`UPDATE holidays SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => cols[k]), ts, id);
    const after = serializeHoliday(getRow(db, id));
    audit(db, { ts, adminId, action: 'holiday.update', entity: 'holiday', entityId: id, before, after, reason: reasonOf(body.reason) });
    return after;
  });
}

export function deleteHoliday(ctx, id, adminId, reason) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  tx(db, () => {
    const before = serializeHoliday(getRow(db, id));
    db.prepare('DELETE FROM holidays WHERE id = ?').run(id);
    audit(db, { ts, adminId, action: 'holiday.delete', entity: 'holiday', entityId: id, before, reason: reasonOf(reason) });
  });
}
