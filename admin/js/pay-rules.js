// Pay rules (docs/API.md "Pay rules + Excel timesheet", "Start-of-day rule"): wording shared by timesheets and settings.
// The server does the math; these helpers only describe the rules and the adjustments it reports.

const pad = (n) => String(n).padStart(2, '0');

/** Minutes since midnight for 'HH:MM' (null if malformed). */
export function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Short 12-hour wall clock without AM/PM: 17:00 → '5:00', 14:20 → '2:20'. */
export function clock(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60) % 12 || 12}:${pad(m % 60)}`;
}

/** UTC ISO → short local wall clock ('4:55'). */
export const clockOf = (iso) => { const d = new Date(iso); return clock(d.getHours() * 60 + d.getMinutes()); };

/** "Clock-outs 4:50–5:00 paid to 4:50, after 5:00 paid to 5:00 (Fri 2:20/2:30)" (grace 0: no early part). */
export function closeRuleText(r) {
  const close = toMinutes(r.close_time), fri = toMinutes(r.close_time_friday);
  if (close === null) return '';
  const g = Number(r.close_grace_minutes) || 0;
  const early = g ? `Clock-outs ${clock(close - g)}–${clock(close)} paid to ${clock(close - g)}, after` : 'Clock-outs after';
  const friText = fri === null || fri === close ? '' : ` (Fri ${g ? `${clock(fri - g)}/` : ''}${clock(fri)})`;
  return `${early} ${clock(close)} paid to ${clock(close)}${friText}`;
}

/** "30 min lunch on days over 6 h, not Fri" ('' when the lunch rule is off). */
export function lunchRuleText(r) {
  const n = Number(r.lunch_minutes) || 0;
  if (!n) return '';
  const after = Number(r.lunch_after_hours) || 0;
  return `${n} min lunch ${after ? `on days over ${after} h` : 'every day'}, not Fri`;
}

// ---- Start of day (rule 0): first clock-in of the day. E = early start, G = early start window, O = office opens,
// W = late window, P = late penalty. m < E → E; E..E+G as punched; ..O → O; O+1..O+W → m + P (late); later as punched.
export const START_KEYS = ['start_rule_enabled', 'early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes', 'late_penalty_minutes'];
const MINUTE_KEYS = ['early_start_grace_minutes', 'late_window_minutes', 'late_penalty_minutes'];
const span = (a, b) => (a === b ? clock(a) : `${clock(a)}–${clock(b)}`);
const isMin = (v) => v !== '' && v !== null && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 120;

/** Problem with start-rule values (same checks as the server), or null. Cross-check E + G < O is reported on the first
 *  of early_start_time / early_start_grace_minutes / open_time in `changed` (all keys when omitted); skipped if none is. */
export function startRuleError(r, changed = START_KEYS) {
  for (const k of ['early_start_time', 'open_time']) if (changed.includes(k) && toMinutes(r[k]) === null) return { field: k, message: 'Enter a time, like 8:30 AM.' };
  for (const k of MINUTE_KEYS) if (changed.includes(k) && !isMin(r[k])) return { field: k, message: 'Must be a whole number from 0 to 120.' };
  const E = toMinutes(r.early_start_time), O = toMinutes(r.open_time), G = Number(r.early_start_grace_minutes) || 0;
  const field = ['early_start_time', 'early_start_grace_minutes', 'open_time'].find((k) => changed.includes(k));
  if (field && E !== null && O !== null && E + G >= O) {
    return { field, message: `Early start plus the early start window (${clock(E + G)}) must be before the office opens (${clock(O)}).` };
  }
  return null;
}

/** Live preview for settings: { off: true } | { error } | { lines: [{ when, paid, kind }] } (kind: early|asis|open|late). */
export function startPreview(r) {
  if (r.start_rule_enabled === false) return { off: true };
  const bad = startRuleError(r);
  if (bad) return { error: bad.message };
  const E = toMinutes(r.early_start_time), O = toMinutes(r.open_time), G = Number(r.early_start_grace_minutes);
  const W = Number(r.late_window_minutes), P = Number(r.late_penalty_minutes), late = W > 0 && P > 0;
  const ex = O + Math.ceil(W / 2);
  return { lines: [
    { when: `Before ${clock(E)}`, paid: `paid from ${clock(E)}`, kind: 'early' },
    { when: span(E, E + G), paid: 'paid from actual clock-in (early start)', kind: 'asis' },
    { when: span(E + G + 1, O), paid: `paid from ${clock(O)}`, kind: 'open' },
    late ? { when: span(O + 1, O + W), paid: `late: clock-in + ${P} min (e.g. ${clock(ex)} \u2192 ${clock(ex + P)})`, kind: 'late' } : null,
    { when: `After ${clock(late ? O + W : O)}`, paid: 'paid from actual clock-in', kind: 'asis' },
  ].filter(Boolean) };
}

/** One-line summary: "First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 docked 10 min" ('' when off). */
export function startRuleText(r) {
  if (!r || r.start_rule_enabled !== true) return '';
  const p = startPreview(r);
  if (!p.lines) return '';
  const E = toMinutes(r.early_start_time), O = toMinutes(r.open_time), G = Number(r.early_start_grace_minutes);
  const W = Number(r.late_window_minutes), P = Number(r.late_penalty_minutes);
  return `First clock-in before ${clock(E)} paid from ${clock(E)}, ${span(E + G + 1, O)} from ${clock(O)}`
    + (W > 0 && P > 0 ? `, ${span(O + 1, O + W)} docked ${P} min` : '');
}

/** One line for the timesheet header (all rules, parts that are off omitted). */
export function rulesLine(rules) {
  if (!rules) return '';
  return [startRuleText(rules), closeRuleText(rules), lunchRuleText(rules)].filter(Boolean).join(' · ');
}

/** "8:35 → 8:45 late" style text for a rounded first clock-in ({ from, to, kind } from clock_in_rounded). */
export const clockInText = (r) => `${clockOf(r.from)} \u2192 ${clockOf(r.to)}${r.kind === 'late' ? ' late' : ''}`;

/** Notes for one timesheet day: ['in 8:35 → 8:45 late', 'out 4:55 → 4:50', '−10 min lunch'] (empty when nothing changed). */
export function dayNotes(d) {
  const notes = [];
  const i = d.clock_in_rounded;
  if (i && i.from && i.to) notes.push({ kind: i.kind === 'late' ? 'late' : 'in', text: `in ${clockInText(i)}` });
  const r = d.clock_out_rounded;
  if (r && r.from && r.to) notes.push({ kind: 'out', text: `out ${clockOf(r.from)} → ${clockOf(r.to)}` });
  const lunch = Number(d.lunch_deducted_minutes) || 0;
  if (lunch > 0) notes.push({ kind: 'lunch', text: `−${lunch} min lunch` });
  return notes;
}

/** Example for the settings hint, e.g. close 17:00 grace 10 → "a clock-out at 4:55 is paid to 4:50". */
export function graceExample(closeHHMM, grace) {
  const close = toMinutes(closeHHMM);
  if (close === null) return '';
  const g = Number(grace) || 0;
  const after = `after ${clock(close)} is paid to ${clock(close)}`;
  if (!g) return `Off: clock-outs before ${clock(close)} are paid as punched; ${after}.`;
  return `With ${g}: a clock-out at ${clock(close - Math.ceil(g / 2))} is paid to ${clock(close - g)}; ${after}. 0 = off.`;
}
