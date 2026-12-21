// Pay rules (docs/API.md "Pay rules + Excel timesheet", "Start-of-day rule"): wording shared by timesheets and settings.
// The server does the math; these helpers only describe the rules and the adjustments it reports.

import { fmtTime, fmtHours, parseDate, WEEKDAYS_SHORT, localDateOf } from './time.js';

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

const span = (a, b) => (a === b ? clock(a) : `${clock(a)}–${clock(b)}`);

/** "Clock-outs 4:50–4:59 paid to 4:50 (Fri 2:20–2:29 → 2:20), after closing as punched" (grace 0: "Clock-outs paid as punched").
 *  Since 2026-12-18 clock-outs at or after closing (auto clock-outs too) are paid as punched; only the grace band rounds. */
export function closeRuleText(r) {
  const close = toMinutes(r.close_time), fri = toMinutes(r.close_time_friday);
  if (close === null) return '';
  const g = Number(r.close_grace_minutes) || 0;
  if (!g) return 'Clock-outs paid as punched';
  const friText = fri === null || fri === close ? '' : ` (Fri ${span(fri - g, fri - 1)} \u2192 ${clock(fri - g)})`;
  return `Clock-outs ${span(close - g, close - 1)} paid to ${clock(close - g)}${friText}, after closing as punched`;
}

/** "30 min lunch on days over 6 h (Fri over 7 h)" ('' when the lunch rule is off). Fridays use lunch_after_hours_friday
 *  (2026-12-21); 24, or an older server without the key, = no Friday lunch rule → ", not Fri". */
export function lunchRuleText(r) {
  const n = Number(r.lunch_minutes) || 0;
  if (!n) return '';
  const after = Number(r.lunch_after_hours) || 0;
  const base = `${n} min lunch ${after ? `on days over ${after} h` : 'every day'}`;
  if (r.lunch_after_hours_friday === undefined || r.lunch_after_hours_friday === null || Number(r.lunch_after_hours_friday) >= 24) return `${base}, not Fri`;
  const fri = Number(r.lunch_after_hours_friday) || 0;
  return fri === after ? base : `${base} (Fri ${fri ? `over ${fri} h` : 'every day'})`;
}

// ---- Start of day (rule 0): first clock-in of the day. E = early start, G = early start window, O = office opens,
// W = late window. m < E → E; E..E+G as punched; ..O → O; O+1..O+W → O + W (late); later as punched. (Late penalty removed 2026-12-18.)
export const START_KEYS = ['start_rule_enabled', 'early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes'];
const MINUTE_KEYS = ['early_start_grace_minutes', 'late_window_minutes'];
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
  const W = Number(r.late_window_minutes), late = W > 0;
  return { lines: [
    { when: `Before ${clock(E)}`, paid: `paid from ${clock(E)}`, kind: 'early' },
    { when: span(E, E + G), paid: 'paid from actual clock-in (early start)', kind: 'asis' },
    { when: span(E + G + 1, O), paid: `paid from ${clock(O)}`, kind: 'open' },
    late ? { when: span(O + 1, O + W), paid: `late: paid from ${clock(O + W)}`, kind: 'late' } : null,
    { when: `After ${clock(late ? O + W : O)}`, paid: 'paid from actual clock-in', kind: 'asis' },
  ].filter(Boolean) };
}

/** Settings preview of rule 1 for the day's last clock-out: [{ when, paid, kind }] (kind: asis|open|late; late = auto clock-out warning).
 *  autoHHMM = auto_clockout_time ('' to omit that line). Empty when close_time is malformed. */
export function endPreview(r, autoHHMM = '') {
  const close = toMinutes(r.close_time), fri = toMinutes(r.close_time_friday), auto = toMinutes(autoHHMM);
  if (close === null) return [];
  const g = Number(r.close_grace_minutes) || 0;
  const lines = g ? [
    { when: `Before ${clock(close - g)}`, paid: 'paid as punched', kind: 'asis' },
    { when: span(close - g, close - 1), paid: `paid to ${clock(close - g)}`, kind: 'open' },
    { when: `${clock(close)} or later`, paid: `paid as punched (${clock(close + 20)} \u2192 ${clock(close + 20)})`, kind: 'asis' },
  ] : [{ when: 'Any time', paid: 'paid as punched', kind: 'asis' }];
  if (g && fri !== null && fri !== close) {
    lines.push({ when: `Fri ${span(fri - g, fri - 1)}`, paid: `paid to ${clock(fri - g)}`, kind: 'open' },
      { when: `Fri ${clock(fri)} or later`, paid: 'paid as punched', kind: 'asis' });
  }
  if (auto !== null) lines.push({ when: `Forgot to clock out (auto clock-out ${clock(auto)}\u00a0${auto < 720 ? 'AM' : 'PM'})`, paid: `paid up to ${clock(auto)}\u00a0${auto < 720 ? 'AM' : 'PM'} until a manager edits the clock-out`, kind: 'late' });
  return lines;
}

