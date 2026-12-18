// Start-of-day rule (docs/API.md "Start-of-day rule", rule 0) for the in-memory admin mock: settings defaults,
// PATCH validation (incl. the E + G < O cross-check; late_penalty_minutes removed 2026-12-18 → 400) and the paid first clock-in of a day.

export const START_DEFAULTS = { start_rule_enabled: true, early_start_time: '08:00', open_time: '08:30',
  early_start_grace_minutes: 10, late_window_minutes: 10 };
export const START_KEYS = Object.keys(START_DEFAULTS);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hm = (s) => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };
const bad = (field, message) => ({ status: 400, body: { error: 'INVALID_SETTING', message, field } });

/** 400 INVALID_SETTING response for a PATCH body, or null when the start-rule keys in it are fine. */
export function validateStart(body, settings) {
  if ('start_rule_enabled' in body && typeof body.start_rule_enabled !== 'boolean') return bad('start_rule_enabled', 'Start-of-day rule must be true or false.');
  for (const k of ['early_start_time', 'open_time']) if (k in body && !HHMM.test(body[k])) return bad(k, 'Time must be HH:MM.');
  if ('late_penalty_minutes' in body) return bad('late_penalty_minutes', 'Unknown setting: late_penalty_minutes.');
  for (const k of ['early_start_grace_minutes', 'late_window_minutes']) {
    if (k in body && !(Number.isInteger(body[k]) && body[k] >= 0 && body[k] <= 120)) return bad(k, 'Must be a whole number from 0 to 120.');
  }
  const next = { ...START_DEFAULTS, ...settings, ...body }; // defaults fill in missing keys
  const f = ['early_start_time', 'early_start_grace_minutes', 'open_time'].find((k) => k in body);
  if (f && hm(next.early_start_time) + next.early_start_grace_minutes >= hm(next.open_time)) return bad(f, 'Early start plus the early start window must be before the office opens.');
  return null;
}

/**
 * Rule 0 for one employee-day: `ents` = that day's entries (any order), `at(date, h, m)` → ISO.
 * Returns { rounded: { entry_id, from, to, kind } | null, paidIn: Map(entry_id → ISO) } (paidIn only holds the moved entry).
 */
export function startOfDay(st, date, ents, at) {
  const paidIn = new Map();
  if (st.start_rule_enabled === false || !ents.length) return { rounded: null, paidIn };
  const first = ents.reduce((a, x) => (!a || x.clock_in < a.clock_in ? x : a), null);
  const d = new Date(first.clock_in), m = d.getHours() * 60 + d.getMinutes();
  const E = hm(st.early_start_time), O = hm(st.open_time), G = st.early_start_grace_minutes, W = st.late_window_minutes;
  let to = null, kind = null;
  if (m < E) [to, kind] = [E, 'early'];
  else if (m > E + G && m <= O) [to, kind] = [O, 'open'];
  else if (m > O && m <= O + W) [to, kind] = [O + W, 'late']; // late: paid from the end of the window (8:31–8:40 → 8:40)
  if (to === null) return { rounded: null, paidIn };
  let iso = at(date, Math.floor(to / 60), to % 60);
  if (first.clock_out && iso > first.clock_out) iso = first.clock_out; // never later than the clock-out (entry counts 0)
  if (Date.parse(iso) === Date.parse(first.clock_in)) return { rounded: null, paidIn };
  paidIn.set(first.id, iso);
  return { rounded: { entry_id: first.id, from: first.clock_in, to: iso, kind }, paidIn };
}
