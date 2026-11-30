// Client IP normalization + allow-list matching (exact IPs and IPv4 CIDR).
import { isIP } from 'node:net';

export function normalizeIp(ip) {
  if (!ip) return '';
  let s = String(ip).trim().toLowerCase();
  if (s.startsWith('::ffff:') && isIP(s.slice(7)) === 4) s = s.slice(7);
  return s;
}

const v4ToInt = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);

export function isValidAllowEntry(entry) {
  if (typeof entry !== 'string') return false;
  const [addr, bits, extra] = entry.trim().split('/');
  if (extra !== undefined) return false;
  if (bits === undefined) return isIP(addr) !== 0;
  return isIP(addr) === 4 && /^\d{1,2}$/.test(bits) && Number(bits) <= 32;
}

export function ipAllowed(ip, allowList) {
  const c = normalizeIp(ip);
  for (const raw of allowList || []) {
    const entry = String(raw).trim().toLowerCase();
    if (!entry.includes('/')) {
      if (normalizeIp(entry) === c) return true;
      continue;
    }
    const [addr, bitsStr] = entry.split('/');
    if (isIP(c) !== 4 || isIP(addr) !== 4) continue;
    const bits = Number(bitsStr);
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((v4ToInt(c) & mask) === (v4ToInt(addr) & mask)) return true;
  }
  return false;
}

export function isLoopback(ip) {
  const c = normalizeIp(ip);
  return c === '::1' || c.startsWith('127.');
}
