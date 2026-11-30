// Kiosk entry point: wires input (badge reader, keypad, keyboard), API and screens.
import * as api from './api.js';
import { createBadgeReader } from './badge-reader.js';
import { createKeypad } from './keypad.js';
import * as screens from './screens.js';
import * as sounds from './sounds.js';

const STATUS_POLL_MS = 60000;
const RETRY_MS = 3000;

const state = {
  confirmSeconds: 4,
  clockOffset: 0, // server_time - local time, ms
  busy: false,
  statusTimer: null,
  checking: false,
};

const now = () => new Date(Date.now() + state.clockOffset);

// ---- errors (plain English) -------------------------------------------
const ERRORS = {
  UNKNOWN_BADGE: ['Badge not recognized', "This badge isn't registered. Please see your manager."],
  WRONG_PIN: ['Wrong PIN', "That PIN didn't match. Please try again."],
  INACTIVE: ['Account inactive', 'Your account is not active. Please see your manager.'],
  TOO_SOON: ['Already punched', 'Your last punch was just recorded. Please wait a minute before punching again.'],
  LOCKED_OUT: ['Too many wrong PINs', 'PIN entry is locked. Please try again shortly, or use your badge.'],
  FORBIDDEN_IP: ['Kiosk not allowed', "This computer isn't allowed to record punches. Please tell your manager."],
  BAD_REQUEST: ['Something went wrong', 'Your punch was not recorded. Please try again.'],
  SERVER_ERROR: ['Something went wrong', 'Your punch was not recorded. Please try again.'],
  NETWORK: ["Can't reach the time clock", 'Your punch was NOT recorded. Please try again in a moment.'],
};

function showError(code, extra = {}, onDone) {
  const [title, detail] = ERRORS[code] || ERRORS.SERVER_ERROR;
  const opts = { title, detail, seconds: Math.max(4, state.confirmSeconds) };
  if (code === 'LOCKED_OUT' && extra.retry_after > 0) {
    opts.countdownTo = Date.now() + extra.retry_after * 1000;
    opts.countdownText = (s) => s > 0
      ? `PIN entry is locked. Try again in ${s} second${s === 1 ? '' : 's'}, or use your badge.`
      : 'You can try your PIN again now.';
  }
  sounds.buzz();
  screens.showResult('error', opts, onDone);
}

// ---- punching -----------------------------------------------------------
async function doPunch(method, value) {
  if (state.busy) return;
  if (screens.isOffline()) { sounds.buzz(); return; }
  state.busy = true;
  screens.hideResult(false);
  screens.showBusy(true);
  try {
    const r = await api.punch(method, value);
    screens.showBusy(false);
    if (r.ok) showConfirm(r.data);
    else showError(ERRORS[r.error] ? r.error : (r.status >= 500 ? 'SERVER_ERROR' : 'BAD_REQUEST'), r);
  } catch (e) {
    screens.showBusy(false);
    // After the error is read (or dismissed), re-check: shows Reconnecting if the server is down.
    showError('NETWORK', {}, checkStatus);
  } finally {
    state.busy = false;
  }
}

function showConfirm(d) {
  const isIn = d.action === 'IN';
  const t = d.time ? new Date(d.time) : now();
  let detail = '';
  if (!isIn && typeof d.hours_today === 'number') {
    detail = `${d.hours_today.toFixed(2)} hours today`;
  }
  (isIn ? sounds.chimeIn : sounds.chimeOut)();
  screens.showResult(isIn ? 'in' : 'out', {
    title: isIn ? 'CLOCKED IN' : 'CLOCKED OUT',
    name: d.employee && d.employee.first_name,
    time: screens.formatTime(t),
    detail,
    message: d.message,
    announcement: d.announcement,
    seconds: state.confirmSeconds,
  });
}

// ---- status polling / reconnect ----------------------------------------
async function checkStatus() {
  if (state.checking) return;
  state.checking = true;
  clearTimeout(state.statusTimer);
  let next = STATUS_POLL_MS;
  try {
    const s = await api.getStatus();
    if (s.error) {
      screens.showOffline(true, s.error === 'FORBIDDEN_IP'
        ? { title: 'Kiosk not allowed', text: "This computer isn't allowed to record punches. Ask your manager to add it in Admin → Settings." }
        : { title: 'Reconnecting…', text: s.message || 'The time clock server returned an error.' });
      next = s.error === 'FORBIDDEN_IP' ? 15000 : RETRY_MS;
    } else {
      applyStatus(s);
      screens.showOffline(false);
    }
  } catch {
    screens.showOffline(true);
    next = RETRY_MS;
  } finally {
    state.checking = false;
    state.statusTimer = setTimeout(checkStatus, next);
  }
}

function applyStatus(s) {
  screens.setStatus(s);
  if (Number(s.confirm_seconds) > 0) state.confirmSeconds = Number(s.confirm_seconds);
  const st = Date.parse(s.server_time);
  if (!Number.isNaN(st)) {
    state.clockOffset = st - Date.now();
    screens.startClock(now); // re-render immediately with the synced time
  }
}

// ---- input ---------------------------------------------------------------
const keypad = createKeypad({
  root: document.getElementById('keypad'),
  display: document.getElementById('pin-display'),
  onSubmit: (pin) => doPunch('pin', pin),
  onPress: () => sounds.click(),
});

const reader = createBadgeReader({
  onBadge(value) {
    if (state.busy) return;
    keypad.clear();
    doPunch('badge', value.trim());
  },
  onKey(key) {
    if (state.busy || screens.isOffline()) return;
    if (screens.isResultShown()) {
      screens.hideResult(true);
      if (!/^[0-9]$/.test(key)) return; // Enter/Esc just dismiss; a digit starts a new PIN
    }
    if (/^[0-9]$/.test(key)) keypad.press(key);
    else if (key === 'Enter') keypad.press('ok');
    else if (key === 'Backspace') keypad.press('back');
    else if (key === 'Escape' || key === 'Delete') keypad.press('clear');
  },
});

document.addEventListener('keydown', (e) => {
  sounds.unlock();
  if (e.ctrlKey || e.altKey || e.metaKey) {
    // block browser zoom / print / find shortcuts on the kiosk
    if (/^[-+=0pfs]$/i.test(e.key)) e.preventDefault();
    return;
  }
  if (e.key === 'Tab' || e.key === ' ') { e.preventDefault(); return; }
  if (e.repeat) { e.preventDefault(); return; } // held key would look like a fast burst
  if (e.key.length === 1 || ['Enter', 'Backspace', 'Escape', 'Delete'].includes(e.key)) {
    e.preventDefault();
    reader.handleKey(e.key);
  }
}, true);

// Tap anywhere on the result screen to dismiss it.
document.getElementById('result').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  screens.hideResult(true);
});

// Kiosk hardening: no context menu, selection, drag, pinch or ctrl+wheel zoom.
for (const ev of ['contextmenu', 'selectstart', 'dragstart', 'gesturestart']) {
  document.addEventListener(ev, (e) => e.preventDefault());
}
document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('pointerdown', () => sounds.unlock(), true);

// ---- start ----------------------------------------------------------------
screens.startClock(now);
checkStatus();
