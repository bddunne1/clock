// Add/edit employee modal, including the "Scan badge now" wedge-reader capture.
import { post, patch, errorText, ApiError } from './api.js';
import { h, fill, modal, field, setError, toast } from './ui.js';
import { fmtDateTime } from './time.js';
import { ptoSection } from './pto.js';
import { vacationSection } from './vacation.js';

const IDLE_MS = 150;
const VAC_DAYS_MSG = 'Enter 0 to 60 days, in steps of 0.5 (for example 10 or 12.5).';
const VAC_FIELD_MSG = { hire_date: 'Enter a real date between 1950 and 2100, or leave it empty.', vacation_days_per_year: VAC_DAYS_MSG };
export const INACTIVE_MSG = 'Reactivate this employee to give them a badge or PIN.';

/**
 * Badge field: plain text input (manual entry allowed) + "Scan badge now" capture box.
 * Capture ends on Enter or 150 ms idle after the last keystroke.
 */
function badgeField(initial) {
  let value = initial || '';
  const input = h('input', { name: 'badge_id', value, autocomplete: 'off', placeholder: 'No badge assigned', maxlength: 64 });
  const capture = h('input.scan-input', { autocomplete: 'off', 'aria-label': 'Badge scan capture', placeholder: 'Waiting for a badge scan', hidden: true });
  const status = h('div.scan-status', { hidden: true });
  const scanBtn = h('button.btn.btn-small', { type: 'button' }, 'Scan badge now');
  const removeBtn = h('button.btn.btn-small.btn-ghost', { type: 'button' }, 'Remove badge');
  let timer = null;

  const stop = () => { clearTimeout(timer); capture.hidden = true; capture.value = ''; scanBtn.textContent = 'Scan badge now'; };
  const commit = () => {
    clearTimeout(timer);
    const v = capture.value.trim();
    if (!v) return;
    input.value = v;
    stop();
    status.hidden = false;
    status.className = 'scan-status ok';
    status.textContent = `Badge captured: ${v}`;
    input.dispatchEvent(new Event('input'));
  };
  scanBtn.addEventListener('click', () => {
    if (!capture.hidden) { stop(); status.hidden = true; return; }
    capture.hidden = false;
    status.hidden = false;
    status.className = 'scan-status wait';
    status.textContent = 'Hold the badge to the reader now.';
    scanBtn.textContent = 'Cancel scan';
    capture.focus();
  });
  capture.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
    if (e.key === 'Escape') { e.stopPropagation(); stop(); status.hidden = true; }
  });
  capture.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(commit, IDLE_MS); });
  capture.addEventListener('blur', () => { if (!capture.value) setTimeout(() => { if (document.activeElement !== capture && !capture.hidden) { stop(); status.hidden = true; } }, 200); });
  removeBtn.addEventListener('click', () => { input.value = ''; status.hidden = true; input.dispatchEvent(new Event('input')); });

  const wrap = h('div.field',
    h('label', { for: 'emp-badge' }, 'Badge ID'),
    h('div.input-row', Object.assign(input, { id: 'emp-badge' }), scanBtn, removeBtn),
    capture, status,
    h('div.hint', 'Click Scan badge now, then hold the badge to the USB reader. You can also type the number.'));
  const setLocked = (locked) => {
    if (locked && !capture.hidden) { stop(); status.hidden = true; }
    for (const el of [input, scanBtn, removeBtn]) el.disabled = locked;
    wrap.classList.toggle('locked', locked);
  };
  return { wrap, input, setLocked, isScanning: () => !capture.hidden };
}

