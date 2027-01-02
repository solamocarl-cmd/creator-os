// Previews in the blueprint: play the piece of a clip a suggestion uses, and listen to the
// background music before anything goes to the timeline.

import { h, select, toast } from '../ui.js';
import { blobUrl } from '../db.js';
import { framesToSeconds } from '../time.js';
import { MOODS } from '../soundtrack.js';
import { previewMusic } from '../soundtrack-build.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`;

// Only one preview plays at a time.
let playing = null;
function claim(el) {
  if (playing && playing !== el) playing.pause();
  playing = el;
}

/**
 * A Preview button that plays asset from srcIn to srcOut (frames at the asset's rate) in a small
 * player under it, and stops at the end of the piece.
 */
export function clipPreview(asset, srcIn, srcOut, { label = 'Preview' } = {}) {
  const from = framesToSeconds(srcIn || 0, asset.rate);
  const to = Math.max(from + 0.1, framesToSeconds(srcOut ?? srcIn + 1, asset.rate));
  const audioOnly = asset.kind === 'audio';
  const media = h(audioOnly ? 'audio' : 'video', { class: audioOnly ? 'sugg-audio' : 'sugg-video', controls: true, playsinline: true, preload: 'none', hidden: true });
  const btn = h('button', { class: 'btn btn-small sugg-play', type: 'button' }, `▶ ${label} (${(to - from).toFixed(1)} s)`);
  const stopAtEnd = () => {
    if (media.currentTime >= to - 0.02) {
      media.pause();
      media.currentTime = to;
    }
  };
  media.addEventListener('timeupdate', stopAtEnd);
  media.addEventListener('play', () => {
    claim(media);
    if (media.currentTime < from - 0.05 || media.currentTime >= to - 0.05) media.currentTime = from;
  });
  btn.addEventListener('click', async () => {
    try {
      if (!media.src) {
        const url = await blobUrl(asset.blobId);
        if (!url) throw new Error(`The file for “${asset.title}” isn't stored in this browser.`);
        media.src = `${url}#t=${from.toFixed(2)}`;
        media.hidden = false;
        await new Promise((res, rej) => {
          media.addEventListener('loadedmetadata', res, { once: true });
          media.addEventListener('error', () => rej(new Error("This browser can't play that file.")), { once: true });
          media.load();
        });
      }
      media.currentTime = from;
      await media.play();
      btn.textContent = `▶ Play again (${fmt(from)} → ${fmt(to)})`;
    } catch (e) {
      toast(e.message, 'error', 6000);
    }
  });
  return h('div', { class: 'sugg-preview' }, btn, media);
}

/**
 * The background music on a blueprint: choose it, and listen to it. s: the soundtrack suggestion
 * (music: 'auto' | mood id | 'asset:<id>' | 'none'). auto: { mood, why } that 'auto' means for
 * this video. onChange(music) saves a new choice.
 */
export function musicPreview(s, { project, auto, library = [], totalSec, disabled = false, onChange }) {
  const autoLabel = MOODS.find((m) => m.id === auto.mood)?.label || auto.mood;
  const options = [
    ['auto', `Best fit: ${autoLabel}`],
    ...MOODS.map((m) => [m.id, `${m.label} · ${m.hint}`]),
    ...library.map((a) => [`asset:${a.id}`, `Your track: ${a.title}`]),
    ['none', 'No music'],
  ];
  const music = s.music || 'auto';
  const choice = select(options, options.some((o) => o[0] === music) ? music : 'auto', { 'aria-label': 'Background music', disabled, class: 'music-choice' });
  const player = h('audio', { class: 'sugg-audio', controls: true, preload: 'none', hidden: true });
  player.addEventListener('play', () => claim(player));
  const btn = h('button', { class: 'btn btn-small sugg-play music-play', type: 'button' }, '▶ Play the music');
  const note = h('p', { class: 'muted small' });
  const describe = () => {
    const v = choice.value;
    const mood = v === 'auto' ? auto.mood : v;
    note.textContent = v === 'none'
      ? 'No music: only your voice (and the sound effects, if they are on).'
      : v.startsWith('asset:') ? 'Your own track, turned down while you talk.'
        : `${v === 'auto' ? `${auto.why} ` : ''}This is the piece your video gets (${Math.round(totalSec)} s, made for this video). On the timeline it drops under your voice and adds the sound effects; here you hear the music alone.`;
    btn.disabled = v === 'none';
    btn.dataset.mood = mood;
  };
  describe();
  choice.addEventListener('change', async () => {
    player.pause();
    player.removeAttribute('src');
    player.hidden = true;
    btn.textContent = '▶ Play the music';
    describe();
    await onChange(choice.value);
  });
  btn.addEventListener('click', async () => {
    const v = choice.value === 'auto' ? auto.mood : choice.value;
    btn.disabled = true;
    const was = btn.textContent;
    btn.textContent = 'Making the music…';
    try {
      const url = await previewMusic(project, v, totalSec);
      if (player.src !== url) player.src = url;
      player.hidden = false;
      player.currentTime = 0;
      await player.play();
      btn.textContent = '▶ Play from the start';
    } catch (e) {
      btn.textContent = was;
      toast(`Couldn't play the music: ${e.message}`, 'error', 6000);
    } finally {
      btn.disabled = choice.value === 'none';
    }
  });
  return h('div', { class: 'sugg-music' }, h('div', { class: 'row-2' }, choice, btn), note, player);
}
