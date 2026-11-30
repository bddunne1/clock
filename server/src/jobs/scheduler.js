// Minute-tick scheduler: auto clock-out, nightly backup, session cleanup.
import { runAutoClockout } from './autoClockout.js';
import { maybeRunScheduledBackup } from './backup.js';
import { purgeExpiredSessions } from '../services/sessions.js';

export function tick(ctx) {
  const jobs = [
    ['auto clock-out', () => runAutoClockout(ctx)],
    ['backup', () => maybeRunScheduledBackup(ctx)],
    ['session purge', () => purgeExpiredSessions(ctx)],
  ];
  for (const [name, fn] of jobs) {
    try {
      fn();
    } catch (err) {
      console.error(`[punchclock] ${name} job failed:`, err);
    }
  }
}

/** Start ticking (runs once immediately). Returns stop(). */
export function startScheduler(ctx, { intervalMs = 60_000 } = {}) {
  tick(ctx);
  const timer = setInterval(() => tick(ctx), intervalMs);
  return () => clearInterval(timer);
}
