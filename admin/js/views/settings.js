// Settings form (partial PATCH of changed keys) + backup status / "Back up now".
import { get, patch, post, errorText, ApiError } from '../api.js';
import { h, field, select, toast, busy, setError, pageHead, switchControl } from '../ui.js';
import { state, setBrand, otEnabled } from '../state.js';
import { WEEKDAYS, parseDate, fmtDateTime, weekStart } from '../time.js';
import { graceExample, endPreview, START_KEYS, startRuleError, startPreview } from '../pay-rules.js';

const ANNOUNCE_MAX = 200; // server limit (docs/API.md)
const PREVIEW_LINES = 3; // the kiosk shows at most this many lines

// key → { label, type, hint, otHint / offHint (shown only while overtime is on / off), ...input attrs }
const FIELDS = {
  company_name: { label: 'Company name', type: 'text', maxlength: 80, hint: 'Shown on the kiosk screen and printed timesheets.' },
  announcement: { label: 'Announcement', type: 'textarea', maxlength: ANNOUNCE_MAX, hint: 'Shown on the kiosk idle screen and after every punch. Leave empty for none.' },
  week_start_day: { label: 'Work week starts on', type: 'weekday', hint: 'Timesheets group hours by work week.', otHint: 'Overtime is calculated per work week.' },
  pay_period_anchor: { label: 'Pay period start (any past period start date)', type: 'date', hint: 'Pay periods are 14 days, counted forward and back from this date. Must fall on the week start day.' },
  ot_enabled: { label: 'Calculate overtime', type: 'switch', offHint: 'Off: every hour worked is a regular hour, on timesheets and in the Excel timesheet.', otHint: 'On: hours over the weekly limit below are overtime.' },
  ot_weekly_threshold_hours: { label: 'Overtime after (hours per week)', type: 'number', min: 1, max: 168, step: 1, hint: 'Whole hours, 1 to 168.' },
  start_rule_enabled: { label: 'Round the first clock-in of the day', type: 'switch', hint: 'Only each person\u2019s first clock-in of the day. Later punches that day are paid as punched.' },
  early_start_time: { label: 'Early start (paid from)', type: 'time', hint: 'A first clock-in before this time is paid from this time.' },
  early_start_grace_minutes: { label: 'Early start window (minutes)', type: 'number', min: 0, max: 120, step: 1, hint: 'Clock-ins up to this many minutes after early start are paid as punched; later ones wait until opening time.' },
  open_time: { label: 'Office opens', type: 'time', hint: 'Clocking in at opening time is on time.' },
  late_window_minutes: { label: 'Late window (minutes)', type: 'number', min: 0, max: 120, step: 1, hint: 'First clock-ins up to this many minutes after opening are late and paid from the end of the window (e.g. 8:40). 0 = no late band.' },
  close_time: { label: 'Closing time (Mon–Thu and weekends)', type: 'time', hint: 'A last clock-out at or after closing time is paid as punched.' },
  close_time_friday: { label: 'Friday closing time', type: 'time', hint: 'Same rule on Fridays, with this closing time.' },
  close_grace_minutes: { label: 'Round early clock-outs within (minutes before closing)', type: 'number', min: 0, max: 120, step: 1 },
  lunch_minutes: { label: 'Lunch break (minutes)', type: 'number', min: 0, max: 120, step: 1, hint: 'If the breaks between a day\u2019s punches add up to less, the difference is deducted. 0 = off.' },
  lunch_after_hours: { label: 'Required on days over (hours, Mon–Thu and weekends)', type: 'number', min: 0, max: 24, step: 1, hint: 'Whole hours, 0 to 24. Counted after the clock-out rounding.' },
  lunch_after_hours_friday: { label: 'Fridays: required on days over (hours)', type: 'number', min: 0, max: 24, step: 1, hint: 'Whole hours, 0 to 24. A normal Friday (8:00\u20132:30) is 6.5 h, so 7 only catches long Fridays, like staying late or a party. 24 = never on Fridays.' },
  auto_clockout_time: { label: 'Auto clock-out time', type: 'time', hint: 'Anyone still clocked in at this time is clocked out and flagged as a missed punch. That day is paid up to this time until a manager edits the clock-out.' },
  kiosk_confirm_seconds: { label: 'Confirmation screen (seconds)', type: 'number', min: 1, max: 30, step: 1 },
  min_punch_interval_seconds: { label: 'Ignore repeat punches within (seconds)', type: 'number', min: 0, max: 3600, step: 1, hint: 'Prevents accidental double scans.' },
  kiosk_allowed_ips: { label: 'Kiosk allowed IP addresses', type: 'iplist', hint: 'One per line. Only these computers can use the punch screen. 127.0.0.1 and ::1 = the kiosk PC itself.' },
  backup_dir: { label: 'Backup folder', type: 'text', placeholder: 'Default: backups folder inside the data folder', hint: 'A network share, OneDrive or USB folder, e.g. D:\\PunchClockBackups or \\\\server\\share\\punchclock' },
  backup_time: { label: 'Daily backup time', type: 'time' },
  backup_keep: { label: 'Backups to keep', type: 'number', min: 1, max: 365, step: 1 },
};

