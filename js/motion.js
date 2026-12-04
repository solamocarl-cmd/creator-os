// Animation setting. By default it follows the device ("reduce motion" or "remove
// animations" turns it off). The viewer can override it in Settings or with the studio's
// play/pause button; the choice is remembered in this browser only.
//
// The page reads it as <html data-motion="on|off">, so CSS animations follow the same
// switch as the canvas studio.

const KEY = 'creator-os:motion';
const mq = matchMedia('(prefers-reduced-motion: reduce)');
const listeners = new Set();

function read() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'on' || v === 'off' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export const motionChoice = () => read();
export const motionOn = () => {
  const v = read();
  return v === 'auto' ? !mq.matches : v === 'on';
};
export const deviceReducesMotion = () => mq.matches;

export function applyMotion() {
  document.documentElement.dataset.motion = motionOn() ? 'on' : 'off';
  for (const fn of listeners) {
    try {
      fn(motionOn());
    } catch (e) {
      console.error(e);
    }
  }
}

export function setMotion(choice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {}
  applyMotion();
}

export function onMotion(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

mq.addEventListener('change', applyMotion);
