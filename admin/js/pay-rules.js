// Pay rules (docs/API.md "Pay rules + Excel timesheet"): wording shared by timesheets and settings.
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

/** One line for the timesheet header (both rules, parts that are off omitted). */
export function rulesLine(rules) {
  if (!rules) return '';
  return [closeRuleText(rules), lunchRuleText(rules)].filter(Boolean).join(' · ');
}

/** Notes for one timesheet day: ['out 4:55 → 4:50', '−10 min lunch'] (empty when nothing changed). */
export function dayNotes(d) {
  const notes = [];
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
