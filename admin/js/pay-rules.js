// Pay rules (docs/API.md "Pay rules + Excel timesheet"): wording shared by timesheets and settings.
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

/** One line for the timesheet header (both rules, parts that are off omitted). */
export function rulesLine(rules) {
  if (!rules) return '';
  return [closeRuleText(rules), lunchRuleText(rules)].filter(Boolean).join(' · ');
}

const NB = '\u00a0'; // keeps '5:00 PM', '10 min', '→ paid' and '0.05 h' together when a narrow day cell wraps
const tm = (iso) => fmtTime(iso).replace(/\s/g, NB);
const missedEntry = (en) => !!en && !!en.auto_closed && (!en.out_source || en.out_source === 'auto');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Signed hours for a pay effect: −0.42 h / +0.05 h (U+2212 minus, like the lunch note). */
export const signedHours = (n) => `${n < 0 ? '\u2212' : '+'}${fmtHours(Math.abs(n))} h`;

/**
 * Adjustments the server reported for one timesheet day, one line each, with a plain-words tooltip:
 * kind 'missed' (auto clock-out snapped; entry looked up in `entries` by clock_out_rounded.entry_id), 'out' (other
 * last clock-out snapped), 'lunch' (short-break deduction) and 'pay' (punched ≠ paid). Empty when nothing changed.
 */
export function dayAdjustments(d, rules = {}, entries = []) {
  const out = [];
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
 * { count, missed, missedDays: ['Thu'], net (paid − punched, h), text: '3 adjustments · −0.42 h', missedText: '1 missed punch (Thu)' | '' }.
 */
export function weekAdjSummary(days, adjs) {
  const lines = adjs.flat().filter((a) => a.kind !== 'pay');
  const missedDays = days.filter((_, i) => adjs[i].some((a) => a.kind === 'missed')).map((d) => WEEKDAYS_SHORT[parseDate(d.date).getDay()]);
  const missed = lines.filter((a) => a.kind === 'missed').length;
  const net = Math.round(days.reduce((s, d) => s + (d.punched_hours != null ? Number(d.hours) - Number(d.punched_hours) : 0), 0) * 100) / 100;
  const text = [plural(lines.length, 'adjustment'), net ? signedHours(net) : ''].filter(Boolean).join(' \u00b7 ');
  return { count: lines.length, missed, missedDays, net, text, missedText: missed ? `${missed} missed punch${missed === 1 ? '' : 'es'} (${missedDays.join(', ')})` : '' };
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
