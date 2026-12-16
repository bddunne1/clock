// Pay rules (docs/API.md "Pay rules + Excel timesheet", "Start-of-day rule"): wording shared by timesheets and settings.
// The server does the math; these helpers only describe the rules and the adjustments it reports.

import { fmtTime, fmtHours, parseDate, WEEKDAYS_SHORT } from './time.js';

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

const NB = '\u00a0'; // keeps '5:00 PM', '10 min', '→ paid' and '0.05 h' together when a narrow day cell wraps
const tm = (iso) => fmtTime(iso).replace(/\s/g, NB);
const missedEntry = (en) => !!en && !!en.auto_closed && (!en.out_source || en.out_source === 'auto');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Signed hours for a pay effect: −0.42 h / +0.05 h (U+2212 minus, like the lunch note). */
export const signedHours = (n) => `${n < 0 ? '\u2212' : '+'}${fmtHours(Math.abs(n))} h`;

/** Pay-rules line for a rounded first clock-in (clock_in_rounded { from, to, kind }); kind 'late' = docked. */
function startAdjustment(i, rules) {
  const E = toMinutes(rules.early_start_time), O = toMinutes(rules.open_time);
  if (i.kind === 'late') {
    const docked = Number(rules.late_penalty_minutes) || Math.round((Date.parse(i.to) - Date.parse(i.from)) / 60000);
    return { kind: 'late', text: `Late in ${tm(i.from)} \u2192${NB}paid ${tm(i.to)} (docked ${docked}${NB}min)`,
      title: `Late first clock-in${O !== null ? ` (after ${clock(O)}, office opens)` : ''}: pay starts ${docked} min after the clock-in. The punch itself is not changed.` };
  }
  const why = i.kind === 'early' ? `Clocked in before early start${E !== null ? ` (${clock(E)})` : ''}, so pay starts at early start.`
    : `Clocked in after the early start window, so pay starts when the office opens${O !== null ? ` (${clock(O)})` : ''}.`;
  return { kind: 'in', text: `In ${tm(i.from)} \u2192${NB}paid ${tm(i.to)}`, title: `${why} Only the first clock-in of the day is moved; the punch itself is not changed.` };
}

/**
 * Adjustments the server reported for one timesheet day, one line each, with a plain-words tooltip:
 * kind 'missed' (auto clock-out snapped; entry looked up in `entries` by clock_out_rounded.entry_id), 'out' (other
 * last clock-out snapped), 'lunch' (short-break deduction) and 'pay' (punched ≠ paid). Empty when nothing changed.
 */
export function dayAdjustments(d, rules = {}, entries = []) {
  const out = [];
  const i = d.clock_in_rounded;
  if (i && i.from && i.to) out.push(startAdjustment(i, rules));
  const r = d.clock_out_rounded;
  if (r && r.from && r.to) {
    const en = (entries || []).find((x) => x.id === r.entry_id);
    const rule = closeRuleText(rules);
    if (missedEntry(en)) {
      out.push({ kind: 'missed', text: `Missed punch: auto clock-out ${tm(r.from)} \u2192${NB}paid ${tm(r.to)}`,
        title: `Forgot to clock out (in ${fmtTime(en.clock_in)}): the system clocked them out at ${fmtTime(r.from)} and flagged the entry. `
          + `Late clock-outs are paid to closing time.${rule ? ` Rule: ${rule}.` : ''} Edit the clock-out to the time they really left.` });
    } else {
      out.push({ kind: 'out', text: `Out ${tm(r.from)} \u2192${NB}paid ${tm(r.to)}`,
        title: `The day's last clock-out snaps to closing time${rule ? `: ${rule}` : ''}. The punch itself is not changed.` });
    }
  }
  const lunch = Number(d.lunch_deducted_minutes) || 0;
  if (lunch > 0) {
    const req = Number(rules.lunch_minutes) || 0, rule = lunchRuleText(rules);
    out.push({ kind: 'lunch', text: `Short lunch: \u2212${lunch}${NB}min${req ? ` (${req}${NB}min required)` : ''}`,
      title: `${rule ? `Rule: ${rule}. ` : ''}The break between clocking out and back in was shorter, so the missing ${lunch} min are deducted from the day's pay.` });
  }
  if (d.punched_hours != null && Math.abs(Number(d.punched_hours) - Number(d.hours)) > 0.004) {
    out.push({ kind: 'pay', text: `Punched ${fmtHours(d.punched_hours)}${NB}h \u2192${NB}paid ${fmtHours(d.hours)}${NB}h`,
      title: 'Hours before and after the pay rules. The punches themselves are never changed.' });
  }
  return out;
}

/**
 * Collapsed one-line summary of a week's adjustments (from dayAdjustments per day):
 * { count, missed, missedDays: ['Thu'], net (paid − punched, h), text: '3 adjustments · −0.42 h', missedText: '1 missed punch (Thu)' | '',
 *   late, lateText: '2 late, docked (Mon, Fri)' | '' }.
 */
export function weekAdjSummary(days, adjs) {
  const lines = adjs.flat().filter((a) => a.kind !== 'pay');
  const missedDays = days.filter((_, i) => adjs[i].some((a) => a.kind === 'missed')).map((d) => WEEKDAYS_SHORT[parseDate(d.date).getDay()]);
  const missed = lines.filter((a) => a.kind === 'missed').length;
  const net = Math.round(days.reduce((s, d) => s + (d.punched_hours != null ? Number(d.hours) - Number(d.punched_hours) : 0), 0) * 100) / 100;
  const text = [plural(lines.length, 'adjustment'), net ? signedHours(net) : ''].filter(Boolean).join(' \u00b7 ');
  const lateDays = days.filter((_, i) => adjs[i].some((a) => a.kind === 'late')).map((d) => WEEKDAYS_SHORT[parseDate(d.date).getDay()]);
  return { count: lines.length, missed, missedDays, net, text, missedText: missed ? `${missed} missed punch${missed === 1 ? '' : 'es'} (${missedDays.join(', ')})` : '',
    late: lateDays.length, lateText: lateDays.length ? `${lateDays.length} late, docked (${lateDays.join(', ')})` : '' };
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