const SECTIONS = [
  ['General', 'What people see on the kiosk and on printed timesheets.', ['company_name', 'announcement']],
  ['Pay periods and overtime', 'How hours are grouped and counted for payroll.', ['week_start_day', 'pay_period_anchor', 'ot_enabled', 'ot_weekly_threshold_hours']],
  ['Pay rules', 'How punches become paid hours on timesheets and the Excel export. Stored punch times are never changed.', [
    { id: 'start', title: 'Start of day (first clock-in)', keys: START_KEYS },
    { id: 'end', title: 'End of day and lunch', keys: ['close_time', 'close_time_friday', 'close_grace_minutes', 'lunch_minutes', 'lunch_after_hours', 'lunch_after_hours_friday'] }]],
  ['Time clock', 'How the punch screen behaves.', ['auto_clockout_time', 'kiosk_confirm_seconds', 'min_punch_interval_seconds', 'kiosk_allowed_ips']],
  ['Backup', 'A copy of the database is saved every day.', ['backup_dir', 'backup_time', 'backup_keep']],
];

function makeInput(key, def, value) {
  const name = key;
  switch (def.type) {
    case 'textarea': return h('textarea', { name, rows: 2, maxlength: def.maxlength }, value ?? '');
    case 'weekday': return select(name, WEEKDAYS.map((d, i) => [i, d]), value);
    case 'iplist': return h('textarea', { name, rows: 3 }, (Array.isArray(value) ? value : []).join('\n'));
    default: return h('input', { name, type: def.type, value: value ?? '', min: def.min, max: def.max, step: def.step, maxlength: def.maxlength, placeholder: def.placeholder });
  }
}

function readInput(def, el) {
  switch (def.type) {
    case 'switch': return el.checked;
    case 'weekday': case 'number': return el.value === '' ? null : Number(el.value);
    case 'iplist': return el.value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    default: return el.value.trim();
  }
}

/** Live "n / 200" counter and a small preview of the kiosk announcement strip (clamped like the kiosk). */
function announceExtras(input) {
  const count = h('span.ann-count', { 'aria-live': 'polite' });
  const text = h('div.ann-text');
  const cut = h('div.ann-cut', { hidden: true }, `Too long for the kiosk: only the first ${PREVIEW_LINES} lines are shown.`);
  const preview = h('div.ann-preview', { 'aria-hidden': 'true' }, text);
  const wrap = h('div.ann-extras', h('div.ann-meta', h('span.hint', 'Kiosk preview'), count), preview, cut);
  const update = () => {
    const n = input.value.length;
    count.textContent = `${n} / ${ANNOUNCE_MAX}`;
    count.classList.toggle('near', n >= ANNOUNCE_MAX - 20 && n <= ANNOUNCE_MAX);
    count.classList.toggle('over', n > ANNOUNCE_MAX);
    text.textContent = input.value.trim() || 'No announcement. The strip is hidden on the kiosk.';
    text.classList.toggle('empty', !input.value.trim());
    preview.classList.toggle('empty', !input.value.trim());
    cut.hidden = !(text.scrollHeight > text.clientHeight + 1);
  };
  input.addEventListener('input', update);
  requestAnimationFrame(update); // after layout, so the line overflow check works
  update();
  return wrap;
}

