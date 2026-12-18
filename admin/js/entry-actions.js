// Time-entry mutations shared by dashboard + entries views. Every change asks for a reason.
import { post, patch, del, errorText } from './api.js';
import { h, modal, askReason, field, setError, toast, select, clip } from './ui.js';
import { toLocalInput, fromLocalInput, fmtDateTime, fmtHours } from './time.js';
import { fullName } from './state.js';

/** Small summary block of an entry (used inside reason prompts). */
export function entrySummary(e) {
  return h('dl.summary',
    h('dt', 'Employee'), h('dd', e.employee_name),
    h('dt', 'Clock in'), h('dd', fmtDateTime(e.clock_in)),
    h('dt', 'Clock out'), h('dd', e.clock_out ? fmtDateTime(e.clock_out) : 'Still clocked in'),
    e.flag_reason ? [h('dt', 'Flag'), h('dd', e.flag_reason)] : null);
}

/**
 * Add (entry = null) or edit an entry. Resolves with the saved entry, or null if cancelled.
 * employees: list for the picker (add mode).
 */
export function editEntry({ entry = null, employees = [], employeeId = '', defaultDate = '' } = {}) {
  const isNew = !entry;
  const empSel = isNew
    ? select('employee_id', [['', 'Choose an employee'], ...employees.filter((e) => e.active).map((e) => [e.id, clip(fullName(e)), fullName(e)])], employeeId)
    : h('input', { value: entry.employee_name, readonly: true, class: 'readonly' });
  const dayStart = defaultDate ? `${defaultDate}T09:00` : '';
  const inInput = h('input', { type: 'datetime-local', name: 'clock_in', step: 60, required: true, value: isNew ? dayStart : toLocalInput(entry.clock_in) });
  const outInput = h('input', { type: 'datetime-local', name: 'clock_out', step: 60, value: isNew ? (defaultDate ? `${defaultDate}T17:00` : '') : toLocalInput(entry.clock_out) });
  const openBox = h('input', { type: 'checkbox', name: 'open', checked: !isNew && !entry.clock_out });
  const keepFlag = h('input', { type: 'checkbox', name: 'keep_flag' });
  const reason = h('textarea', { name: 'reason', rows: 2, maxlength: 500, placeholder: isNew ? 'For example: forgot to clock in, confirmed with supervisor' : 'For example: missed clock-out, left at 5:00 PM per employee' });
  const preview = h('div.hours-preview');
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });

  const sync = () => {
    outInput.disabled = openBox.checked;
    const a = fromLocalInput(inInput.value), b = openBox.checked ? null : fromLocalInput(outInput.value);
    if (a && b) {
      const hrs = (new Date(b) - new Date(a)) / 3600000;
      preview.textContent = hrs > 0 ? `${fmtHours(hrs)} hours (as punched, before pay rules)` : 'Clock-out must be after clock-in';
      preview.classList.toggle('bad', hrs <= 0 || hrs > 16);
      if (hrs > 16) preview.textContent += '. That is a very long shift; check the times.';
    } else preview.textContent = a && openBox.checked ? 'Open entry (employee still clocked in)' : '';
  };
  [inInput, outInput, openBox].forEach((el) => el.addEventListener('input', sync));
  sync();

  const body = h('div.entry-form',
    err,
    field('Employee', empSel),
    h('div.row2', field('Clock in', inInput), field('Clock out', outInput)),
    h('label.check', openBox, ' Still clocked in (no clock-out yet)'),
    preview,
    !isNew && entry.flagged ? h('div.alert.alert-warn', h('strong', 'Flagged: '), entry.flag_reason || 'Needs review',
      h('label.check', keepFlag, ' Keep it flagged after saving (otherwise saving marks it reviewed)')) : null,
    field('Reason for change (saved in the audit log)', reason));

  const m = modal({
    title: isNew ? 'Add time entry' : 'Edit time entry',
    body,
    actions: [
      // Existing entry: delete from here too (dashboard "Fix times", timesheet punches); asks for its own reason on top.
      isNew ? null : { label: 'Delete entry\u2026', class: 'btn-ghost btn-danger-text entry-delete', onClick: async (close) => { if (await deleteEntry(entry)) close(true); } },
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: isNew ? 'Add entry' : 'Save changes', class: 'btn-primary', submit: true, onClick: async (close, btn) => {
        setError(err, null);
        const clockIn = fromLocalInput(inInput.value);
        const clockOut = openBox.checked ? null : fromLocalInput(outInput.value);
        if (isNew && !empSel.value) return setError(err, 'Choose an employee.');
        if (!clockIn) return setError(err, 'Enter the clock-in date and time.');
        if (!openBox.checked && !clockOut) return setError(err, 'Enter the clock-out time, or tick "Still clocked in".');
        if (clockOut && new Date(clockOut) <= new Date(clockIn)) return setError(err, 'Clock-out must be after clock-in.');
        const soon = Date.now() + 60000;
        if (new Date(clockIn) > soon || (clockOut && new Date(clockOut) > soon)) return setError(err, 'Times cannot be in the future.');
        if (!reason.value.trim()) { reason.focus(); return setError(err, 'Enter a reason for this change. It is saved in the audit log.'); }
        btn.disabled = true;
        try {
          let saved;
          if (isNew) {
            ({ entry: saved } = await post('/admin/entries', { employee_id: Number(empSel.value), clock_in: clockIn, clock_out: clockOut, reason: reason.value.trim() }));
          } else {
            const body2 = { reason: reason.value.trim() };
            if (toLocalInput(clockIn) !== toLocalInput(entry.clock_in)) body2.clock_in = clockIn;
            if (toLocalInput(clockOut) !== toLocalInput(entry.clock_out)) body2.clock_out = clockOut;
            if (entry.flagged && keepFlag.checked) body2.keep_flag = true;
            if (!('clock_in' in body2) && !('clock_out' in body2) && !entry.flagged) {
              btn.disabled = false;
              return setError(err, 'Nothing changed. Adjust the times or press Cancel.');
            }
            ({ entry: saved } = await patch(`/admin/entries/${entry.id}`, body2));
          }
          toast(isNew ? 'Time entry added.' : 'Time entry updated.');
          close(saved || true);
        } catch (ex) {
          setError(err, errorText(ex));
        } finally { btn.disabled = false; }
      } },
    ].filter(Boolean),
  });
  return m.done;
}

