// DOM rendering for the kiosk: idle info + clock, result (confirm/error), busy, offline.

const $ = (id) => document.getElementById(id);

const fmtHM = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

// Split a time into "2:02" and "PM" (dayPeriod is empty in 24-hour locales).
export function timeParts(d) {
  const parts = fmtHM.formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return { hm: `${get('hour')}:${get('minute')}`, ap: get('dayPeriod') };
}

// ---- idle info ---------------------------------------------------------
export function setStatus({ company_name, announcement, holiday }) {
  $('company').textContent = company_name || 'Time Clock';
  document.title = company_name ? `${company_name} time clock` : 'Time clock';
  const a = (announcement || '').trim();
  $('announcement-text').textContent = a;
  $('announcement').hidden = !a;
  const h = holiday && typeof holiday.name === 'string' ? holiday.name.trim() : '';
  $('holiday').textContent = h ? `${h}: office holiday` : '';
  $('holiday').hidden = !h;
}

// ---- clock -------------------------------------------------------------
let clockTimer = null;
export function startClock(now) {
  const tick = () => {
    const d = now();
    const { hm, ap } = timeParts(d);
    $('clock-hm').textContent = hm;
    $('clock-ap').textContent = ap;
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
// opts: { title, name, time (Date), detail, message, announcement, seconds, countdownTo, countdownText }
export function showResult(kind, opts, onDone) {
  hideResult(false);
  const el = $('result');
  void el.offsetWidth; // let display:none apply so the stamp animation replays
  el.className = 'result result-' + kind;
  $('result-title').textContent = opts.title || '';
  setText('result-name', opts.name);
  setTime(opts.time);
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

function setTime(d) {
  const el = $('result-time');
  el.textContent = '';
  el.hidden = !d;
  if (!d) return;
  const { hm, ap } = timeParts(d);
  el.append(hm);
  if (ap) {
    const s = document.createElement('span');
    s.className = 'ap';
    s.textContent = ap;
    el.append(s);
  }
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

export function showOffline(on, { title, text, alert = false } = {}) {
  if (on) {
    $('offline').classList.toggle('offline-alert', alert);
    $('offline-title').textContent = title || 'Reconnecting…';
    $('offline-text').textContent = text || "The time clock server isn’t responding. Punches can’t be recorded until it’s back.";
  }
  $('offline').hidden = !on;
}

export function isOffline() { return !$('offline').hidden; }
