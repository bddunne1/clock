// DOM rendering for the kiosk: idle info + clock, result (confirm/error), busy, offline.

const $ = (id) => document.getElementById(id);

const ICONS = {
  in: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 7 9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5zm9 12h-8v2h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-8v2h8v14z"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m17 7-1.4 1.4 2.6 2.6H8v2h10.2l-2.6 2.6L17 17l5-5-5-5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4V5z"/></svg>',
  error: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>',
};

const fmtHM = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function formatTime(d) { return fmtTime.format(d); }

// ---- idle info ---------------------------------------------------------
export function setStatus({ company_name, announcement }) {
  $('company').textContent = company_name || 'Time Clock';
  document.title = (company_name || 'Time') + ' · Time Clock';
  const a = (announcement || '').trim();
  $('announcement-text').textContent = a;
  $('announcement').hidden = !a;
}

// ---- clock -------------------------------------------------------------
let clockTimer = null;
export function startClock(now) {
  const tick = () => {
    const d = now();
    const parts = fmtHM.formatToParts(d);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    $('clock-hm').textContent = `${get('hour')}:${get('minute')}`;
    $('clock-s').textContent = get('second');
    $('clock-ap').textContent = get('dayPeriod');
    $('date').textContent = fmtDate.format(d);
    clockTimer = setTimeout(tick, 1000 - (d.getTime() % 1000) + 5);
  };
  clearTimeout(clockTimer);
  tick();
}

// ---- result screen -----------------------------------------------------
let resultTimer = null;
let countdownTimer = null;
let resultDone = null;

// kind: 'in' | 'out' | 'error'
// opts: { title, name, time, detail, message, announcement, seconds, countdownTo, countdownText }
export function showResult(kind, opts, onDone) {
  hideResult(false);
  const el = $('result');
  el.className = 'result result-' + kind;
  $('result-icon').innerHTML = ICONS[kind];
  $('result-title').textContent = opts.title || '';
  setText('result-name', opts.name);
  setText('result-time', opts.time);
  setText('result-detail', opts.detail);
  setNote('result-message', opts.message);
  setNote('result-announcement', opts.announcement);
  el.hidden = false;

  // countdown text, e.g. "Try again in 27 seconds."
  if (opts.countdownTo && opts.countdownText) {
    const upd = () => {
      const s = Math.max(0, Math.ceil((opts.countdownTo - Date.now()) / 1000));
      $('result-detail').textContent = opts.countdownText(s);
    };
    upd();
    countdownTimer = setInterval(upd, 250);
  }

  const ms = Math.max(1, opts.seconds || 4) * 1000;
  const bar = $('result-bar-fill');
  bar.style.transition = 'none';
  bar.style.transform = 'scaleX(1)';
  void bar.offsetWidth;
  bar.style.transition = `transform ${ms}ms linear`;
  bar.style.transform = 'scaleX(0)';

  resultDone = onDone || null;
  resultTimer = setTimeout(() => hideResult(true), ms);
}

export function hideResult(notify = true) {
  clearTimeout(resultTimer);
  clearInterval(countdownTimer);
  resultTimer = countdownTimer = null;
  const wasShown = !$('result').hidden;
  $('result').hidden = true;
  const cb = resultDone;
  resultDone = null;
  if (notify && wasShown && cb) cb();
}

export function isResultShown() { return !$('result').hidden; }

function setText(id, v) {
  const el = $(id);
  el.textContent = v || '';
  el.hidden = !v;
}

function setNote(id, v) {
  const el = $(id);
  const t = (v || '').trim();
  el.textContent = t;
  el.hidden = !t;
}

// ---- busy / offline overlays ------------------------------------------
let busyTimer = null;
export function showBusy(on) {
  clearTimeout(busyTimer);
  if (on) busyTimer = setTimeout(() => { $('busy').hidden = false; }, 250); // avoid flicker on fast replies
  else $('busy').hidden = true;
}

export function showOffline(on, { title, text } = {}) {
  if (on) {
    $('offline-title').textContent = title || 'Reconnecting…';
    $('offline-text').textContent = text || "The time clock server is not responding. Punches can't be recorded right now.";
  }
  $('offline').hidden = !on;
}

export function isOffline() { return !$('offline').hidden; }
