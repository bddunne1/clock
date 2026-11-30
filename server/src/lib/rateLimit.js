// In-memory sliding-window failure counter with optional lockout.
// Windows are measured on a monotonic clock (`mono`, ms), so a wall-clock change (time sync, DST,
// manual correction) can neither extend nor cut short a lockout.
import { performance } from 'node:perf_hooks';

/** Real monotonic clock in ms. */
export const monotonicNow = () => performance.now();

/**
 * Monotonic ms derived from an (injected, possibly fake) wall clock: backward jumps are ignored,
 * forward jumps count. Used when a test clock is injected so limiter windows follow fake time.
 */
export function monotonicFrom(now) {
  let last = now().getTime();
  let mono = 0;
  return () => {
    const t = now().getTime();
    if (t > last) mono += t - last;
    last = t;
    return mono;
  };
}

export class FailureLimiter {
  /**
   * @param {{max:number, windowMs:number, lockMs?:number, mono?:()=>number, now?:()=>Date}} o
   * `mono` defaults to the real monotonic clock; given only an injected `now`, monotonicFrom(now).
   */
  constructor({ max, windowMs, lockMs = 0, mono, now }) {
    mono ??= now ? monotonicFrom(now) : monotonicNow;
    Object.assign(this, { max, windowMs, lockMs, mono });
    this.fails = new Map(); // key → [{ t, id, pending }]  (pending = reserved slot, attempt still running)
    this.locks = new Map(); // key → lock-until (mono ms)
    this.seq = 0;
  }

  #recent(key, t) {
    const list = (this.fails.get(key) || []).filter((x) => t - x.t < this.windowMs);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }

  #push(key, t, pending) {
    const list = this.#recent(key, t);
    const item = { t, id: ++this.seq, pending };
    list.push(item);
    this.fails.set(key, list);
    return list;
  }

  /** Seconds the caller must wait (0 = allowed). */
  blockedFor(key) {
    const t = this.mono();
    if (this.lockMs) {
      const until = this.locks.get(key) || 0;
      if (until > t) return Math.ceil((until - t) / 1000);
      this.locks.delete(key);
      return 0;
    }
    const list = this.#recent(key, t);
    return list.length >= this.max ? Math.max(1, Math.ceil((list[0].t + this.windowMs - t) / 1000)) : 0;
  }

  /** Record a failure. Returns seconds locked out as a result (0 = not locked). */
  fail(key) {
    const t = this.mono();
    const list = this.#push(key, t, false);
    if (this.lockMs && list.length >= this.max) {
      this.locks.set(key, t + this.lockMs);
      this.fails.delete(key);
      return Math.ceil(this.lockMs / 1000);
    }
    return 0;
  }

  /**
   * Reserve an attempt slot synchronously (counts like a failure) before async work, so parallel
   * requests can't all pass blockedFor(). Returns a token for commit()/succeed(), or 0 if blocked.
   * Only for limiters without lockMs. A slot never settled (e.g. thrown error) expires with the window.
   */
  reserve(key) {
    if (this.blockedFor(key)) return 0;
    return this.#push(key, this.mono(), true).at(-1).id;
  }

  /** The reserved attempt failed: its slot stays as a failure. */
  commit(key, token) {
    const item = (this.fails.get(key) || []).find((x) => x.id === token);
    if (item) item.pending = false;
  }

  /**
   * The reserved attempt succeeded: give its slot back and clear the key's earlier failures.
   * Slots of other attempts still in flight stay reserved.
   */
  succeed(key, token) {
    const list = (this.fails.get(key) || []).filter((x) => x.pending && x.id !== token);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
  }

  /** Give back one reserved slot only (earlier failures stay). */
  release(key, token) {
    const list = (this.fails.get(key) || []).filter((x) => x.id !== token);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
  }

  reset(key) {
    this.fails.delete(key);
    this.locks.delete(key);
  }
}
