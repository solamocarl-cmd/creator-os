// "Sound but a black picture": the notice and button that convert such videos so they play.
// Used by the Footage Library, the preview dialog, the timeline and the Render Queue.

import { h, toast } from '../ui.js';
import { runJob } from '../jobs.js';
import { convertAsset } from '../media.js';
import { codecName } from '../convert.js';

// True for a stored video whose picture this browser can't show (it was saved without one).
export function blackPicture(a) {
  return !!(a && a.kind === 'video' && a.blobId && (a.previewUnsupported || !a.width || !a.height));
}

// About how long a conversion takes here: roughly real time for a 1080p phone clip.
export function convertEstimate(list) {
  const sec = list.reduce((s, a) => s + (a.durationSec || 0), 0) * 1.4;
  if (sec < 60) return 'under a minute';
  return `about ${Math.round(sec / 60)} minute${sec >= 90 ? 's' : ''}`;
}

const running = new Set();

// Converts the videos one at a time as jobs. onEach(updatedAsset) after each one.
export async function convertVideos(list, { onEach = () => {}, onProgress = () => {} } = {}) {
  let done = 0;
  for (const a of list) {
    if (running.has(a.id)) continue;
    running.add(a.id);
    try {
      const next = await runJob({ station: 'scout', type: 'convert', label: `Convert ${a.title}` }, async (u) => {
        const r = await convertAsset(a, (p, m) => {
          u(p, m);
          onProgress(a, p, m);
        });
        return { ...r, summary: `Converted to H.264, ${r.width}×${r.height}` };
      });
      done++;
      onEach(next);
    } catch (e) {
      toast(e.message, 'error', 9000);
    } finally {
      running.delete(a.id);
    }
  }
  if (done) toast(done === 1 ? `“${list[0].title}” converted. The picture plays now.` : `${done} videos converted. Their pictures play now.`, 'ok', 5000);
  return done;
}

// A notice for the given assets, or null when they all play. onDone runs after converting.
export function blackPictureNotice(assets, onDone, { where = '' } = {}) {
  const list = [...new Set(assets)].filter(blackPicture);
  if (!list.length) return null;
  const names = list.length === 1 ? `“${list[0].title}”` : `${list.length} videos`;
  const codec = list[0].codec ? ` (${codecName(list[0].codec)})` : '';
  const status = h('p', { class: 'muted small convert-status', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn btn-primary btn-small convert-btn' }, list.length === 1 ? 'Convert so it plays' : `Convert all ${list.length}`);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Converting…';
    const n = await convertVideos(list, { onProgress: (a, p, m) => (status.textContent = `${m || 'Converting'} (${Math.round(p)}%)`) });
    status.textContent = n ? 'Done.' : '';
    btn.disabled = false;
    btn.textContent = n === list.length ? 'Converted' : 'Try again';
    if (n) onDone?.();
  });
  return h('div', { class: 'panel callout black-picture', role: 'status' },
    h('p', null, h('strong', null, `${names} ${list.length === 1 ? 'shows' : 'show'} a black picture${where}. `),
      `This browser plays the sound but can't decode the video${list.length === 1 ? codec : ''}, which is common for iPhone and Android “High Efficiency” recordings. `,
      `Converting makes an H.264 copy on this device that plays everywhere in the app, with every frame at the same time, so edits, transcripts and captions still line up. It takes ${convertEstimate(list)}; keep this tab open.`),
    h('div', { class: 'card-actions' }, btn),
    list[0].convertError ? h('p', { class: 'error-text small' }, `Last try: ${list[0].convertError}`) : null,
    status);
}