/** One-line summary: "First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40" ('' when off). */
export function startRuleText(r) {
  if (!r || r.start_rule_enabled !== true) return '';
  const p = startPreview(r);
  if (!p.lines) return '';
  const E = toMinutes(r.early_start_time), O = toMinutes(r.open_time), G = Number(r.early_start_grace_minutes);
  const W = Number(r.late_window_minutes);
  return `First clock-in before ${clock(E)} paid from ${clock(E)}, ${span(E + G + 1, O)} from ${clock(O)}`
    + (W > 0 ? `, ${span(O + 1, O + W)} from ${clock(O + W)}` : '');
}

/** One line for the timesheet header (all rules, parts that are off omitted). */
export function rulesLine(rules) {
  if (!rules) return '';
  return [startRuleText(rules), closeRuleText(rules), lunchRuleText(rules)].filter(Boolean).join(' · ');
}

const NB = '\u00a0'; // keeps '5:00 PM', '10 min', '→ paid' and '0.05 h' together when a narrow day cell wraps
const tm = (iso) => fmtTime(iso).replace(/\s/g, NB);
/** Auto clock-out the manager has not fixed yet (still flagged, clock-out not edited). */
const autoOut = (en) => !!en && !!en.auto_closed && !!en.clock_out && (!en.out_source || en.out_source === 'auto');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Signed hours for a pay effect: −0.42 h / +0.05 h (U+2212 minus, like the lunch note). */
export const signedHours = (n) => `${n < 0 ? '\u2212' : '+'}${fmtHours(Math.abs(n))} h`;

/** Pay-rules line for a rounded first clock-in (clock_in_rounded { from, to, kind }); kind 'late' = paid from the end of the late window. */
function startAdjustment(i, rules) {
  const E = toMinutes(rules.early_start_time), O = toMinutes(rules.open_time);
  if (i.kind === 'late') {
    return { kind: 'late', text: `Late in ${tm(i.from)} \u2192${NB}paid ${tm(i.to)}`,
      title: `Late first clock-in${O !== null ? ` (after ${clock(O)}, office opens)` : ''}: pay starts at ${fmtTime(i.to)}, the end of the late window. The punch itself is not changed.` };
  }
  const why = i.kind === 'early' ? `Clocked in before early start${E !== null ? ` (${clock(E)})` : ''}, so pay starts at early start.`
    : `Clocked in after the early start window, so pay starts when the office opens${O !== null ? ` (${clock(O)})` : ''}.`;
  return { kind: 'in', text: `In ${tm(i.from)} \u2192${NB}paid ${tm(i.to)}`, title: `${why} Only the first clock-in of the day is moved; the punch itself is not changed.` };
}

/** Pay-rules line for an auto clock-out (missed punch). Paid up to the auto clock-out (or its grace rounding) since 2026-12-18. */
function autoOutAdjustment(en, r, rules) {
  const to = r ? r.to : en.clock_out, href = `#/entries?employee_id=${en.employee_id}&from=${localDateOf(en.clock_in)}&to=${localDateOf(en.clock_in)}`;
  if (!en.flagged) { // marked reviewed: the manager accepted the auto clock-out
    return { kind: 'out', paidTo: fmtTime(to), text: `Auto clock-out ${tm(en.clock_out)}${r ? ` \u2192${NB}paid ${tm(to)}` : ''} (reviewed)`,
      title: `Forgot to clock out; a manager marked it reviewed, so the day is paid up to ${fmtTime(to)}. Edit or delete the entry on Time entries to change that.` };
  }
  return { kind: 'missed', paidTo: fmtTime(to), href,
    text: `Missed punch: auto clock-out ${tm(en.clock_out)} \u2192${NB}paid to ${tm(to)} unless edited`,
    title: `Forgot to clock out (in ${fmtTime(en.clock_in)}): the system clocked them out at ${fmtTime(en.clock_out)} and flagged the entry. `
      + `This day is paid up to ${fmtTime(to)} until someone edits the clock-out. Edit it to the time they really left, or delete the entry.`
      + `${closeRuleText(rules) ? ` Rule: ${closeRuleText(rules)}.` : ''}` };
}

