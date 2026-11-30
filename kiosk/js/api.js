// Kiosk API client (docs/API.md §Kiosk). Never buffers punches.

const TIMEOUT_MS = 8000;

// Thrown when the server cannot be reached (network down, timeout, server restarting).
export class NetworkError extends Error {
  constructor(message) { super(message); this.name = 'NetworkError'; }
}

async function request(path, { method = 'GET', body } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new NetworkError(e && e.name === 'AbortError' ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON (e.g. proxy error page) */ }
  return { ok: res.ok, status: res.status, data: data || {} };
}

// -> { company_name, announcement, server_time, confirm_seconds }
// Throws NetworkError on network failure or 5xx; returns { error } object on 4xx.
export async function getStatus() {
  const r = await request('/api/kiosk/status');
  if (r.status >= 500) throw new NetworkError('server ' + r.status);
  if (!r.ok) return { error: r.data.error || 'HTTP_' + r.status, message: r.data.message };
  return r.data;
}

// -> { ok: true, data } on success, { ok: false, status, error, message, retry_after } otherwise.
// Throws NetworkError if the server is unreachable.
export async function punch(method, value) {
  const r = await request('/api/kiosk/punch', { method: 'POST', body: { method, value } });
  if (r.ok) return { ok: true, data: r.data };
  if (r.status >= 502) throw new NetworkError('server ' + r.status);
  return {
    ok: false,
    status: r.status,
    error: r.data.error || (r.status >= 500 ? 'SERVER_ERROR' : 'HTTP_' + r.status),
    message: r.data.message || '',
    retry_after: r.data.retry_after,
  };
}
