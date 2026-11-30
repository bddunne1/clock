// Auto clock-out: close every open entry whose day's cutoff (auto_clockout_time, local) has passed.
// Idempotent; run every minute and at server start (catches entries left open while the server was down).
import { tx } from '../db/index.js';
import { ymd, addDays, atLocalTime } from '../lib/time.js';
import { loadSettings, audit } from '../services/store.js';

export const AUTO_REASON = 'Auto clock-out: missed punch';

/** Cutoff instant for an entry that started at clockIn: that day's cutoff, or the next day's if already past. */
export function cutoffFor(clockIn, hm) {
  const day = ymd(clockIn);
  const cutoff = atLocalTime(day, hm);
  return cutoff > clockIn ? cutoff : atLocalTime(addDays(day, 1), hm);
}

export function runAutoClockout(ctx) {
  const { db } = ctx;
  const now = ctx.now();
  const { auto_clockout_time: hm } = loadSettings(db);
  const open = db.prepare('SELECT * FROM time_entries WHERE clock_out IS NULL AND deleted_at IS NULL').all();
  let closed = 0;
  for (const e of open) {
    const cutoff = cutoffFor(new Date(e.clock_in), hm);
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
