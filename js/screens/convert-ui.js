// "Sound but a black picture": videos this browser can't show are converted on their own, one
// at a time, in the background. The notice says what is happening and how far along it is;
// screens listen for 'done' and swap the picture in without a reload. Used by the Footage
// Library, the preview dialog, the timeline and the Render Queue.

import { h, toast } from '../ui.js';
import { get, put } from '../db.js';
import { getMeta } from '../store.js';
import { runJob } from '../jobs.js';
import { convertAsset } from '../media.js';
import { codecName, fastConverter } from '../convert.js';

// True for a stored video whose picture this browser can't show (it was saved without one).
export function blackPicture(a) {
  return !!(a && a.kind === 'video' && a.blobId && (a.previewUnsupported || !a.width || !a.height));
}

// About how long converting takes here. A 1080p phone clip converts in about real time with
// one thread, and about three times faster where the multi-thread converter runs.
export function convertEstimate(list) {
  const sec = list.reduce((s, a) => s + (a.durationSec || 0), 0) * (fastConverter() ? 0.5 : 1.4);
  if (sec < 60) return 'under a minute';
  return `about ${Math.round(sec / 60)} minute${sec >= 90 ? 's' : ''}`;
}

// Events: 'progress' {id, p, m} · 'done' {asset} · 'error' {asset, message}.
export const conversions = new EventTarget();
const emit = (type, detail) => conversions.dispatchEvent(new CustomEvent(type, { detail }));
const current = new Map(); // assetId -> { p (0..100), m, status: 'queued' | 'running' }
const waiting = [];
let pumping = false;

// Where a video's conversion is: null, or { p, m, status }.
export function conversionState(id) {
  return current.get(id) || null;
}

export async function autoConvertOn() {
  return (await getMeta('autoConvert', true)) !== false;
}

/**
 * Queues videos for conversion. front: they go before ones queued earlier (the screen you are
 * looking at first). retry: also those that failed before. Returns the queued ids.
 */
export function queueConversion(list, { front = false, retry = false } = {}) {
  const fresh = [];
  for (const a of list) {
    if (!blackPicture(a) || (a.convertError && !retry)) continue;
    const st = current.get(a.id);
    if (st?.status === 'running') continue;
    const at = waiting.findIndex((x) => x.id === a.id);
    if (at >= 0) waiting.splice(at, 1);
    if (!st) current.set(a.id, { p: 0, m: 'Waiting its turn to convert', status: 'queued' });
    fresh.push(a);
    emit('progress', { id: a.id, ...current.get(a.id) });
  }
  if (front) waiting.unshift(...fresh);
  else waiting.push(...fresh);
  pump();
  return fresh.map((a) => a.id);
}

// Queues every video in the library that shows a black picture (at start-up).
export async function convertLibrary(assets) {
  if (!(await autoConvertOn())) return [];
  return queueConversion(assets.filter(blackPicture));
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (waiting.length) {
      const queued = waiting.shift();
      const a = (await get('assets', queued.id)) || queued;
      if (!blackPicture(a)) {
        current.delete(a.id);
        emit('done', { asset: a });
        continue;
      }
      const set = (p, m) => {
        current.set(a.id, { p, m, status: 'running' });
        emit('progress', { id: a.id, p, m });
      };
      set(0, 'Starting the converter');
      try {
        const next = await runJob({ station: 'scout', type: 'convert', label: `Convert ${a.title}` }, async (u) => {
          const r = await convertAsset(a, (p, m) => {
            u(p, m);
            set(p, m);
          });
          return { ...r, summary: `Converted to H.264, ${r.width}×${r.height}` };
        });
        current.delete(a.id);
        emit('done', { asset: next });
        toast(`“${a.title}” converted. Its picture plays now.`, 'ok', 5000);
      } catch (e) {
        current.delete(a.id);
        const failed = { ...((await get('assets', a.id)) || a), convertError: e.message };
        await put('assets', failed).catch(() => {});
        emit('error', { asset: failed, message: e.message });
        toast(e.message, 'error', 9000);
      }
    }
  } finally {
    pumping = false;
  }
}

/**
 * Converts the videos now (first in line) and resolves when they are all finished. Returns how
 * many converted. onEach(updatedAsset) after each one; onProgress(asset, p, m).
 */
export function convertVideos(list, { onEach = () => {}, onProgress = () => {} } = {}) {
  const ids = new Set(queueConversion(list, { front: true, retry: true }));
  for (const a of list) if (current.get(a.id)?.status === 'running') ids.add(a.id);
  if (!ids.size) return Promise.resolve(0);
  const byId = new Map(list.map((a) => [a.id, a]));
  let done = 0;
  return new Promise((resolve) => {
    const finish = (id) => {
      ids.delete(id);
      if (ids.size) return;
      conversions.removeEventListener('progress', prog);
      conversions.removeEventListener('done', ok);
      conversions.removeEventListener('error', bad);
      resolve(done);
    };
    const prog = ({ detail }) => ids.has(detail.id) && onProgress(byId.get(detail.id), detail.p, detail.m);
    const ok = ({ detail }) => {
      if (!ids.has(detail.asset.id)) return;
      done++;
      onEach(detail.asset);
      finish(detail.asset.id);
    };
    const bad = ({ detail }) => ids.has(detail.asset.id) && finish(detail.asset.id);
    conversions.addEventListener('progress', prog);
    conversions.addEventListener('done', ok);
    conversions.addEventListener('error', bad);
  });
}

