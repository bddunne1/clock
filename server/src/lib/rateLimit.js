// In-memory sliding-window failure counter with optional lockout. Clock is injected.

export class FailureLimiter {
  /** @param {{max:number, windowMs:number, lockMs?:number, now:()=>Date}} o */
  constructor({ max, windowMs, lockMs = 0, now }) {
    Object.assign(this, { max, windowMs, lockMs, now });
    this.fails = new Map(); // key → [ms timestamps]
    this.locks = new Map(); // key → lock-until ms
  }

  #recent(key, t) {
    const list = (this.fails.get(key) || []).filter((x) => t - x < this.windowMs);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }

  /** Seconds the caller must wait (0 = allowed). */
  blockedFor(key) {
    const t = this.now().getTime();
    if (this.lockMs) {
      const until = this.locks.get(key) || 0;
      if (until > t) return Math.ceil((until - t) / 1000);
      this.locks.delete(key);
      return 0;
    }
    const list = this.#recent(key, t);
    return list.length >= this.max ? Math.max(1, Math.ceil((list[0] + this.windowMs - t) / 1000)) : 0;
  }

  /** Record a failure. Returns seconds locked out as a result (0 = not locked). */
  fail(key) {
    const t = this.now().getTime();
    const list = this.#recent(key, t);
    list.push(t);
    this.fails.set(key, list);
    if (this.lockMs && list.length >= this.max) {
      this.locks.set(key, t + this.lockMs);
      this.fails.delete(key);
      return Math.ceil(this.lockMs / 1000);
    }
    return 0;
  }

  /**
   * Reserve an attempt slot synchronously (counts like a failure) before async work, so parallel
   * requests can't all pass blockedFor(). Returns a token for release(), or 0 if blocked.
   * Only for limiters without lockMs.
   */
  reserve(key) {
    if (this.blockedFor(key)) return 0;
    const t = this.now().getTime();
    const list = this.#recent(key, t);
    list.push(t);
    this.fails.set(key, list);
    return t || 1;
  }

  /** Give back a reserved slot (the attempt succeeded). */
  release(key, token) {
    const list = this.fails.get(key);
    if (!list) return;
    const i = list.indexOf(token);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) this.fails.delete(key);
  }

  reset(key) {
    this.fails.delete(key);
    this.locks.delete(key);
  }
}
