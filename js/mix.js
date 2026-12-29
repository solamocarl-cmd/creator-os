// The mixer's switches and fades. The group levels (Voice, B-roll sound, Music & effects) are
// set in the editor's mixer and scale every clip's own volume (editor-tools.js setMix); this
// module adds what can't be baked into a clip: mute and solo per group, and fades on a clip's
// start and end. The preview, the in-browser render and the FFmpeg worker all ask it, so they
// sound the same. Pure: no DOM (Node tests).
//
// timeline.mixFlags = { voice: { mute, solo }, music: { ... } }  (left out while all off)
// clip.fadeIn / clip.fadeOut = seconds (left out while 0)

export const MAX_VOLUME = 2;
export const FADE_CHOICES = [0, 0.5, 1, 2, 3];
export const GROUP_OF_TRACK = { main: 'voice', broll: 'broll', audio: 'music' };
const GROUPS = ['voice', 'broll', 'music'];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function flagsOf(timeline, group) {
  const f = timeline?.mixFlags?.[group] || {};
  return { mute: !!f.mute, solo: !!f.solo };
}

// 0 when the track's group is muted, or another group is on solo and this one isn't; else 1.
export function trackGain(timeline, trackId) {
  const g = GROUP_OF_TRACK[trackId];
  if (!g) return 1;
  const f = flagsOf(timeline, g);
  const anySolo = GROUPS.some((x) => flagsOf(timeline, x).solo);
  return f.mute || (anySolo && !f.solo) ? 0 : 1;
}

// How loud a clip plays: its own volume (0..2), unless its group is muted or soloed out.
export function clipGain(timeline, trackId, clip) {
  return clamp(num(clip?.volume, 1), 0, MAX_VOLUME) * trackGain(timeline, trackId);
}

// A clip's fades in seconds. They never overlap: on a short clip each gets at most half.
export function fadesOf(clip, durSec = Infinity) {
  const half = durSec / 2;
  return {
    fadeIn: Math.min(Math.max(0, num(clip?.fadeIn, 0)), half),
    fadeOut: Math.min(Math.max(0, num(clip?.fadeOut, 0)), half),
  };
}

// The fade multiplier `sec` seconds into a clip that lasts durSec.
export function fadeAt(clip, sec, durSec) {
  const { fadeIn, fadeOut } = fadesOf(clip, durSec);
  let g = 1;
  if (fadeIn > 0) g = Math.min(g, clamp(sec / fadeIn, 0, 1));
  if (fadeOut > 0) g = Math.min(g, clamp((durSec - sec) / fadeOut, 0, 1));
  return g;
}

// The switches with every "off" left out (undefined when none is on), so timelines and saved
// versions from before them still match.
export function cleanFlags(flags) {
  const out = {};
  for (const g of GROUPS) {
    const f = flags?.[g];
    const e = {};
    if (f?.mute) e.mute = true;
    if (f?.solo) e.solo = true;
    if (Object.keys(e).length) out[g] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

// A copy of the timeline with one group's switches changed.
export function setFlags(timeline, group, patch) {
  const next = { ...timeline, mixFlags: cleanFlags({ ...(timeline.mixFlags || {}), [group]: { ...flagsOf(timeline, group), ...patch } }) };
  if (!next.mixFlags) delete next.mixFlags;
  return next;
}

// Music clips: what the music fades apply to (the soundtrack, and any audio longer than 3 s;
// short sound effects keep their attack).
export const isMusic = (clip, rate) => !!clip.assetId && (clip.soundtrack || clip.duration * rate.den / rate.num >= 3);

// A copy with the fades set on every music clip of the audio track.
export function setMusicFades(timeline, rate, patch) {
  const next = structuredClone(timeline);
  for (const c of next.tracks.find((t) => t.id === 'audio')?.clips || []) {
    if (!isMusic(c, rate)) continue;
    for (const k of ['fadeIn', 'fadeOut']) {
      if (!(k in patch)) continue;
      if (patch[k] > 0) c[k] = patch[k];
      else delete c[k];
    }
  }
  return next;
}

// Loud enough to distort: a peak (0..1 of full scale) played at this gain.
export const distorts = (peak, gain) => peak * gain >= 0.99;
