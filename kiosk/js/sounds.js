// Feedback tones generated with WebAudio (no audio files, works offline).

let ctx = null;

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(ac, freq, start, dur, { type = 'sine', gain = 0.25 } = {}) {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t0 = ac.currentTime + start;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function play(fn) {
  try { const ac = audio(); if (ac) fn(ac); } catch { /* sound is best-effort */ }
}

// Rising two-note chime for clock in.
export const chimeIn = () => play((ac) => { tone(ac, 784, 0, 0.35); tone(ac, 1047, 0.14, 0.5); });
// Falling two-note chime for clock out.
export const chimeOut = () => play((ac) => { tone(ac, 1047, 0, 0.35); tone(ac, 784, 0.14, 0.5); });
// Low double buzz for errors.
export const buzz = () => play((ac) => {
  tone(ac, 150, 0, 0.18, { type: 'square', gain: 0.12 });
  tone(ac, 150, 0.24, 0.22, { type: 'square', gain: 0.12 });
});
// Short soft click for keypad presses.
export const click = () => play((ac) => tone(ac, 1800, 0, 0.03, { type: 'triangle', gain: 0.06 }));

// Call from any user gesture so later sounds are allowed by autoplay policy.
export function unlock() { play(() => {}); }
