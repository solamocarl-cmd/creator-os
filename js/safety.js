// Making the app safe to rely on: storage the browser won't clear, everything downloaded for
// offline use, the screen kept on and a warning before leaving while long work runs, and a
// heads-up before storage runs out.

import { storageEstimate, requestPersistence } from './db.js';
import { ADDON_SHEETS, ADDON_THUMBS } from './addon-sheets.js';

const OFFLINE_KEY = 'creator-os.offlineReady';

// ---- Storage --------------------------------------------------------------------------------

/**
 * Asks the browser to keep this app's storage (videos, projects) instead of clearing it when
 * the device runs low. Chrome grants it to installed or often-used apps without asking.
 * Returns true when storage is protected.
 */
export async function protectStorage() {
  const est = await storageEstimate();
  if (est.persisted) return true;
  return requestPersistence();
}

/**
 * How full storage is: { usage, quota, free, persisted, low, full } (bytes). low: under 2 GB
 * or 10% left; full: under 300 MB left. Pure on its input (Node tests).
 */
export function storageLevel({ usage = null, quota = null, persisted = false } = {}) {
  if (!Number.isFinite(usage) || !Number.isFinite(quota) || quota <= 0) return { usage, quota, free: null, persisted, low: false, full: false };
  const free = Math.max(0, quota - usage);
  return { usage, quota, free, persisted, low: free < 2e9 || free / quota < 0.1, full: free < 3e8 };
}

export async function storageStatus() {
  return storageLevel(await storageEstimate());
}

// ---- Offline -------------------------------------------------------------------------------

/**
 * The files to fetch so every feature works offline: the video converter, the AI runtime and
 * every animation sheet (the app's own files are kept by the service worker already).
 * Paths relative to the app. multi: the converter's multi-thread engine too.
 */
export function offlineFiles({ multi = false } = {}) {
  const ff = ['index.js', 'classes.js', 'const.js', 'errors.js', 'types.js', 'utils.js', 'worker.js', 'ffmpeg-core.js', 'ffmpeg-core.wasm'];
  const files = [
    ...ff.map((f) => `js/vendor/ffmpeg/${f}`),
    ...(multi ? ['ffmpeg-core.js', 'ffmpeg-core.wasm', 'ffmpeg-core.worker.js'].map((f) => `js/vendor/ffmpeg/mt/${f}`) : []),
    'js/vendor/ort/ort-wasm-simd-threaded.asyncify.mjs',
    'js/vendor/ort/ort-wasm-simd-threaded.asyncify.wasm',
    ADDON_THUMBS.file, ADDON_THUMBS.accentFile, ADDON_THUMBS.overFile,
  ];
  for (const a of ADDON_SHEETS) for (const k of ['file', 'accentFile', 'overFile']) if (a[k]) files.push(a[k]);
  return [...new Set(files)];
}

/** What was made ready for offline last time: { at, model, appVersion } or null. */
export function offlineReady() {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Downloads everything so the app works with no connection: the converter, the AI runtime,
 * the animation sheets, and the speech and footage-search models.
 * onProgress(fraction, message). Returns { files, bytes }.
 */
export async function prepareOffline({ model, appVersion = '', onProgress = () => {} } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Connect to Wi-Fi once, then get ready for offline.');
  await protectStorage();
  const base = new URL('../', import.meta.url);
  const multi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const files = offlineFiles({ multi });
  let bytes = 0;
  for (let i = 0; i < files.length; i++) {
    onProgress((i / files.length) * 0.5, `Downloading the video tools (${i + 1} of ${files.length})`);
    const res = await fetch(new URL(files[i], base), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Couldn't download ${files[i]} (${res.status}). Check the connection and try again.`);
    bytes += (await res.arrayBuffer()).byteLength; // read to the end, so the service worker keeps it whole
  }
  const { prepareModels } = await import('./ai-local.js');
  await prepareModels(model, (p) => onProgress(0.5 + (p.fraction || 0) * 0.5, p.message || 'Downloading the AI models'));
  const rec = { at: new Date().toISOString(), model: model || null, appVersion };
  try {
    localStorage.setItem(OFFLINE_KEY, JSON.stringify(rec));
  } catch {
    // Private mode: it still works, it just isn't remembered.
  }
  onProgress(1, 'Ready for offline');
  return { files: files.length, bytes };
}

// ---- Long work: keep the screen on, warn before leaving ----------------------------------

let busy = 0;
let lock = null;
const hasDom = typeof document !== 'undefined' && typeof addEventListener === 'function';

async function holdScreen() {
  if (lock || !hasDom || document.visibilityState !== 'visible') return;
  try {
    lock = await navigator.wakeLock?.request('screen');
    lock?.addEventListener?.('release', () => (lock = null));
  } catch {
    lock = null; // battery saver or no support: the work still runs
  }
}
const onVisible = () => {
  if (busy && document.visibilityState === 'visible') holdScreen();
};
const onLeave = (e) => {
  e.preventDefault();
  e.returnValue = 'Work is still running. Leaving now stops it.';
  return e.returnValue;
};

/** Marks long work as running: the screen stays on, and leaving the page asks first. */
export function workStarted() {
  if (!hasDom) return;
  if (busy++ === 0) {
    addEventListener('beforeunload', onLeave);
    document.addEventListener('visibilitychange', onVisible);
    holdScreen();
  }
}

export function workFinished() {
  if (!hasDom || busy === 0) return;
  if (--busy === 0) {
    removeEventListener('beforeunload', onLeave);
    document.removeEventListener('visibilitychange', onVisible);
    lock?.release?.().catch?.(() => {});
    lock = null;
  }
}

export const workRunning = () => busy;
