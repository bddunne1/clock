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
    if (error) {
      $('title').textContent = 'Can’t reach the time clock server';
      $('text').textContent = s.manager
        ? 'The manager pages couldn’t be loaded because the PunchClock server on this PC isn’t answering.'
        : `PunchClock couldn’t connect to the server on this PC (port ${s.port}). It may still be starting, or the PunchClock service is stopped.`;
      $('hint').textContent = 'If this keeps happening, restart the PC or ask your manager to check the PunchClock service.';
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
