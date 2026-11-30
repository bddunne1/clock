// On-screen PIN keypad + masked display. Touch, mouse and physical keyboard all
// end up in press(key) with key = '0'..'9' | 'clear' | 'back' | 'ok'.

export const PIN_MIN = 4;
export const PIN_MAX = 6;
const AUTO_CLEAR_MS = 20000; // forget a half-typed PIN after 20 s idle

export function createKeypad({ root, display, onSubmit, onPress }) {
  let pin = '';
  let idleTimer = null;
  let enabled = true;

  function render() {
    display.innerHTML = '';
    const slots = Math.max(PIN_MIN, pin.length);
    for (let i = 0; i < slots; i++) {
      const d = document.createElement('span');
      d.className = 'dot' + (i < pin.length ? ' filled' : '');
      display.appendChild(d);
    }
    display.classList.toggle('has-pin', pin.length > 0);
    display.setAttribute('aria-label', pin.length ? `${pin.length} digits entered` : 'No PIN entered');
    root.querySelector('[data-key="ok"]').disabled = pin.length < PIN_MIN;
  }

  function armIdle() {
    clearTimeout(idleTimer);
    if (pin) idleTimer = setTimeout(clear, AUTO_CLEAR_MS);
  }

  function clear() { pin = ''; clearTimeout(idleTimer); render(); }

  function press(key) {
    if (!enabled) return;
    if (/^[0-9]$/.test(key)) {
      if (pin.length >= PIN_MAX) { shake(); return; }
      pin += key;
    } else if (key === 'back') {
      pin = pin.slice(0, -1);
    } else if (key === 'clear') {
      pin = '';
    } else if (key === 'ok') {
      if (pin.length < PIN_MIN) { if (pin.length) shake(); return; }
      const value = pin;
      clear();
      onSubmit(value);
      return;
    } else return;
    onPress && onPress(key);
    render();
    armIdle();
  }

  function shake() {
    display.classList.remove('shake');
    void display.offsetWidth; // restart animation
    display.classList.add('shake');
  }

  // pointerdown = instant response on touch screens (no 300 ms click delay).
  root.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('[data-key]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 120);
    press(btn.dataset.key);
  });

  render();
  return {
    press,
    clear,
    get value() { return pin; },
    setEnabled(v) { enabled = v; root.classList.toggle('disabled', !v); },
  };
}