/** Soft-delete with a required reason. Resolves true if deleted. */
export async function deleteEntry(entry) {
  const reason = await askReason({
    title: 'Delete time entry',
    message: 'This removes the entry from timesheets and exports. It stays in the audit log.',
    details: entrySummary(entry),
    confirmLabel: 'Delete entry',
    placeholder: 'For example: duplicate entry, the employee punched twice',
    danger: true,
  });
  if (reason === null) return false;
  try {
    await del(`/admin/entries/${entry.id}`, { reason });
    toast('Time entry deleted.');
    return true;
  } catch (ex) {
    toast(errorText(ex), 'error');
    return false;
  }
}

/** Clear the review flag (reason optional). Resolves true if resolved. */
export async function resolveEntry(entry) {
  const reason = await askReason({
    title: 'Mark entry as reviewed',
    message: entry.auto_closed && entry.out_source === 'auto' && entry.clock_out
      ? `The times stay as they are, so this day is paid up to the auto clock-out (${fmtDateTime(entry.clock_out)}). If they left earlier, use Edit instead.`
      : 'The times stay as they are. To correct the times, use Edit instead.',
    details: entrySummary(entry),
    confirmLabel: 'Mark reviewed',
    required: false,
  });
  if (reason === null) return false;
  try {
    await post(`/admin/entries/${entry.id}/resolve`, reason ? { reason } : {});
    toast('Entry marked as reviewed.');
    return true;
  } catch (ex) {
    toast(errorText(ex), 'error');
    return false;
  }
}
