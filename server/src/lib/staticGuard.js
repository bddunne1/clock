// Which static URL paths must never be served (pure; no HTTP imports).
// Normalizes like Windows would resolve the path (case-insensitive, `\` = `/`, trailing dots/spaces
// dropped) so `/Admin/TEST./x` or `/admin/%74est/x` cannot slip past. Any `:` (NTFS alternate data
// streams, e.g. `CLAUDE.md::$DATA`) or `~` (8.3 short names, e.g. `TEST~1`) is refused outright.

const NTFS_ALIAS = /[:~]/;
// SQLite database files (and their WAL/SHM/journal side files) are never served, wherever they are.
const DB_FILE = /\.(db|sqlite3?)(-wal|-shm|-journal)?$/;

/** Split a URL path into normalized lowercase segments, or null if it cannot be decoded. */
export function staticSegments(urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  return p
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.replace(/[. ]+$/, '').toLowerCase())
    .filter(Boolean);
}

/** True when the path is a test dir, an agent notes file, a database file, or a non-font/non-CSS file under /shared. */
export function isBlockedStaticPath(urlPath) {
  if (NTFS_ALIAS.test(urlPath)) return true;
  const segs = staticSegments(urlPath);
  if (!segs) return true;
  if (segs.some((s) => NTFS_ALIAS.test(s))) return true;
  if (segs.at(-1) === 'claude.md') return true;
  if (DB_FILE.test(segs.at(-1) ?? '')) return true;
  if (segs[0] === 'test') return true; // kiosk/test
  if (segs[0] === 'admin' && segs[1] === 'test') return true; // admin/test
  if (segs[0] === 'shared') {
    const fonts = segs[1] === 'fonts' && segs.length > 2;
    const css = segs.length > 1 && segs.at(-1).endsWith('.css');
    return !(fonts || css);
  }
  return false;
}