export async function render(root) {
  const { settings } = await get('/admin/settings');
  state.settings = settings;
  const inputs = {};
  const errs = {};
  const formErr = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const anchorWarn = h('div.field-error', { hidden: true });
  const saveBtn = h('button.btn.btn-primary', { type: 'submit' }, 'Save settings');
  const backupBox = h('div.backup-status');
  const wraps = {};
  const groups = {};
  let unlocked = false; // start-rule inputs re-enabled (switch still off) so an error under one of them can be fixed
  const showErr = (k, msg) => {
    if (START_KEYS.indexOf(k) > 0 && !inputs.start_rule_enabled.checked) { unlocked = true; applyStart(); }
    errs[k].textContent = msg; errs[k].hidden = false; inputs[k].setAttribute('aria-invalid', 'true'); inputs[k].focus();
  };
  // Saved value, or what a missing key means (switch: older server = overtime always on; see otEnabled).
  const saved = (k) => settings[k] ?? (k === 'ot_enabled' ? otEnabled(settings) : FIELDS[k].type === 'iplist' ? [] : '');

  const form = h('form.settings-form', { novalidate: true }, formErr);
  for (const [title, note, keys] of SECTIONS) {
    const body = h('div.form-section-body');
    const sec = h('section.form-section', h('div.form-section-head', h('h2', title), h('p', note)), body);
    const add = (parent, k) => {
      const def = FIELDS[k];
      const ctl = def.type === 'switch' ? switchControl(k, saved(k), def.label) : null;
      const el = inputs[k] = ctl ? ctl.input : makeInput(k, def, settings[k]);
      errs[k] = h('div.field-error', { hidden: true, id: `err-${k}` });
      el.setAttribute('aria-describedby', `err-${k}`);
      el.addEventListener('input', () => {
        saveBtn.classList.add('pulse');
        if (!errs[k].hidden) { errs[k].hidden = true; el.removeAttribute('aria-invalid'); }
      });
      const hint = def.hint || def.otHint || def.offHint ? h('div.hint', def.hint,
        def.otHint ? h('span.ot-only', def.hint ? ` ${def.otHint}` : def.otHint) : null, def.offHint ? h('span.ot-off', def.offHint) : null) : null;
      const extras = [hint, k === 'announcement' ? announceExtras(el) : null, k === 'pay_period_anchor' ? anchorWarn : null, errs[k]];
      parent.append(wraps[k] = ctl ? h('div.field.field-switch', ctl, ...extras) : field(def.label, el, ...extras));
    };
    for (const k of keys) {
      if (typeof k === 'string') { add(body, k); continue; }
      const g = groups[k.id] = h(`div.rule-group.rg-${k.id}`, { role: 'group', 'aria-labelledby': `rg-${k.id}` }, h('h3', { id: `rg-${k.id}` }, k.title));
      k.keys.forEach((key) => add(g, key));
      body.append(g);
    }
    if (title === 'Backup') body.append(backupBox);
    form.append(sec);
  }
  form.append(h('div.sticky-save', saveBtn, h('span.muted', 'Changes apply as soon as you save.')));

  const checkAnchor = () => {
    const a = inputs.pay_period_anchor.value;
    const bad = a && parseDate(a).getDay() !== Number(inputs.week_start_day.value);
    anchorWarn.textContent = bad ? `This date is a ${WEEKDAYS[parseDate(a).getDay()]}, but the work week starts on ${WEEKDAYS[inputs.week_start_day.value]}.` : '';
    anchorWarn.hidden = !bad;
    return !bad;
  };
  inputs.pay_period_anchor.addEventListener('change', checkAnchor);
  inputs.week_start_day.addEventListener('change', () => {
    // Same rule as the server: keep the anchor on the new week start day (moved back to the nearest one).
    const a = inputs.pay_period_anchor.value;
    if (a) inputs.pay_period_anchor.value = weekStart(a, Number(inputs.week_start_day.value));
    checkAnchor();
  });
  checkAnchor();

  // Overtime off: hide the threshold (its value is kept, never sent) and every overtime hint.
  const applyOt = () => {
    const on = inputs.ot_enabled.checked;
    wraps.ot_weekly_threshold_hours.hidden = !on;
    form.querySelectorAll('.ot-only').forEach((n) => { n.hidden = !on; });
    form.querySelectorAll('.ot-off').forEach((n) => { n.hidden = on; });
  };
  inputs.ot_enabled.addEventListener('change', applyOt);
  applyOt();

  // Pay rules: live example under the grace field; lunch thresholds hidden (and not sent) while lunch is 0; the Friday one
  // also on an older server without lunch_after_hours_friday.
  const graceHint = h('div.hint.grace-example');
  errs.close_grace_minutes.before(graceHint);
  // End-of-day preview (same look as the start preview), right under the closing-time fields; includes the auto clock-out warning.
  const endBox = h('div.end-preview', { 'aria-live': 'polite' });
  wraps.close_grace_minutes.after(h('div.end-preview-head', 'What the day\u2019s last clock-out is paid to'), endBox);
  const applyRules = () => {
    graceHint.textContent = graceExample(inputs.close_time.value, inputs.close_grace_minutes.value);
    const lines = endPreview({ close_time: inputs.close_time.value, close_time_friday: inputs.close_time_friday.value, close_grace_minutes: inputs.close_grace_minutes.value }, inputs.auto_clockout_time.value);
    endBox.replaceChildren(h('ul', lines.map((l) => h(`li.sp-${l.kind}`, h('span.sp-when', l.when), h('span.sp-arrow', { 'aria-hidden': 'true' }, '\u2192'), h('span.sp-paid', l.paid)))));
    const lunchOff = inputs.lunch_minutes.value !== '' && Number(inputs.lunch_minutes.value) === 0;
    wraps.lunch_after_hours.hidden = lunchOff;
    wraps.lunch_after_hours_friday.hidden = lunchOff || !('lunch_after_hours_friday' in settings);
  };
  ['close_time', 'close_time_friday', 'close_grace_minutes', 'lunch_minutes', 'auto_clockout_time'].forEach((k) => inputs[k].addEventListener('input', applyRules));
  applyRules();

  // Start of day: inputs dimmed + disabled while the switch is off (values kept), live plain-language preview.
  // A server without the rule (no start_rule_enabled key) gets no group, and its keys are never sent.
  const startVals = () => Object.fromEntries(START_KEYS.map((k) => [k, readInput(FIELDS[k], inputs[k])]));
  const preview = h('div.start-preview', { 'aria-live': 'polite' });
  groups.start.append(h('div.start-preview-head', 'What the first clock-in of a day is paid from'), preview);
  groups.start.hidden = !('start_rule_enabled' in settings);
  // Switch off: dimmed + disabled, unless `unlocked` by an error (QA UX-1). Locked again on save, on the switch, or when focus
  // leaves the group with valid values and no error showing (not on each keystroke, so typing a fix keeps focus).
  function applyStart() {
    const on = inputs.start_rule_enabled.checked, open = on || unlocked;
    groups.start.classList.toggle('off', !open);
    START_KEYS.slice(1).forEach((k) => { inputs[k].disabled = !open; });
    const p = startPreview(startVals());
    preview.className = `start-preview${p.off ? ' off' : p.error ? ' bad' : ''}`;
    if (p.off) preview.replaceChildren(h('p', 'Off \u2014 clock-ins are paid as punched.'));
    else if (p.error) preview.replaceChildren(h('p', p.error));
    else preview.replaceChildren(h('ul', p.lines.map((l) => h(`li.sp-${l.kind}`, h('span.sp-when', l.when), h('span.sp-arrow', { 'aria-hidden': 'true' }, '\u2192'), h('span.sp-paid', l.paid)))));
  }
  const relock = () => { if (unlocked) { unlocked = false; applyStart(); } };
  START_KEYS.forEach((k) => inputs[k].addEventListener(k === 'start_rule_enabled' ? 'change' : 'input', k === 'start_rule_enabled' ? () => { unlocked = false; applyStart(); } : applyStart));
  groups.start.addEventListener('focusout', () => setTimeout(() => {
    if (groups.start.contains(document.activeElement) || startRuleError(startVals()) || START_KEYS.some((k) => !errs[k].hidden)) return;
    relock();
  }));
  applyStart();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    setError(formErr, null);
    Object.values(errs).forEach((n) => { n.hidden = true; });
    if (!checkAnchor()) { inputs.pay_period_anchor.focus(); return; }
    const changes = {};
    for (const [k, def] of Object.entries(FIELDS)) {
      if (wraps[k].closest('[hidden]')) continue; // OT threshold while overtime is off, lunch thresholds while lunch is off, start rule / Friday lunch on old servers
      const v = readInput(def, inputs[k]);
      if (JSON.stringify(v) !== JSON.stringify(saved(k))) changes[k] = v;
    }
    if (!changes.company_name && 'company_name' in changes) { errs.company_name.textContent = 'Required.'; errs.company_name.hidden = false; return; }
    const startBad = START_KEYS.some((k) => k in changes) && startRuleError(startVals(), Object.keys(changes));
    if (startBad) { showErr(startBad.field, startBad.message); return; }
    if (!Object.keys(changes).length) { toast('No changes to save.'); return; }
    busy(saveBtn, async () => {
      try {
        const res = await patch('/admin/settings', changes);
        Object.assign(settings, res.settings || changes);
        state.settings = settings;
        setBrand(settings.company_name);
        saveBtn.classList.remove('pulse');
        relock();
        toast('Settings saved.');
        loadBackup();
      } catch (ex) {
        const f = ex instanceof ApiError && ex.body.field;
        if (f && errs[f]) showErr(f, errorText(ex));
        else setError(formErr, errorText(ex));
      }
    });
  });

  async function loadBackup() {
    let st;
    try { st = await get('/admin/backup/status'); } catch (ex) { backupBox.replaceChildren(h('div.field-error', errorText(ex))); return; }
    const lb = st.last_backup;
    const runBtn = h('button.btn', { type: 'button' }, 'Back up now');
    runBtn.addEventListener('click', () => busy(runBtn, async () => {
      try { await post('/admin/backup/run'); toast('Backup completed.'); } catch (ex) { toast(errorText(ex), 'error'); }
      loadBackup();
    }));
    backupBox.replaceChildren(
      h('dl.summary',
        h('dt', 'Saving to'), h('dd.wrap', st.backup_dir || 'Not set'),
        h('dt', 'Last backup'), h('dd', !lb || !lb.at ? 'Never' : lb.ok === false ? h('span.text-error', `Failed ${fmtDateTime(lb.at)}: ${lb.error || 'unknown error'}`) : fmtDateTime(lb.at)),
        h('dt', 'Next backup'), h('dd', st.next_run ? fmtDateTime(st.next_run) : 'Not scheduled')),
      h('div.btn-row', runBtn));
  }

  root.append(pageHead('Settings'), form);
  loadBackup();
}
