// Splash page logic. The main process sets the state (window.splash.set) — no Node, no preload.
// "Try again" changes the URL hash (#retry-<n>), which the main process watches.
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  function set(s) {
    const error = s.state === 'error';
    document.body.classList.toggle('error', error);
    $('progress').hidden = error;
    $('retry').hidden = !error;
    $('hint').hidden = !error;
    if (!error) $('log').hidden = true;
    if (error) {
      // Texts come from the main process (startup.cjs serverErrorState); defaults for safety.
      $('title').textContent = s.title || 'Can’t reach the time clock server';
      $('text').textContent = s.text || `PunchClock couldn’t connect to the server on this PC (port ${s.port}).`;
      $('hint').textContent = s.hint || 'If this keeps happening, restart the PC or ask your manager to check the PunchClock service.';
      $('log').textContent = s.log || '';
      $('log').hidden = !s.log;
      document.body.dataset.kind = s.kind || '';
      if (document.activeElement !== $('retry')) $('retry').focus();
    } else {
      $('title').textContent = 'Starting PunchClock…';
      $('text').textContent = 'Waiting for the time clock server on this PC.';
      $('elapsed').textContent = s.elapsedS ? `Connecting… ${s.elapsedS} s` : 'Connecting…';
    }
  }
  $('retry').addEventListener('click', () => { location.hash = `retry-${Date.now()}`; });
  let initial = { state: 'wait' };
  try { initial = JSON.parse(new URLSearchParams(location.search).get('state')) || initial; } catch { /* default */ }
  set(initial);
  window.splash = { set };
})();
