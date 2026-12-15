// Repeat-read buffer for the badge reader. Pure: no DOM, injectable clock.
//
// A wedge reader can deliver the same card twice (card lingers on the reader,
// reader repeat). After a successful badge punch, further reads of the SAME
// badge are ignored for a buffer window, so the "Clocked in/out" confirmation
// is not replaced by the server's TOO_SOON error. Other badges are unaffected.

// Minimum buffer after a successful badge punch. The effective window is the
// longer of this and the confirmation time (confirm_seconds).
export const REPEAT_BUFFER_MS = 10000;

// Same normalization the punch call uses (main.js trims the badge value).
export const normalizeBadge = (v) => String(v ?? '').trim();

export const repeatWindowMs = (confirmSeconds) =>
  Math.max(REPEAT_BUFFER_MS, (Number(confirmSeconds) > 0 ? Number(confirmSeconds) : 0) * 1000);

// windowMs: number or () => number (read at check time, so a confirm_seconds
// change from the status poll applies). now: () => ms.
export function createRepeatGuard({ windowMs = REPEAT_BUFFER_MS, now = () => Date.now() } = {}) {
  let last = null; // { value, at } of the last successful badge punch
  const win = () => (typeof windowMs === 'function' ? windowMs() : windowMs);

  // True while `value` is the badge of the last successful punch and the window is open.
  function isRecent(value) {
    if (!last) return false;
    const v = normalizeBadge(value);
    if (!v || v !== last.value) return false;
    const age = now() - last.at;
    return age >= 0 && age < win();
  }

  return {
    // Should this badge read be dropped silently (no sound, no screen, no API call)?
    shouldIgnore: isRecent,
    // Call after a successful badge punch.
    recordSuccess(value) {
      const v = normalizeBadge(value);
      if (v) last = { value: v, at: now() };
    },
    // A TOO_SOON for the badge that just punched successfully (racing reads):
    // keep the confirmation instead of showing the error.
    keepConfirmation(value, errorCode) {
      return errorCode === 'TOO_SOON' && isRecent(value);
    },
    reset() { last = null; },
  };
}
