// Print preview page (manager). No Node, no preload: the main process passes the state in the query
// string (pdf file URL, page count) and updates the status via window.preview.set(). Buttons change the
// URL hash (#print-<n>, #save-<n>, #close-<n>), which the main process watches (like the splash Retry).
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  let state = {};
  try { state = JSON.parse(new URLSearchParams(location.search).get('state')) || {}; } catch { /* empty */ }
  $('pages').textContent = state.pagesLabel || '';
  // Chromium's PDF viewer, without its own toolbar (its download/print buttons would bypass ours).
  // Whole pages by default; "Fit to width" makes the text larger.
  let fitWidth = false;
  function show() {
    if (!state.pdf) return;
    const embed = document.createElement('embed');
    embed.type = 'application/pdf';
    embed.src = `${state.pdf}#toolbar=0&navpanes=0&view=${fitWidth ? 'FitH' : 'Fit'}`;
    embed.title = 'Pages to print';
    $('doc').replaceChildren(embed);
    $('fit').textContent = fitWidth ? 'Whole pages' : 'Fit to width';
  }
  show();
  $('fit').addEventListener('click', () => { fitWidth = !fitWidth; show(); });
  const ask = (what) => { location.hash = `${what}-${Date.now()}`; };
  for (const id of ['print', 'save', 'close']) $(id).addEventListener('click', () => ask(id));
  function set(s) {
    $('status').textContent = s.status || '';
    $('status').classList.toggle('error', Boolean(s.error));
    for (const id of ['print', 'save']) $(id).disabled = Boolean(s.busy);
  }
  window.preview = { set };
  $('print').focus();
})();
