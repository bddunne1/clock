// Demo-only: answers the app's /api/* calls in the browser instead of a real server.
// Loaded as the first script of kiosk/index.html and admin/index.html in the demo build.
(function () {
  var realFetch = window.fetch.bind(window);
  var own = null;
  function server() {
    try { if (window.parent !== window && window.parent.__pcDemoReady) return window.parent.__pcDemoReady; } catch (e) { /* not same origin */ }
    if (!own) own = import('./demo-mock.js').then(function (mod) { return mod.createDemo(); });
    return own;
  }
  var clone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  window.fetch = async function (input, init) {
    init = init || {};
    var url = new URL(typeof input === 'string' ? input : input.url, location.href);
    var at = url.pathname.indexOf('/api/');
    if (at < 0) return realFetch(input, init);
    var path = url.pathname.slice(at);
    var method = (init.method || (input && input.method) || 'GET').toUpperCase();
    var q = {}; url.searchParams.forEach(function (v, k) { q[k] = v; });
    var body = {};
    if (typeof init.body === 'string' && init.body) { try { body = JSON.parse(init.body); } catch (e) { body = {}; } }
    var srv = await server();
    await new Promise(function (r) { setTimeout(r, 90); }); // feel like a network call
    var res = clone(srv.handle(method, path, q, body)) || {};
    var status = res.status || 200;
    var text = status === 204 ? null : (res.raw != null ? res.raw : JSON.stringify(res.body || {}));
    return new Response(text, { status: status, headers: { 'Content-Type': res.contentType || 'application/json' } });
  };

  // Downloads are blocked in the demo frame: show CSV exports on screen instead.
  document.addEventListener('click', async function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href*="/api/admin/export/"]');
    if (!a) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var href = a.getAttribute('href');
    var text = await (await window.fetch(href)).text();
    var name = new URL(href, location.href).pathname.split('/').pop();
    try { if (window.parent !== window && window.parent.__pcShowCsv) return window.parent.__pcShowCsv(name, text); } catch (err) { /* standalone */ }
    var box = document.createElement('pre');
    box.textContent = name + '\n\n' + text + '\n(click to close)';
    box.style.cssText = 'position:fixed;inset:5%;z-index:9999;overflow:auto;margin:0;padding:24px;background:#0F1A2B;color:#E8EDF5;border:1px solid #2A3A57;border-radius:8px;font:14px/1.5 monospace';
    box.onclick = function () { box.remove(); };
    document.body.append(box);
  }, true);
})();