/**
 * Adjustments for one timesheet day (date d.date; `entries` = the employee's entries), one line each, with a plain-words tooltip:
 * 'in'/'late' (first clock-in rounded), 'missed' (unreviewed auto clock-out on this clock-in date, paid up to it; has `href`
 * to Time entries and `paidTo`), 'out' (last clock-out rounded back in the grace band, or a reviewed auto clock-out),
 * 'lunch' (short-break deduction) and 'pay' (punched ≠ paid). Empty when nothing changed.
 */
export function dayAdjustments(d, rules = {}, entries = []) {
  const out = [];
  const i = d.clock_in_rounded;
  if (i && i.from && i.to) out.push(startAdjustment(i, rules));
  const r = d.clock_out_rounded && d.clock_out_rounded.from && d.clock_out_rounded.to ? d.clock_out_rounded : null;
  const autos = (entries || []).filter((x) => autoOut(x) && localDateOf(x.clock_in) === d.date);
  for (const en of autos) out.push(autoOutAdjustment(en, r && r.entry_id === en.id ? r : null, rules));
  if (r && !autos.some((x) => x.id === r.entry_id)) {
    const rule = closeRuleText(rules);
    out.push({ kind: 'out', text: `Out ${tm(r.from)} \u2192${NB}paid ${tm(r.to)}`,
      title: `The day's last clock-out, just before closing, is paid to the start of that window${rule ? ` (${rule})` : ''}. The punch itself is not changed.` });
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
 * { count, missed, missedDays: ['Thu'], net (paid − punched, h), text: '3 adjustments · −0.42 h',
 *   missedText: '1 missed punch (Thu): paid to 11:59 PM unless edited' | '', late, lateText: '2 late (Mon, Fri)' | '' }.
 */
export function weekAdjSummary(days, adjs) {
  const lines = adjs.flat().filter((a) => a.kind !== 'pay');
  const missedDays = days.filter((_, i) => adjs[i].some((a) => a.kind === 'missed')).map((d) => WEEKDAYS_SHORT[parseDate(d.date).getDay()]);
  const missed = lines.filter((a) => a.kind === 'missed').length;
  const net = Math.round(days.reduce((s, d) => s + (d.punched_hours != null ? Number(d.hours) - Number(d.punched_hours) : 0), 0) * 100) / 100;
  const text = [plural(lines.length, 'adjustment'), net ? signedHours(net) : ''].filter(Boolean).join(' \u00b7 ');
  const lateDays = days.filter((_, i) => adjs[i].some((a) => a.kind === 'late')).map((d) => WEEKDAYS_SHORT[parseDate(d.date).getDay()]);
  const paidTo = [...new Set(lines.filter((a) => a.kind === 'missed').map((a) => a.paidTo))];
  const missedText = missed ? `${missed} missed punch${missed === 1 ? '' : 'es'} (${missedDays.join(', ')}): paid to ${paidTo.length === 1 ? paidTo[0] : 'the auto clock-out'} unless edited` : '';
  return { count: lines.length, missed, missedDays, net, text, missedText,
    late: lateDays.length, lateText: lateDays.length ? `${lateDays.length} late (${lateDays.join(', ')})` : '' };
}

/** Example for the settings hint, e.g. close 17:00 grace 10 → "With 10: a clock-out at 4:55 is paid to 4:50; 5:00 or later is paid as punched. 0 = off." */
export function graceExample(closeHHMM, grace) {
  const close = toMinutes(closeHHMM);
  if (close === null) return '';
  const g = Number(grace) || 0;
  const after = `${clock(close)} or later is paid as punched`;
  if (!g) return 'Off: every clock-out is paid as punched.';
  return `With ${g}: a clock-out at ${clock(close - Math.ceil(g / 2))} is paid to ${clock(close - g)}; ${after}. 0 = off.`;
}
