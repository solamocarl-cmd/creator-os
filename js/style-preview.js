// An editing style's preview: a short motivational sample played in the style, with the same
// drawing as the editor and the export (look.js): its captions and key words, its title, its
// full-screen pages, its frame, its colour grade, and its pace (the picture cuts wide and close
// as often as the style cuts, pushing in like it does). Over a stand-in of a person talking, or
// over one of your own videos (template-preview.js plays it).

import { secondsToFrames } from './time.js';
import { styleLook } from './edit-styles.js';
import { isPro } from './look-pro.js';

const WORD = 0.3; // seconds a word
const LINES = [
  { say: 'Whether you win or you lose', key: 'win' },
  { say: 'it pushes you to grow', key: 'grow' },
  { say: 'Discipline beats motivation every time', key: 'Discipline', page: true },
  { say: 'Keep going, someday you’ll get there', key: 'going' },
];
const TITLE = 'Win or lose, keep going';

/**
 * The preview of a style (pure): { timeline, total, shots, look, niche, zooms }. brandLook: your
 * look (accent, handle), applied the way the style applies it to a real video.
 */
export function stylePreviewSpec(style, { brandLook = null, rate = { num: 30, den: 1 } } = {}) {
  const F = (sec) => secondsToFrames(sec, rate);
  const r = style.recipe || {};
  const look = { ...styleLook(style, brandLook || {}), emojis: false };
  const pro = isPro(look.captionStyle);
  const caps = [];
  let at = 0;
  // The headline the style opens on, when it has one.
  if (look.titleLook && r.hook) {
    const sec = Math.min(2.2, r.hookSec || 2);
    caps.push({ role: 'title', text: TITLE, start: 0, duration: F(sec) });
    at = 0.25;
  }
  const lines = [];
  for (const l of LINES) {
    const words = l.say.split(' ');
    const start = at;
    const end = start + words.length * WORD;
    lines.push({ ...l, start, end, words });
    at = end + 0.35;
  }
  const total = at + 0.4;
  // Styles that keep text to a minimum show only the line that matters, as a big punch word.
  const minimal = r.captions === false;
  for (const l of lines) {
    if (minimal && !l.page) continue;
    const ws = l.words.map((w, i) => ({ w, a: +(i * WORD).toFixed(2), b: +(i * WORD + WORD - 0.04).toFixed(2), ...(w.replace(/[^\p{L}']/gu, '') === l.key ? { k: 1 } : {}) }));
    // A page instead of the caption, in the styles that have them.
    if (l.page && r.scenes) {
      caps.push({ role: 'scene', scene: 'statement', text: l.say, start: F(l.start), duration: F(l.end - l.start + 0.5), kw: 1, words: ws });
      continue;
    }
    // Stacked and designer captions take the whole line (they group it themselves); the rest
    // show up to four words at a time, like the app's captions.
    const size = pro || look.captionStyle === 'stack' ? ws.length : 4;
    // The punch line: big words in the styles that use them.
    const emph = l.page && look.punchText ? { emph: true } : {};
    for (let i = 0; i < ws.length; i += size) {
      const part = ws.slice(i, i + size);
      const s = l.start + i * WORD;
      const e = i + size < ws.length ? l.start + (i + size) * WORD : l.end + 0.3;
      caps.push({ ...emph, text: part.map((x) => x.w).join(' '), auto: true, kw: 1, start: F(s), duration: Math.max(1, F(e - s)), words: part.map((x) => ({ ...x, a: +(x.a - i * WORD).toFixed(2), b: +(x.b - i * WORD).toFixed(2) })) });
    }
  }
  // The style's pace: a cut at least every maxShotSec, a punch-in every punchSec.
  const every = Math.max(1, Math.min(r.maxShotSec || 4, r.punchSec || 4, 4));
  const shots = [0];
  for (let t = every; t < total - 0.5; t += every) shots.push(+t.toFixed(2));
  const zoom = Math.min(1.3, Math.max(1.04, r.zoom || 1.12));
  const timeline = {
    projectId: `style:${style.id}`,
    tracks: [
      { id: 'main', type: 'main', clips: [] },
      { id: 'captions', type: 'captions', clips: caps.map((c, i) => ({ id: `c${i}`, zoom: 1, ...c })) },
    ],
  };
  const page = caps.find((c) => c.role === 'scene');
  const key = caps.find((c) => c.words?.some((w) => w.k) && c.role !== 'scene');
  const fps = rate.num / rate.den;
  // The still it shows before it plays: the whole page, or a key word lit.
  const poster = page ? (page.start + page.duration) / fps - 0.35 : key ? key.start / fps + 0.8 : 1;
  return { timeline, total, shots, look, niche: 'motivation', zoom, push: r.push ?? 0.02, poster };
}
