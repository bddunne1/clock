// CSV building (RFC 4180, CRLF). Text cells are guarded against spreadsheet formula injection.

export function cell(value, { text = false } = {}) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Mark a value as free text (gets formula-injection guard). */
export const text = (v) => ({ v, text: true });

/** header: string[]; rows: arrays of primitives or text(...) cells. */
export function toCsv(header, rows) {
  const line = (r) => r.map((c) => (c && typeof c === 'object' ? cell(c.v, c) : cell(c))).join(',');
  return [header.map((h) => cell(h)).join(','), ...rows.map(line)].join('\r\n') + '\r\n';
}