/** Resolves with the saved employee, or null if cancelled. */
export function employeeForm(emp = null) {
  const isNew = !emp;
  const e = emp || { first_name: '', last_name: '', employee_code: '', badge_id: '', has_pin: false, active: true, message: '', hire_date: null, vacation_days_per_year: 0 };
  const first = h('input', { name: 'first_name', value: e.first_name, required: true, maxlength: 60, autofocus: true });
  const last = h('input', { name: 'last_name', value: e.last_name, required: true, maxlength: 60 });
  const code = h('input', { name: 'employee_code', value: e.employee_code || '', maxlength: 40, placeholder: 'Payroll ID (shown on timesheets)' });
  const hire = h('input', { type: 'date', name: 'hire_date', id: 'emp-hire', value: e.hire_date || '', min: '1950-01-01', max: '2100-12-31' });
  const vacDays = h('input', { type: 'number', name: 'vacation_days_per_year', id: 'emp-vac-days', min: 0, max: 60, step: 0.5, value: e.vacation_days_per_year ?? 0 });
  const badge = badgeField(e.badge_id);
  const pin = h('input', { name: 'pin', type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: 6, pattern: '\\d{4,6}', placeholder: e.has_pin ? 'Leave blank to keep current PIN' : '4–6 digits' });
  const removePin = h('input', { type: 'checkbox', name: 'remove_pin' });
  const active = h('input', { type: 'checkbox', name: 'active', checked: !!e.active });
  const message = h('textarea', { name: 'message', rows: 2, maxlength: 200, placeholder: 'Shown to this employee after they punch. For example: Happy birthday!' }, e.message || '');
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const fieldErr = {};
  const errNode = (k) => (fieldErr[k] = h('div.field-error', { hidden: true }));

  removePin.addEventListener('change', () => { pin.disabled = removePin.checked; if (removePin.checked) pin.value = ''; });

  // The server refuses a PIN/badge on an inactive employee (409 EMPLOYEE_INACTIVE) unless the same
  // request re-activates them, so lock both fields while the Active box is off.
  const lockHint = h('div.hint.lock-hint', { hidden: true }, INACTIVE_MSG);
  const pinWrap = h('div.field');
  const isLocked = () => !active.checked && (isNew || !e.active);
  const syncLock = () => {
    const locked = isLocked();
    lockHint.hidden = !locked;
    badge.setLocked(locked);
    removePin.disabled = locked;
    pin.disabled = locked || removePin.checked;
    pinWrap.classList.toggle('locked', locked);
    if (locked) fieldErr.pin.hidden = fieldErr.badge_id.hidden = true;
  };
  active.addEventListener('change', syncLock);

  const body = h('div.emp-form',
    err,
    h('div.row2', field('First name', first, errNode('first_name')), field('Last name', last, errNode('last_name'))),
    field('Employee code', code, errNode('employee_code')),
    h('div.row2.vac-fields',
      field('Hire date', hire, h('div.hint', 'Optional. Each vacation year starts on this date.'), errNode('hire_date')),
      field('Vacation days per year', vacDays, h('div.hint', 'Vacation refills to this many days on each hire-date anniversary. Half days allowed.'), errNode('vacation_days_per_year'))),
    lockHint,
    badge.wrap, errNode('badge_id'),
    fill(pinWrap,
      h('label', { for: 'emp-pin' }, `PIN ${e.has_pin ? '(currently set)' : '(not set)'}`),
      Object.assign(pin, { id: 'emp-pin' }),
      e.has_pin ? h('label.check', removePin, ' Remove PIN (employee must use badge)') : null,
      fieldErr.pin = h('div.field-error', { hidden: true }),
      h('div.hint', 'Backup for a forgotten badge. Must be unique among active employees. PINs cannot be viewed, only reset.')),
    field('Personal message', message),
    h('label.check', active, ' Active (can punch in/out; inactive employees are hidden from lists)'),
    !e.active && e.deactivated_at ? h('div.hint.deactivated-at', `Deactivated ${fmtDateTime(e.deactivated_at)}. Not paid for holidays after this date.`) : null);
  syncLock();
  // PTO bank (P3.7): existing employees only; its changes save immediately (own requests), not with this form.
  const pto = isNew ? null : ptoSection(e);
  if (pto) body.append(pto.el);
  const vac = isNew ? null : vacationSection(e, { onSetHireDate: () => { hire.scrollIntoView({ block: 'center' }); hire.focus(); } });
  if (vac) body.append(vac.el);

  const showFieldErr = (k, msg) => { if (fieldErr[k]) { fieldErr[k].textContent = msg; fieldErr[k].hidden = false; } else setError(err, msg); };
  const clearErrs = () => { setError(err, null); Object.values(fieldErr).forEach((n) => { n.hidden = true; }); };

  const m = modal({
    title: isNew ? 'Add employee' : `Edit ${e.first_name} ${e.last_name}`,
    body,
    wide: !isNew,
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: isNew ? 'Add employee' : 'Save employee', class: 'btn-primary', submit: true, onClick: async (close, btn) => {
        if (badge.isScanning()) return; // Enter from the reader is handled by the capture box
        clearErrs();
        const data = {
          first_name: first.value.trim(),
          last_name: last.value.trim(),
          employee_code: code.value.trim() || null,
          badge_id: badge.input.value.trim() || null,
          message: message.value.trim() || null,
          active: active.checked,
          hire_date: hire.value || null,
          vacation_days_per_year: vacDays.value === '' ? 0 : Number(vacDays.value),
        };
        if (hire.validity.badInput) return showFieldErr('hire_date', 'Enter a full date, or leave it empty.');
        if (vacDays.validity.badInput || !(data.vacation_days_per_year >= 0 && data.vacation_days_per_year <= 60)) return showFieldErr('vacation_days_per_year', VAC_DAYS_MSG);
        if (!data.first_name) return showFieldErr('first_name', 'Required.');
        if (!data.last_name) return showFieldErr('last_name', 'Required.');
        const locked = isLocked();
        if (locked) delete data.badge_id;
        if (!locked && pin.value && !/^\d{4,6}$/.test(pin.value)) return showFieldErr('pin', 'PIN must be 4–6 digits.');
        if (!locked && pin.value) data.pin = pin.value;
        if (!locked && removePin.checked) data.pin = null;
        let payload = data;
        if (!isNew) {
          payload = {};
          for (const [k, v] of Object.entries(data)) {
            const old = k === 'active' ? !!e.active : k === 'vacation_days_per_year' ? Number(e[k] ?? 0) : (e[k] ?? null);
            if (k === 'pin' || v !== old) payload[k] = v;
          }
          if (!Object.keys(payload).length) return close(null);
        } else {
          for (const k of ['employee_code', 'badge_id', 'message', 'hire_date']) if (payload[k] === null) delete payload[k];
          if (!payload.vacation_days_per_year) delete payload.vacation_days_per_year;
        }
        btn.disabled = true;
        try {
          const res = isNew ? await post('/admin/employees', payload) : await patch(`/admin/employees/${e.id}`, payload);
          toast(isNew ? 'Employee added.' : 'Employee saved.');
          close(res.employee || true);
        } catch (ex) {
          const map = { DUPLICATE_BADGE: 'badge_id', DUPLICATE_PIN: 'pin', INVALID_PIN: 'pin', DUPLICATE_CODE: 'employee_code' };
          if (ex instanceof ApiError && ex.code === 'EMPLOYEE_INACTIVE') setError(err, INACTIVE_MSG);
          else if (ex instanceof ApiError && map[ex.code]) showFieldErr(map[ex.code], errorText(ex));
          else if (ex instanceof ApiError && VAC_FIELD_MSG[ex.body.field]) showFieldErr(ex.body.field, VAC_FIELD_MSG[ex.body.field]);
          else setError(err, errorText(ex));
        } finally { btn.disabled = false; }
      } },
    ],
  });
  // Resolve truthy when only PTO or vacation changed, so the list refreshes its PTO and Vacation columns.
  return m.done.then((v) => v || ((pto && pto.changed()) || (vac && vac.changed()) ? true : null));
}