// Listens to conversions while `el` is on the page; stops once it has been removed.
export function whileShown(el, handlers) {
  let seen = false;
  const wrap = {};
  const off = () => {
    for (const [type, fn] of Object.entries(wrap)) conversions.removeEventListener(type, fn);
  };
  for (const [type, fn] of Object.entries(handlers)) {
    wrap[type] = (e) => {
      if (el.isConnected) seen = true;
      else if (seen) return off();
      fn(e.detail);
    };
    conversions.addEventListener(type, wrap[type]);
  }
  return off;
}

/**
 * The notice for the given assets, or null when they all play. Unless automatic conversion is
 * switched off, it starts converting them at once (before others in the queue) and shows the
 * progress; onDone(asset) runs as each one finishes.
 */
export function blackPictureNotice(assets, onDone, { where = '' } = {}) {
  const list = [...new Set(assets)].filter(blackPicture);
  if (!list.length) return null;
  const left = new Map(list.map((a) => [a.id, a]));
  const names = list.length === 1 ? `“${list[0].title}”` : `${list.length} videos`;
  const codec = list[0].codec ? ` (${codecName(list[0].codec)})` : '';
  const head = h('strong', null, `${names} ${list.length === 1 ? 'shows' : 'show'} a black picture${where}. `);
  const text = h('span');
  const status = h('p', { class: 'small convert-status', 'aria-live': 'polite' });
  const bar = h('progress', { class: 'convert-bar', max: 100, value: 0 });
  bar.hidden = true;
  const btn = h('button', { class: 'btn btn-primary btn-small convert-btn' }, list.length === 1 ? 'Convert so it plays' : `Convert all ${list.length}`);
  const err = h('p', { class: 'error-text small' });
  const why = `This browser plays the sound but can't decode the video${list.length === 1 ? codec : ''}, which is common for iPhone and Android “High Efficiency” recordings. `;
  const panel = h('div', { class: 'panel callout black-picture', role: 'status' },
    h('p', null, head, why, text),
    bar, status, err,
    h('div', { class: 'card-actions' }, btn));

  const paint = () => {
    const items = [...left.values()];
    const states = items.map((a) => conversionState(a.id));
    const active = states.some(Boolean);
    const failed = items.filter((a) => a.convertError && !conversionState(a.id));
    if (active) {
      text.textContent = `It is being converted to H.264 on this device now, so the picture appears${where ? ' here' : ''} by itself when it's done (${convertEstimate(items)}). Edits, transcripts and captions still line up. Keep this tab open.`;
      const run = items.find((a) => conversionState(a.id)?.status === 'running');
      const st = run ? conversionState(run.id) : null;
      const queued = states.filter((s) => s?.status === 'queued').length;
      bar.hidden = !st;
      bar.value = st ? Math.round(st.p) : 0;
      status.textContent = st
        ? `${items.length > 1 ? `“${run.title}”: ` : ''}${st.m || 'Converting'} (${Math.round(st.p)}%)${queued ? ` · ${queued} more after it` : ''}`
        : 'Waiting for another conversion to finish first.';
      btn.hidden = true;
    } else {
      text.textContent = `Converting makes an H.264 copy on this device that plays everywhere in the app, with every frame at the same time, so edits, transcripts and captions still line up. It takes ${convertEstimate(items)}; keep this tab open.`;
      bar.hidden = true;
      status.textContent = '';
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = failed.length ? 'Try again' : items.length === 1 ? 'Convert so it plays' : `Convert all ${items.length}`;
    }
    err.textContent = failed.length ? `It didn't convert: ${failed[0].convertError}` : '';
    err.hidden = !failed.length;
  };

  btn.addEventListener('click', () => {
    btn.disabled = true;
    queueConversion([...left.values()], { front: true, retry: true });
    paint();
  });
  whileShown(panel, {
    progress: ({ id }) => left.has(id) && paint(),
    done: ({ asset }) => {
      if (!left.has(asset.id)) return;
      left.delete(asset.id);
      if (!left.size) {
        panel.classList.add('is-done');
        panel.replaceChildren(h('p', null, h('strong', null, list.length === 1 ? 'Converted. ' : 'All converted. '), `The picture plays${where ? ' here' : ''} now.`));
        setTimeout(() => panel.remove(), 4000);
      } else paint();
      onDone?.(asset);
    },
    error: ({ asset }) => {
      if (!left.has(asset.id)) return;
      left.set(asset.id, asset);
      paint();
    },
  });
  paint();
  autoConvertOn().then((on) => {
    if (on) queueConversion(list, { front: true });
    paint();
  });
  return panel;
}
