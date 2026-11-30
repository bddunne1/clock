// Keyboard-wedge badge reader detection. Pure: no DOM, injectable clock/timers.
//
// Feed every key with reader.handleKey(key) where key is a single printable
// character, or a named key ("Enter", "Backspace", "Escape", ...).
// - A burst of >= minLength chars, each arriving < interKeyMs after the previous,
//   ended by Enter or by idleMs of silence  -> onBadge(value)
// - Anything else (slow human typing, short fast bursts) -> onKey(key) per key,
//   in the original order. A lone char is held at most interKeyMs before release.

export function createBadgeReader({
  onBadge,
  onKey,
  interKeyMs = 50,   // max gap between chars of a scan
  idleMs = 100,      // silence that ends a scan without Enter
  minLength = 4,     // min chars for a scan
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  let buf = [];       // pending printable chars of a possible burst
  let lastAt = 0;     // time of last buffered char
  let timer = null;

  function cancelTimer() {
    if (timer !== null) { clearTimer(timer); timer = null; }
  }

  // Resolve the pending buffer: badge if it qualifies, else release as keys.
  function finish() {
    cancelTimer();
    const chars = buf;
    buf = [];
    if (!chars.length) return false;
    if (chars.length >= minLength) {
      onBadge && onBadge(chars.join(''));
      return true;
    }
    for (const c of chars) onKey && onKey(c);
    return false;
  }

  function arm() {
    cancelTimer();
    // A lone char is probably a human: release it quickly. A burst waits for idle.
    timer = setTimer(() => { timer = null; finish(); }, buf.length === 1 ? interKeyMs : idleMs);
  }

  function handleKey(key) {
    const t = now();
    if (typeof key !== 'string' || !key) return;

    if (key === 'Enter') {
      if (buf.length && t - lastAt <= idleMs && buf.length >= minLength) {
        finish(); // scan terminated by Enter (Enter itself is swallowed)
        return;
      }
      finish();
      onKey && onKey('Enter');
      return;
    }

    if (key.length !== 1) { // named key: flush pending chars first, keep order
      finish();
      onKey && onKey(key);
      return;
    }

    if (buf.length && t - lastAt >= interKeyMs) finish(); // gap too long: new sequence
    buf.push(key);
    lastAt = t;
    arm();
  }

  return {
    handleKey,
    reset() { cancelTimer(); buf = []; },
    get pending() { return buf.join(''); },
  };
}
