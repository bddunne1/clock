// Fetch wrapper for the PunchClock JSON API. 401 UNAUTHENTICATED → #/login.

export class ApiError extends Error {
  constructor(status, code, message, body) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
    this.body = body || {};
  }
}

const FRIENDLY = {
  BAD_LOGIN: 'Wrong username or password.',
  RATE_LIMITED: 'Too many login attempts. Wait a minute and try again.',
  UNAUTHENTICATED: 'Your session has expired. Please log in again.',
  ALREADY_SETUP: 'Setup has already been completed. Please log in.',
  FORBIDDEN_IP: 'This action is only allowed from the kiosk PC itself.',
  DUPLICATE_BADGE: 'That badge is already assigned to another employee.',
  DUPLICATE_PIN: 'That PIN is already used by another active employee.',
  DUPLICATE_CODE: 'That employee code is already used by another employee.',
  INVALID_PIN: 'PIN must be 4–6 digits.',
  EMPLOYEE_INACTIVE: 'Reactivate this employee to give them a badge or PIN.',
  REASON_REQUIRED: 'A reason is required for this change.',
  INVALID_RANGE: 'Clock-out must be after clock-in, and times cannot be in the future.',
  OVERLAP: 'This overlaps another time entry for the same employee.',
  ALREADY_OPEN: 'This employee already has an open (not clocked-out) entry.',
  LAST_ADMIN: 'You cannot delete the last remaining admin.',
  CANNOT_DELETE_SELF: 'You cannot delete your own account.',
  DUPLICATE_USERNAME: 'That username is already taken.',
  BACKUP_FAILED: 'Backup failed.',
  INVALID_SETTING: 'One of the settings is not valid.',
  DUPLICATE_HOLIDAY: 'There is already a holiday on this date.',
  INVALID_HOLIDAY: 'Check the holiday date, name and hours.',
  INVALID_PTO: 'Check the PTO date, hours and note.',
  PTO_WARNINGS: 'Check the warnings, then choose Save anyway.',
  INVALID_VACATION: 'Check the vacation date, days and note.',
  VACATION_WARNINGS: 'Check the warnings, then choose Save anyway.',
  NOT_FOUND: 'Not found.',
};

export function errorText(err) {
  if (!(err instanceof ApiError)) return 'Cannot reach the PunchClock server. Check that it is running.';
  if ((err.code === 'INVALID_SETTING' || err.code === 'BACKUP_FAILED') && err.body.message) return err.body.message;
  return FRIENDLY[err.code] || err.body.message || err.message || 'Something went wrong.';
}

export function qs(params) {
  if (!params) return '';
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.set(k, v);
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

export async function api(method, path, body) {
  const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, opts);
  } catch (e) {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) fail(res, data);
  return data;
}

/** Throw the ApiError for a failed response; 401 UNAUTHENTICATED also sends the user to #/login. */
function fail(res, data) {
  const code = data && data.error;
  if (res.status === 401 && code === 'UNAUTHENTICATED' && !location.hash.startsWith('#/login')) {
    const back = location.hash && !location.hash.startsWith('#/setup') ? location.hash : '';
    sessionStorage.setItem('pc_return', back);
    location.hash = '#/login';
  }
  throw new ApiError(res.status, code, data && data.message, data);
}

export const get = (path, params) => api('GET', path + qs(params));
export const post = (path, body = {}) => api('POST', path, body);
export const patch = (path, body) => api('PATCH', path, body);
export const del = (path, body) => api('DELETE', path, body);

/** URL (for <a href>) of an export endpoint (only timesheet.xlsx since 2026-12-02). */
export const exportUrl = (name, params) => `/api/admin/export/${name}${qs(params)}`;

/**
 * Download an export file. Checks the session first: if it has expired, api() sends the user to
 * #/login instead of the browser saving the JSON 401 body as the file.
 */
export async function downloadFile(url) {
  await get('/admin/me');
  // Fetched as a blob so an error is shown as a message (never saved as the file) and the server's
  // Content-Disposition filename is kept (timesheet-<start>-to-<end>.xlsx).
  let res;
  try { res = await fetch(url, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'NETWORK', 'Network error'); }
  if (!res.ok) { let data = null; try { data = await res.json(); } catch { /* not JSON */ } fail(res, data); }
  const name = /filename="?([^";]+)"?/i.exec(res.headers.get('Content-Disposition') || '')?.[1] || url.split('?')[0].split('/').pop();
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}
