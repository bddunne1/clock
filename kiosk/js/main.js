// Kiosk entry point: wires input (badge reader, keypad, keyboard), API and screens.
import * as api from './api.js';
import { createBadgeReader } from './badge-reader.js';
import { createKeypad } from './keypad.js';
import { createRepeatGuard, normalizeBadge, repeatWindowMs } from './repeat-guard.js';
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

// Same badge read again right after a successful punch (card lingers / reader
// repeat) is ignored: window = max(REPEAT_BUFFER_MS, confirm time).
const repeatGuard = createRepeatGuard({ windowMs: () => repeatWindowMs(state.confirmSeconds) });

// ---- errors: heading = what happened, detail = what to do ----------------
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const AGAIN = 'Your punch wasn’t recorded. Try again.';

const ERRORS = {
  UNKNOWN_BADGE: ["We don’t recognize that badge", 'Enter your PIN, or ask a manager to set up your badge.'],
  WRONG_PIN: ["That PIN didn’t match", 'Check the number and try again, or hold your badge to the reader.'],
  INACTIVE: ['This account is turned off', 'Ask a manager to turn it back on before you clock in.'],
  TOO_SOON: ['You just clocked in or out', 'Your last punch is saved. Wait a minute before you punch again.'],
  LOCKED_OUT: ['Too many wrong PINs', 'PIN entry is paused for a moment. Use your badge, or wait and try again.'],
  FORBIDDEN_IP: ["This computer can’t record punches", 'Ask a manager to allow it under Settings in Admin.'],
  BAD_REQUEST: ['Your punch wasn’t recorded', 'Something went wrong. Try again.'],
  SERVER_ERROR: ['Your punch wasn’t recorded', 'The time clock had a problem. Try again.'],
  NETWORK: ["Can’t reach the time clock", AGAIN + ' If this keeps happening, tell a manager.'],
};

// Live countdowns built from the server's retry_after (seconds).
const COUNTDOWNS = {
  TOO_SOON: (s) => s > 0
    ? `Your last punch is saved. You can punch again in ${plural(s, 'second')}.`
    : 'You can punch again now.',
  LOCKED_OUT: (s) => s > 0
    ? `PIN entry is paused. Try again in ${plural(s, 'second')}, or use your badge.`
    : 'You can enter your PIN again now.',
};

function showError(code, extra = {}, onDone) {
  const [title, detail] = ERRORS[code] || ERRORS.SERVER_ERROR;
  const opts = { title, detail, seconds: Math.max(4, state.confirmSeconds) };
  const retry = Number(extra.retry_after);
  if (COUNTDOWNS[code] && retry > 0) {
    opts.countdownTo = Date.now() + retry * 1000;
    opts.countdownText = COUNTDOWNS[code];
  }
  sounds.buzz();
  screens.showResult('error', opts, onDone);
}

// ---- punching -----------------------------------------------------------
async function doPunch(method, value) {
  if (state.busy) return;
  if (screens.isOffline()) { sounds.buzz(); return; }
  state.busy = true;
  const isBadge = method === 'badge';
  // A same-badge request inside the repeat window (should not normally reach here)
  // leaves that badge's confirmation up until we know the outcome.
  const keepShown = isBadge && repeatGuard.shouldIgnore(value) && screens.isResultShown();
  if (!keepShown) screens.hideResult(false);
  screens.showBusy(true);
  try {
    const r = await api.punch(method, value);
    screens.showBusy(false);
    if (r.ok) {
      if (isBadge) repeatGuard.recordSuccess(value);
      showConfirm(r.data);
    } else if (isBadge && repeatGuard.keepConfirmation(value, r.error)) {
      // Racing read of the badge that just punched: keep the confirmation, silently.
    } else showError(ERRORS[r.error] ? r.error : (r.status >= 500 ? 'SERVER_ERROR' : 'BAD_REQUEST'), r);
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
    title: isIn ? 'Clocked in' : 'Clocked out',
    name: d.employee && d.employee.first_name,
    time: t,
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
        ? { title: ERRORS.FORBIDDEN_IP[0], text: ERRORS.FORBIDDEN_IP[1], alert: true }
        : { title: 'Reconnecting…', text: s.message || "The time clock server returned an error. Punches can’t be recorded until it’s fixed." });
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
  root: document.querySelector('.pad'), // keypad grid + the Clear button beside the dots
  display: document.getElementById('pin-display'),
  onSubmit: (pin) => doPunch('pin', pin),
  onPress: () => sounds.click(),
});

const reader = createBadgeReader({
  onBadge(raw) {
    const value = normalizeBadge(raw);
    if (state.busy) return; // this (or another) punch is in flight
    if (repeatGuard.shouldIgnore(value)) return; // repeat read: silent, no screen change
    keypad.clear();
    doPunch('badge', value);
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
