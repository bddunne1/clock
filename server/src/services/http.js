// HTTP error type + small request helpers shared by routes.

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const fail = (status, code, message, extra) => {
  throw new HttpError(status, code, message, extra);
};

export const badRequest = (message, extra) => fail(400, 'BAD_REQUEST', message, extra);

/** Express error middleware → { error, message, ...extra }. */
export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'BAD_REQUEST', message: 'Request body is not valid JSON' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'BAD_REQUEST', message: 'Request body too large' });
  }
  console.error('[punchclock] unhandled error:', err);
  res.status(500).json({ error: 'INTERNAL', message: 'Something went wrong on the server' });
}

export function parseId(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(404, 'NOT_FOUND', 'Not found');
  return n;
}

export function requireReason(body) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason) fail(400, 'REASON_REQUIRED', 'A reason is required for this change');
  return reason;
}

/** Optional trimmed string; '' → null; undefined stays undefined. */
export function optStr(v, field, max = 200) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string' && typeof v !== 'number') badRequest(`${field} must be text`, { field });
  const s = String(v).trim();
  if (s.length > max) badRequest(`${field} is too long (max ${max})`, { field });
  return s === '' ? null : s;
}

export function parseBool(v, field) {
  if (v === true || v === 1 || v === '1' || v === 'true') return true;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  return badRequest(`${field} must be true or false`, { field });
}
