// Auto clock-out: close every open entry whose cutoff (auto_clockout_time, local) has passed.
// Idempotent; run every minute and at server start (catches entries left open while the server was down).
// Cutoff rules (docs/API.md "QA round 2 rules"):
// - The cutoff is the first wall-clock occurrence of the time after clock-in (DST-aware, see nextLocalTime).
// - Changes to the time are kept in a short history (internal key HISTORY_KEY) and replayed per entry:
//   a change whose new time is still ahead for the entry replaces its pending cutoff (latest change rules);
//   a change to a time already passed for the entry is never retroactive, and the entry closes at whichever
//   comes first: its pending (old) cutoff or the new time's next occurrence. A cutoff already passed at the
//   moment of a change still applies.
// - In any case an entry closes no later than 24 h after clock-in.
import { tx } from '../db/index.js';
import { nextLocalTime } from '../lib/time.js';
import { loadSettings, saveSettings, getInternal, audit } from '../services/store.js';

export const AUTO_REASON = 'Auto clock-out: missed punch';
export const HISTORY_KEY = '_auto_clockout_changes';
export const MAX_OPEN_MS = 24 * 3600_000;
const HISTORY_MAX = 50;

/** Call when auto_clockout_time changes (after saving it). `from` = previous time, if known. */
export function noteAutoClockoutChange(db, now, from = null) {
  const to = loadSettings(db).auto_clockout_time;
  const list = Array.isArray(getInternal(db, HISTORY_KEY)) ? getInternal(db, HISTORY_KEY) : [];
  list.push({ at: now.toISOString(), from, to });
  saveSettings(db, { [HISTORY_KEY]: list.slice(-HISTORY_MAX) });
}

/** First cutoff instant after clockIn for time hm (no setting changes considered). */
export const cutoffFor = (clockIn, hm) => nextLocalTime(clockIn, hm);

/**
 * Cutoff for an entry clocked in at `clockIn`, given the current time hm and the change history
 * ([{at: ms, from, to}] sorted by at). Pure.
 */
export function entryCutoff(clockIn, hm, changes) {
  const c = clockIn.getTime();
  const later = changes.filter((x) => x.at > c);
  const hm0 = later.length ? later[0].from : hm;
  let pending = hm0 ? nextLocalTime(clockIn, hm0).getTime() : Infinity;
  for (const { at, to } of later) {
    if (pending <= at) break; // already due before this change: it still applies
    const fromIn = nextLocalTime(clockIn, to).getTime();
    pending = fromIn > at ? fromIn : Math.min(pending, nextLocalTime(new Date(at), to).getTime());
  }
  return new Date(Math.min(pending, c + MAX_OPEN_MS));
}

function loadChanges(db, nowMs) {
  const raw = getInternal(db, HISTORY_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => ({ at: Date.parse(x?.at), from: x?.from ?? null, to: x?.to }))
    // A change stamped in the future means the clock was set back: ignore it rather than stall closing.
    .filter((x) => Number.isFinite(x.at) && x.at <= nowMs && typeof x.to === 'string')
    .sort((a, b) => a.at - b.at);
}

export function runAutoClockout(ctx) {
  const { db } = ctx;
  const now = ctx.now();
  const { auto_clockout_time: hm } = loadSettings(db);
  const changes = loadChanges(db, now.getTime());
  const open = db.prepare('SELECT * FROM time_entries WHERE clock_out IS NULL AND deleted_at IS NULL').all();
  let closed = 0;
  for (const e of open) {
    const cutoff = entryCutoff(new Date(e.clock_in), hm, changes);
    if (now < cutoff) continue;
    const out = cutoff.toISOString();
    const ts = now.toISOString();
    tx(db, () => {
      db.prepare(`UPDATE time_entries SET clock_out = ?, out_source = 'auto', auto_closed = 1, flagged = 1,
        flag_reason = ?, updated_at = ? WHERE id = ? AND clock_out IS NULL`).run(out, AUTO_REASON, ts, e.id);
      audit(db, {
        ts, action: 'entry.auto_close', entity: 'entry', entityId: e.id,
        before: { clock_in: e.clock_in, clock_out: null },
        after: { clock_in: e.clock_in, clock_out: out, auto_closed: true, flagged: true },
        reason: AUTO_REASON,
      });
    });
    closed++;
  }
  return closed;
}
