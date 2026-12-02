// Startup banner text (pure). The bind address (e.g. 0.0.0.0) is not something a person can open
// in a browser, so the first line shows browsable URLs and the second the raw bind address,
// deliberately without "http://" so nobody pastes it.
import { isIPv6 } from 'node:net';

const WILDCARD = new Set(['', '0.0.0.0', '::', '[::]', '::0', '0:0:0:0:0:0:0:0']);

/** Host part of a URL: wildcard binds → localhost; IPv6 literals in brackets. */
export function urlHost(host) {
  const h = String(host ?? '').trim();
  if (WILDCARD.has(h)) return 'localhost';
  return isIPv6(h) ? `[${h}]` : h;
}

/** Bind address as host:port (IPv6 bracketed), no scheme. */
export function bindAddress(host, port) {
  const h = String(host ?? '').trim() || '0.0.0.0';
  return `${isIPv6(h) ? `[${h}]` : h}:${port}`;
}

/** Two log lines: what to open (people) and what we bound to (technical staff). */
export function startupLines({ version, host, port, dataDir }) {
  const base = `http://${urlHost(host)}:${port}`;
  const where = WILDCARD.has(String(host ?? '').trim()) ? ' on this PC' : '';
  return [
    `[punchclock] v${version} running. Open ${base}/ (kiosk) or ${base}/admin/ (admin)${where}  (data: ${dataDir})`,
    `[punchclock] listening on ${bindAddress(host, port)}`,
  ];
}
