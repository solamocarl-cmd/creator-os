// How text and graphics look and move on the video: captions that pop in with the word being
// said highlighted, a title card that bounces in, an end card that slides up, an emoji that
// pops when you say a word it shows, key words on a highlighter in the accent colour, key lines
// as big punch text that slams in, an optional progress bar, and the add-on animations
// (addons.js) under them. Drawn on a canvas by the
// preview and the in-browser renderer from the same code, so what you see is what you get.

import { framesToSeconds, splitHeight } from './time.js';
import { activeClipsAt } from './timeline.js';
import { addonById, addonFrame, addonAlpha, addonPlacement, drawAddon } from './addons.js';
import { wordWeight } from './words.js';
import { drawIconTile, iconMotion, iconById } from './icons.js';
import { bigLines } from './motion-graphics.js';
import { isPro, drawPro, proKey, drawFrame, frameOf, drawScene, sceneKey, sceneAlpha, PRO_LOOKS } from './look-pro.js';

export const CAPTION_STYLES = [
  ['bold', 'Bold: word by word, the one being said highlighted'],
  ['boxed', 'Boxed: white text on a dark box'],
  ['clean', 'Clean: plain text with a soft shadow, no motion'],
  ['word', 'One word: a word at a time on a white box, the key words in your colour'],
  ['brand', 'My brand: fitness, life advice or motivation, picked from what you say'],
  ['fitness', 'Fitness: bold slanted capitals, your colour on the key words'],
  ['advice', 'Life advice: calm and clear, your colour underlines the key words'],
  ['motivation', 'Motivation: big cinematic words that build as you say them'],
  ['stack', 'Cinematic stack: small words over one big word that fades in, the key word in your colour'],
  ['kinetic', 'Studio kinetic: small words around one big lowercase word, grey turning white'],
  ['glow', 'Podcast glow: a small line over one big glowing word in your colour'],
  ['serif', 'Red serif: small bold words over one big italic serif word in red'],
  ['editorial', 'Bold editorial: heavy italic words with small serif words, the video in a rounded card'],
  ['cosmic', 'Cosmic subtitle: clean subtitles, the key word in a glowing italic serif, a blue halo'],
];

// The three looks of "My brand": the same font, colour and @handle, a different energy.
export const BRAND_KINDS = [['fitness', 'Fitness'], ['advice', 'Life advice'], ['motivation', 'Motivation']];
const BRAND_STYLES = new Set(['fitness', 'advice', 'motivation']);
const isBrandFace = (style) => BRAND_STYLES.has(style);
// The music that goes with each (soundtrack.js moods).
export const KIND_MOOD = { fitness: 'upbeat', advice: 'gentle', motivation: 'cinematic' };

export const ACCENTS = [
  ['#FFD21F', 'Yellow'],
  ['#2EE6A6', 'Mint'],
  ['#FF4D8D', 'Pink'],
  ['#4DA3FF', 'Blue'],
  ['#FF7A1A', 'Orange'],
  ['#FFFFFF', 'White'],
  ['#C6FF00', 'Volt'],
];

// handle: your name or @handle, shown small at the top of every frame ('' for none).
export const DEFAULT_LOOK = { captionStyle: 'bold', accent: '#FFD21F', emojis: true, progressBar: false, keyWords: true, punchText: true, handle: '' };

// ---- Fonts ------------------------------------------------------------------------------
// The Fitness style uses Anton (a condensed sports face, SIL Open Font License, in
// assets/fonts). It is loaded before anything is drawn with it, so a render or the pictures
// baked for the FFmpeg worker never fall back to another font.
const BRAND_FACE = 'Anton, Impact, "Arial Narrow Bold", sans-serif';
let fontLoad = null;
export function loadLookFonts() {
  if (typeof document === 'undefined' || !document.fonts || typeof FontFace !== 'function') return Promise.resolve(false);
  fontLoad ||= (async () => {
    const url = (f) => `url("${new URL(`../assets/fonts/${f}`, import.meta.url).href}")`;
    const want = [
      ['Anton', 'anton-400.woff2', {}],
      ['Inter', 'inter-var.woff2', { weight: '400 900', style: 'normal' }],
      ['Inter', 'inter-var-italic.woff2', { weight: '400 900', style: 'italic' }],
      ['Poppins', 'poppins-500.woff2', { weight: '500' }],
      ['Poppins', 'poppins-600.woff2', { weight: '600' }],
      ['Poppins', 'poppins-700.woff2', { weight: '700' }],
      ['Playfair Display', 'playfair-italic-var.woff2', { weight: '600 900', style: 'italic' }],
      ['Instrument Serif', 'instrument-serif-italic.woff2', { weight: '400', style: 'italic' }],
    ];
    const have = new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')}|${f.style}|${f.weight}`));
    await Promise.all(want.map(async ([family, file, d]) => {
      const face = new FontFace(family, url(file), d);
      if (have.has(`${family}|${face.style}|${face.weight}`)) return;
      await face.load();
      document.fonts.add(face);
    }));
    return true;
  })().catch(() => {
    fontLoad = null;
    return false;
  });
  return fontLoad;
}

// Caption size (0.7..1.4) and how far up or down they sit (a share of the frame's height,
// -0.3 higher .. +0.15 lower). Captions scale around a point two thirds down the frame.
export const CAPTION_SIZE_RANGE = [0.7, 1.4];
export const CAPTION_Y_RANGE = [-0.3, 0.15];
export const CAPTION_X_RANGE = [-0.3, 0.3];
const within = (v, [a, b], d) => (Number.isFinite(Number(v)) ? Math.max(a, Math.min(b, Number(v))) : d);
// Where each caption style puts its captions (the middle, a share of the height) before they're
// moved: so a look can put them on a given line whatever the style (e.g. on a cover band).
const CAPTION_MIDS = { bold: 0.7, fitness: 0.7, advice: 0.71, motivation: 0.62, word: 0.62, stack: 0.66, kinetic: 0.6, glow: 0.57, serif: 0.6, editorial: 0.715, cosmic: 0.715 };
export function captionMid(style) {
  return CAPTION_MIDS[style] ?? 0.7;
}
export function captionPlace(look) {
  const size = within(look?.captionSize, CAPTION_SIZE_RANGE, 1);
  const y = within(look?.captionY, CAPTION_Y_RANGE, 0);
  const x = within(look?.captionX, CAPTION_X_RANGE, 0);
  return { size, y, x, moved: Math.abs(size - 1) > 1e-6 || Math.abs(y) > 1e-6 || Math.abs(x) > 1e-6 };
}

// One caption styled on its own (clip.cs, left out while nothing is set):
// { style, font, ink (text colour), accent (highlight colour), outline: 'none'|'thick',
//   size (×), x, y (moved from where the captions sit, shares of the frame) }.
export const CAPTION_FONTS = [
  ['', 'The style’s own'],
  ['clean', 'Clean'],
  ['condensed', 'Condensed'],
  ['serif', 'Serif'],
  ['rounded', 'Rounded'],
  ['mono', 'Typewriter'],
];
const FACES = {
  clean: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  condensed: 'Anton, Impact, "Arial Narrow Bold", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  rounded: '"Arial Rounded MT Bold", "Nunito", "Varela Round", system-ui, sans-serif',
  mono: '"Courier New", ui-monospace, monospace',
};
/** The CSS font for a caption font id (CAPTION_FONTS), or null for the style's own. */
export const fontFace = (id) => FACES[id] || null;
export const CAPTION_INKS = ['#FFFFFF', '#111111', '#FFD21F', '#2EE6C8', '#FF5A5F', '#7C5CFF'];
const HEX = /^#[0-9a-f]{6}$/i;
export function cleanCaptionStyle(cs) {
  if (!cs || typeof cs !== 'object') return undefined;
  const out = {};
  if (cs.style && CAPTION_STYLES.some(([id]) => id === cs.style) && cs.style !== 'brand') out.style = cs.style;
  if (FACES[cs.font]) out.font = cs.font;
  if (HEX.test(cs.ink || '')) out.ink = cs.ink.toUpperCase();
  if (HEX.test(cs.accent || '')) out.accent = cs.accent.toUpperCase();
  if (cs.outline === 'none' || cs.outline === 'thick') out.outline = cs.outline;
  const size = within(cs.size, [0.6, 1.8], 1);
  if (Math.abs(size - 1) > 1e-6) out.size = Math.round(size * 100) / 100;
  for (const k of ['x', 'y']) {
    const v = within(cs[k], [-0.45, 0.45], 0);
    if (Math.abs(v) > 1e-4) out[k] = Math.round(v * 1000) / 1000;
  }
  return Object.keys(out).length ? out : undefined;
}
// The look for one caption: the video's look with that caption's own choices on top.
export function captionLook(L, cs) {
  if (!cs) return L;
  return {
    ...L,
    ...(cs.style ? { captionStyle: cs.style } : {}),
    ...(cs.font ? { face: FACES[cs.font] } : {}),
    ...(cs.ink ? { ink: cs.ink } : {}),
    ...(cs.accent ? { accent: cs.accent } : {}),
    ...(cs.outline ? { outline: cs.outline } : {}),
  };
}
const csKey = (cs) => (cs ? Object.keys(cs).sort().map((k) => `${k}=${cs[k]}`).join(',') : '');

export function lookOf(project, dna = null) {
  return { ...DEFAULT_LOOK, ...(dna?.look || {}), ...(project?.look || {}) };
}

// ---- My brand: which look fits this video -----------------------------------------------

const KIND_WORDS = {
  fitness: /\b(gym|workouts?|exercis\w*|reps?|sets|squats?|deadlifts?|bench press|lift(?:s|ing|ed)?|muscles?|protein|calories|cardio|abs|core|glutes?|legs|leg day|arms|chest|fat|weight|weights|kg|lbs|stretch\w*|mobility|warm[- ]?ups?|push[- ]?ups?|pull[- ]?ups?|planks?|hiit|running|sweat\w*|trainer|training|fitness|diet|meals?|macros|bulk\w*|shred\w*|recovery|rest day|body ?weight|dumbbells?|barbell|kettlebells?|stamina|strength|toned?|workout)\b/gi,
  advice: /\b(advice|lessons?|learned|learnt|wish i knew|habits?|relationships?|friends?|friendship|partner|family|boundar\w*|respect|trust|money|saving|budget|career|job|boss|decisions?|anxiety|stress\w*|therapy|mental health|peace|healing|patience|self[- ]?care|self[- ]?worth|your 20s|your twenties|your 30s|here's what|here is what|stop doing|red flags?|the truth is|life|lives|adult\w*|people who|toxic|apolog\w*|kindness|gratitude|grateful|journal\w*|routine)\b/gi,
  motivation: /\b(dreams?|discipline|believe|give up|keep going|don't quit|never quit|grind\w*|hustle|purpose|pain|comfort zone|success|successful|winners?|champions?|legacy|unstoppable|fight\w*|rise|future you|nobody is coming|no excuses|excuses|mindset|focus|sacrifice\w*|hard work|work hard|level up|prove|limits|potential|greatness|motivat\w*|destiny|believe in yourself|never stop|keep pushing|winning|victory|warrior|beast|relentless|obsessed|commit\w*|consistency|consistent)\b/gi,
};
const GOAL_KIND = { story: 'motivation', opinion: 'advice', tidy: 'advice' };
const KIND_LABEL = Object.fromEntries(BRAND_KINDS);

/**
 * Which brand look fits a video, from what is said in it, its brief and what it is for.
 * Returns { kind: 'fitness' | 'advice' | 'motivation', why, scores }. Pure.
 */
export function kindFor({ text = '', brief = '', goal = null } = {}) {
  const scores = { fitness: 0, advice: 0, motivation: 0 };
  const hits = {};
  const all = `${brief}\n${text}`;
  for (const [kind, re] of Object.entries(KIND_WORDS)) {
    const m = all.match(re) || [];
    scores[kind] += m.length;
    if (m.length) hits[kind] = [...new Set(m.map((x) => x.toLowerCase()))].slice(0, 3);
  }
  if (GOAL_KIND[goal]) scores[GOAL_KIND[goal]] += 1;
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  const kind = best[1] > 0 ? best[0] : 'fitness';
  const why = hits[kind] ? `you talk about ${hits[kind].map((w) => `“${w}”`).join(', ')}` : best[1] > 0 ? 'of what the video is for' : 'nothing points elsewhere, so your fitness look';
  return { kind, why: `${KIND_LABEL[kind]}, because ${why}.`, scores };
}

// The words of a timeline that say what it is about: its captions, titles and end cards.
function timelineText(tl) {
  return (tl?.tracks || []).flatMap((t) => t.clips || []).map((c) => c.text).filter(Boolean).join('\n');
}

let lastKind = { key: null, res: null };
/**
 * A look ready to draw: "My brand" becomes the look that fits this video (fitness, life
 * advice or motivation), with brandKind and brandWhy set. Other styles are left as they are.
 */
export function resolveLook(look, { text = '', brief = '', goal = null } = {}) {
  const L = { ...DEFAULT_LOOK, ...(look || {}) };
  if (L.captionStyle !== 'brand') return L;
  const key = `${goal}\u0000${brief}\u0000${text}`;
  if (lastKind.key !== key) lastKind = { key, res: kindFor({ text, brief, goal }) };
  return { ...L, captionStyle: lastKind.res.kind, brandKind: lastKind.res.kind, brandWhy: lastKind.res.why };
}

// The look of a project's timeline (or a saved version of it), ready to draw.
export function lookFor(project, timeline, look = null) {
  return resolveLook(look || timeline?.look || project?.look, { text: `${project?.title || ''}\n${timelineText(timeline)}`, brief: project?.notes || '', goal: project?.goal?.id || null });
}

// ---- Easing -----------------------------------------------------------------------------

const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const ease = {
  outCubic: (x) => 1 - (1 - clamp01(x)) ** 3,
  outBack: (x) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    const t = clamp01(x) - 1;
    return 1 + c3 * t ** 3 + c1 * t ** 2;
  },
};

// ---- Emoji for what is said ----------------------------------------------------------------

const EMOJI = [
  [/\b(money|cash|paid|pay|salary|income|dollars?|budget|rich|profit)\b/i, '💰'],
  [/\b(idea|ideas|tip|tips|trick|hack|smart|genius)\b/i, '💡'],
  [/\b(fire|hot|lit|insane|crazy|wild)\b/i, '🔥'],
  [/\b(love|loved|heart|favorite|favourite|adore)\b/i, '❤️'],
  [/\b(time|minutes?|hours?|fast|quick|quickly|seconds?)\b/i, '⏱️'],
  [/\b(coffee|espresso|latte|cappuccino)\b/i, '☕'],
  [/\b(food|eat|eating|recipe|cook|cooking|dinner|lunch|breakfast)\b/i, '🍽️'],
  [/\b(squats?|deadlifts?|bench|barbell|dumbbells?|weights)\b/i, '🏋️'],
  [/\b(gym|workout|muscle|strong|stronger|strength|lift|lifting|fitness|reps)\b/i, '💪'],
  [/\b(protein|meal|meals|diet|nutrition|macros|healthy)\b/i, '🥗'],
  [/\b(mindset|brain|mental|mind)\b/i, '🧠'],
  [/\b(champion|champions|winner|winners|trophy|victory)\b/i, '🏆'],
  [/\b(discipline|consistency|consistent|every single day)\b/i, '💯'],
  [/\b(dream|dreams|future|potential)\b/i, '🚀'],
  [/\b(grateful|gratitude|thankful|blessed)\b/i, '🙏'],
  [/\b(peace|calm|breathe|healing)\b/i, '🕊️'],
  [/\b(run|running|marathon|steps)\b/i, '🏃'],
  [/\b(sleep|tired|bed|night)\b/i, '🌙'],
  [/\b(sun|sunny|sunrise|sunset|summer|morning)\b/i, '☀️'],
  [/\b(city|downtown|skyline|buildings?)\b/i, '🏙️'],
  [/\b(travel|trip|flight|plane|vacation|holiday)\b/i, '✈️'],
  [/\b(beach|ocean|sea|wave|waves)\b/i, '🌊'],
  [/\b(phone|app|apps|camera)\b/i, '📱'],
  [/\b(laptop|computer|code|coding)\b/i, '💻'],
  [/\b(book|books|read|reading|study|learn|learning)\b/i, '📚'],
  [/\b(music|song|songs|sing)\b/i, '🎵'],
  [/\b(video|videos|film|filming|views)\b/i, '🎬'],
  [/\b(goal|goals|target|win|winning|won)\b/i, '🎯'],
  [/\b(growth|grow|growing|more|increase|up)\b/i, '📈'],
  [/\b(mistake|mistakes|wrong|fail|failed|bad)\b/i, '❌'],
  [/\b(right|correct|yes|done|works)\b/i, '✅'],
  [/\b(warning|careful|danger|stop|never)\b/i, '⚠️'],
  [/\b(secret|secrets|hidden)\b/i, '🤫'],
  [/\b(funny|laugh|lol|haha|joke)\b/i, '😂'],
  [/\b(think|thinking|wonder|why|question)\b/i, '🤔'],
  [/\b(wow|amazing|incredible|beautiful|stunning)\b/i, '🤩'],
  [/\b(new|launch|launching|announce)\b/i, '🆕'],
  [/\b(free|gift|giveaway|bonus)\b/i, '🎁'],
  [/\b(home|house|room|kitchen)\b/i, '🏠'],
  [/\b(dog|dogs|puppy)\b/i, '🐶'],
  [/\b(cat|cats|kitten)\b/i, '🐱'],
  [/\b(plant|plants|garden)\b/i, '🌱'],
  [/\b(car|drive|driving|road)\b/i, '🚗'],
  [/\b(subscribe|follow|like)\b/i, '👉'],
  [/\b(one|first|number one|#1)\b/i, '1️⃣'],
  [/\b(two|second)\b/i, '2️⃣'],
  [/\b(three|third)\b/i, '3️⃣'],
];

// The emoji for a line of text and the word that triggers it, or null.
export function emojiFor(text) {
  const t = String(text || '');
  for (const [re, e] of EMOJI) {
    const m = t.match(re);
    if (m) return { emoji: e, word: m[0] };
  }
  return null;
}

// ---- What is on screen at a frame --------------------------------------------------------

// Graphics and captions at frame f, each with how long it has been up (t) and its length.
// Animations (the Animations track) come first, so captions are drawn over them.
// A transition on a cut (an Animations clip with `transition`, centred on the cut): a white
// flash or a dip to black, strongest right at the cut.
export const TRANSITIONS = [['flash', 'White flash'], ['dip', 'Dip to black']];
export function transitionAlpha(it) {
  const dur = Math.max(0.04, it.dur ?? 0.3);
  // A short hold at full strength around the cut, so the cut frame itself is at the peak.
  const x = clamp01((1 - Math.abs((it.t ?? 0) - dur / 2) / (dur / 2)) * 1.3);
  return it.transition === 'dip' ? clamp01(x * 1.35) : 0.9 * x ** 1.6;
}

export function overlaysAt(timeline, f, rate) {
  const on = activeClipsAt(timeline, f);
  const trans = (on.fx || []).filter((c) => c.transition === 'flash' || c.transition === 'dip').map((c) => ({
    role: 'transition',
    transition: c.transition,
    t: framesToSeconds(f - c.start, rate),
    dur: framesToSeconds(c.duration, rate),
  }));
  const fx = (on.fx || []).filter((c) => addonById(c.addon)).sort((a, b) => a.start - b.start).map((c) => ({
    role: 'addon',
    addon: c.addon,
    x: c.x,
    y: c.y,
    size: c.size,
    flip: !!c.flip,
    t: framesToSeconds(f - c.start, rate),
    dur: framesToSeconds(c.duration, rate),
  }));
  const caps = (on.captions || []).filter((c) => String(c.text || '').trim());
  // A cutaway on the B-roll track covers the picture: some styles move their words up for it.
  const overBroll = (on.broll || []).some((c) => c.assetId && !c.hidden);
  // Chapter cards are numbered in the order they come (01 / 04), so deleting one renumbers.
  const chapters = caps.some((c) => c.role === 'chapter')
    ? (timeline.tracks.find((x) => x.id === 'captions')?.clips || []).filter((c) => c.role === 'chapter').sort((a, b) => a.start - b.start)
    : [];
  return [...trans, ...fx, ...caps.map((c) => ({
    ...(c.role === 'chapter' ? { n: chapters.indexOf(c) + 1, of: chapters.length, chip: c.chip || '' } : {}),
    ...(c.role === 'icon' ? { icon: c.icon || '' } : {}),
    ...(c.role === 'scene' ? { scene: c.scene || 'statement', items: c.items || [], bars: c.bars || null, head: c.head || '' } : {}),
    ...(c.cs && (!c.role || c.role === 'caption') ? { cs: c.cs } : {}),
    text: c.text,
    role: c.role || (c.title === 'Title card' ? 'title' : c.title === 'Call to action' ? 'cta' : c.auto ? 'caption' : 'caption'),
    auto: !!c.auto,
    words: c.words || null,
    emph: !!c.emph,
    kw: !!c.kw,
    ...(overBroll && (!c.role || c.role === 'caption') ? { over: 'broll' } : {}),
    t: framesToSeconds(f - c.start, rate),
    dur: framesToSeconds(c.duration, rate),
  }))];
}

// Which word of a caption is being said at t (seconds since the caption appeared), or -1.
export function wordAt(words, t) {
  if (!words?.length) return -1;
  let k = -1;
  for (let i = 0; i < words.length; i++) if (t >= words[i].a - 0.02) k = i;
  return k;
}

// ---- Key words and punch text ---------------------------------------------------------------

/**
 * Indexes of a caption's key words (the words that carry the message). Captions made from the
 * transcript have them marked (k: 1); for others, a number or a strong word ("never", "free",
 * "mistake") is picked from the text. Returns a Set (empty for none).
 */
export function captionKeys(it) {
  const ws = it.words?.length ? it.words : null;
  if (!ws) return new Set();
  if (ws.some((w) => w.k)) return new Set(ws.map((w, i) => (w.k ? i : -1)).filter((i) => i >= 0));
  if (it.kw && !it.emph) return new Set(); // marked, and none of its words carries the line
  let best = -1;
  let bestV = 2.4;
  ws.forEach((w, i) => {
    const v = wordWeight(w.w);
    if (v > bestV) {
      best = i;
      bestV = v;
    }
  });
  // A line you chose to show big, with no strong word: its longest word.
  if (best < 0 && it.emph) ws.forEach((w, i) => { if (String(w.w).replace(/\W/g, '').length >= 3 && (best < 0 || w.w.length > ws[best].w.length)) best = i; });
  return new Set(best >= 0 ? [best] : []);
}

// Whether a caption is shown as punch text (big), with its key words.
export function isPunch(it, L) {
  return !!(L.punchText && it.emph && (it.role || 'caption') === 'caption' && it.words?.length && captionKeys(it).size);
}

// How far a key word's highlighter has come in (0..1) at t.
export function keyWipe(w, t, timed) {
  return timed ? clamp01((t - w.a + 0.03) / 0.14) : clamp01(t / 0.14);
}

// The punch text's key line at t: { show, scale, alpha, dx (fraction of the short side) }.
export function punchMotion(t, keyAt) {
  const p = (t - keyAt) / 0.2;
  if (p < 0) return { show: false, scale: 1, alpha: 0, dx: 0 };
  const s = t - keyAt - 0.2;
  const dx = s > 0 && s < 0.3 ? Math.sin(s * 90) * 0.007 * (1 - s / 0.3) : 0;
  return { show: true, scale: 1 + 1.1 * (1 - ease.outCubic(p)), alpha: clamp01(p * 2.5), dx };
}

// How a caption moves at t: { scale, alpha, dy (fraction of the frame height) }.
export function motion(role, style, t, dur) {
  const out = Math.max(0, Math.min(1, (dur - t) / 0.18)); // fades over the last 0.18 s
  if (role === 'title' && style === 'headline') {
    return { scale: 0.85 + 0.15 * ease.outBack(t / 0.25), alpha: Math.min(clamp01(t / 0.1), out), dy: (1 - ease.outCubic(t / 0.3)) * -0.015 };
  }
  if (role === 'title') {
    return { scale: 0.4 + 0.6 * ease.outBack(t / 0.38), alpha: Math.min(clamp01(t / 0.12), out), dy: 0 };
  }
  if (role === 'cta') {
    const pulse = t > 0.5 ? 1 + 0.035 * Math.sin((t - 0.5) * Math.PI * 2 * 1.6) : 1;
    return { scale: pulse, alpha: Math.min(clamp01(t / 0.15), out), dy: (1 - ease.outCubic(t / 0.4)) * 0.12 };
  }
  if (style === 'clean') return { scale: 1, alpha: 1, dy: 0 };
  // Life advice: rises gently into place, nothing bounces.
  if (style === 'advice') return { scale: 1, alpha: clamp01(t / 0.25), dy: (1 - ease.outCubic(t / 0.35)) * 0.02 };
  // Motivation: a slow push in, like a film.
  if (style === 'motivation') return { scale: 1 + 0.05 * clamp01(t / Math.max(1, dur)), alpha: clamp01(t / 0.15), dy: 0 };
  // Fitness: snaps in from the left like the start of a rep.
  if (style === 'fitness') return { scale: 0.9 + 0.1 * ease.outBack(t / 0.2), alpha: clamp01(t / 0.08), dy: 0, dx: -(1 - ease.outCubic(t / 0.2)) * 0.06 };
  // Cinematic stack: the caption is still; its words fade in as they are said (drawStack).
  if (style === 'stack') return { scale: 1, alpha: Math.min(clamp01(t / 0.05), out), dy: 0 };
  // The designer styles: the caption is still; its words come in as they are said (look-pro.js).
  if (isPro(style)) return { scale: 1, alpha: Math.min(clamp01(t / 0.05), out), dy: 0 };
  // One word: the caption itself is still; each word pops in its own box (drawWord).
  if (style === 'word') return { scale: 1, alpha: Math.min(clamp01(t / 0.04), out), dy: 0 };
  if (style === 'boxed') return { scale: 1, alpha: clamp01(t / 0.1), dy: (1 - ease.outCubic(t / 0.18)) * 0.01 };
  return { scale: 0.82 + 0.18 * ease.outBack(t / 0.16), alpha: clamp01(t / 0.06), dy: 0 };
}

// The emoji of a caption at t: { emoji, grow (0.3..1+), tilt (radians) } once its word is
// said (or with the caption, without word timings), else null.
export function emojiPop(it, t) {
  const e = emojiFor(it.text);
  if (!e) return null;
  const k = it.words ? it.words.findIndex((w) => w.w.toLowerCase().replace(/[^a-z0-9#']/g, '').includes(e.word.toLowerCase())) : 0;
  const at = it.words && k >= 0 ? it.words[k].a : 0;
  if (t < at) return null;
  const p = t - at;
  return { emoji: e.emoji, grow: 0.3 + 0.7 * ease.outBack(p / 0.3), tilt: Math.sin(p * 6) * 0.08 * Math.exp(-p * 2) };
}

// One word at a time means one line at a time: when the next line starts while the last is
// still fading out, only the new one shows (never a second word stacked above).
export function shownItems(items, L) {
  let all = items || [];
  // While a page is up, it says the words: the captions (and the app's other graphics) wait.
  if (all.some((it) => it.role === 'scene' && sceneAlpha(it) > 0.05)) {
    all = all.filter((it) => it.role === 'scene' || it.role === 'transition' || it.role === 'addon');
  }
  // While an icon or big words are up, they say the words: the captions step aside.
  if (all.some((it) => (it.role === 'icon' && iconById(it.icon)) || (it.role === 'big' && String(it.text || '').trim()))) {
    all = all.filter((it) => (it.role || 'caption') !== 'caption');
  }
  if (L.captionStyle !== 'word') return all;
  const caps = all.filter((it) => (it.role || 'caption') === 'caption');
  if (caps.length < 2) return all;
  const newest = caps.reduce((a, b) => ((b.t ?? 10) < (a.t ?? 10) ? b : a));
  return all.filter((it) => (it.role || 'caption') !== 'caption' || it === newest);
}

/** How far in a chapter card is (0..1): a quick dissolve in, and out at its end. */
export function chapterAlpha(it) {
  const t = it.t ?? 10;
  const dur = it.dur ?? 20;
  return Math.min(clamp01(t / 0.25), clamp01((dur - t) / 0.2));
}

// The heading's rise into place (0 = in place).
function chapterRise(t) {
  return 1 - ease.outCubic(clamp01(t / 0.35));
}

/**
 * As it was said: a word the transcriber capitalised ("Own", "The") shows in lower case, like
 * the reference captions; "I", acronyms (AI, CTA) and numbers stay as they are.
 */
export function spokenCase(w) {
  const s = String(w || '');
  if (/^I(['’][a-z]+)?[,.!?…]*$/.test(s)) return s;
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 2 && letters === letters.toUpperCase()) return s;
  return s.toLowerCase();
}

/**
 * A key for what drawOverlays would draw (without the progress bar): two frames with the
 * same key look the same. Lets a renderer draw each distinct picture once: a caption that
 * sits still for a second is one picture, not thirty.
 */
export function frameKey(items, look = DEFAULT_LOOK) {
  const L = resolveLook(look);
  const q = (x, step) => Math.round(x / step);
  const parts = [];
  for (const it of shownItems(items, L)) {
    const t = it.t ?? 10;
    const role = it.role || 'caption';
    if (role === 'chapter') {
      parts.push(['chapter', it.text, it.n || 0, it.of || 0, it.chip || '', chapterLabel(L), q(chapterAlpha(it), 1 / 60), q(chapterRise(t), 0.02)].join('|'));
      continue;
    }
    if (role === 'icon') {
      const m = iconMotion(t, it.dur ?? 1.6);
      if (!iconById(it.icon) || m.alpha <= 0.001) continue;
      parts.push(['icon', it.icon, it.text, q(m.alpha, 1 / 120), q(m.scale, 0.004), q(m.dy, 0.0004), q(m.tilt, 0.003)].join('|'));
      continue;
    }
    if (role === 'big') {
      const b = bigState(it);
      if (!b) continue;
      parts.push(['big', it.text, q(b.out, 1 / 60), b.p.map((x) => q(x, 0.04)).join(',')].join('|'));
      continue;
    }
    if (role === 'transition') {
      const a = transitionAlpha(it);
      if (a > 0.004) parts.push(`tr|${it.transition}|${q(a, 1 / 128)}`);
      continue;
    }
    if (role === 'scene') {
      parts.push(sceneKey(it, L));
      continue;
    }
    if (role === 'addon') {
      const a = addonById(it.addon);
      const k = addonFrame(a, t);
      const alpha = addonAlpha(t, it.dur ?? Infinity);
      if (k < 0 || alpha <= 0.001) continue;
      const p = addonPlacement(it);
      parts.push(['addon', a.id, k, q(alpha, 1 / 255), q(p.x, 0.0005), q(p.y, 0.0005), q(p.size, 0.0005), p.flip ? 1 : 0].join('|'));
      continue;
    }
    parts.push(captionKey(it, t, role, role === 'title' || role === 'cta' ? L : captionLook(L, it.cs)));
  }
  const handle = String(L.handle || '').trim();
  if (handle) parts.push(`@${handle}`);
  const fr = frameOf(L);
  if (fr !== 'none') parts.push(`F${fr}`);
  if (L.cover) parts.push(`C${coverKey(L.cover)}`);
  if (L.coverTitle && shownItems(items, L).some((it) => it.role === 'title')) parts.push(`T${coverKey(L.coverTitle)}`);
  const place = captionPlace(L);
  const at = place.moved ? `~${place.size}/${place.y}/${place.x}` : '';
  const tl = L.titleLook === 'headline' ? 'H' : '';
  return parts.filter(Boolean).length ? `${L.captionStyle}|${L.accent}|${L.emojis ? 1 : 0}${L.keyWords ? 'k' : ''}${L.punchText ? 'p' : ''}${tl}${at}#${parts.filter(Boolean).join('#')}` : '';
}

// What a caption looks like at t, as a string (frameKey), with its own look.
function captionKey(it, t, role, L) {
  const q = (x, step) => Math.round(x / step);
  {
    const m = motion(role, role === 'title' && L.titleLook === 'headline' ? 'headline' : L.captionStyle, t, it.dur ?? 20);
    if (m.alpha <= 0.001) return '';
    const punch = role === 'caption' && !isPro(L.captionStyle) && isPunch(it, L);
    const word = role === 'caption' && L.captionStyle === 'word' && !punch ? oneWord(it, t).k
      : role === 'caption' && (L.captionStyle === 'bold' || L.captionStyle === 'fitness' || L.captionStyle === 'motivation' || punch) && it.words?.length ? wordAt(it.words, t) : -1;
    const e = L.emojis && role === 'caption' && !punch && !isPro(L.captionStyle) ? emojiPop(it, t) : null;
    let fx = '';
    if (punch) {
      const keyAt = it.words[Math.min(...captionKeys(it))].a;
      fx = `P${q(Math.max(-0.05, Math.min(0.6, t - keyAt)), 1 / 120)}`;
    } else if (role === 'caption' && L.keyWords) {
      const timed = it.words?.some((w) => w.a > 0);
      fx = [...captionKeys(it)].map((i) => q(keyWipe(it.words[i], t, timed), 0.02)).join(',');
    }
    // One word: each word pops in.
    if (!punch && role === 'caption' && L.captionStyle === 'word') fx += `W${q(oneWord(it, t).pop, 0.04)}`;
    // Motivation: the newest word fades in.
    if (!punch && role === 'caption' && L.captionStyle === 'motivation' && word >= 0) fx += `R${q(revealOf(it.words[word], t), 0.05)}`;
    // Cinematic stack: which group of words is up, each word's fade, and the big word's grey to white.
    if (!punch && role === 'caption' && L.captionStyle === 'stack') {
      const st = stackAt(it, t);
      fx += st ? `S${st.n}:${st.words.map((w) => q(w.r, 0.05)).join(',')}:${q(st.glow, 0.05)}${it.over ? 'B' : ''}` : 'S-';
    }
    if (role === 'caption' && isPro(L.captionStyle)) fx += `X${proKey(it, t, L)}${it.over ? 'B' : ''}${it.emph ? '!' : ''}`;
    return [role, it.text, q(m.alpha, 1 / 255), q(m.scale, 0.002), q(m.dy, 0.0005), q(m.dx || 0, 0.0005), word,
      e ? `${q(e.grow, 0.01)}/${q(e.tilt, 0.004)}` : '', fx, csKey(it.cs)].join('|');
  }
}

// ---- Drawing -----------------------------------------------------------------------------

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// How wide a caption may be. On a vertical video, clear of the buttons TikTok, Reels and
// Shorts put down the right side (safe-zones.js): centred, it ends at 86% of the width.
export function textWidth(W, H, share) {
  return H > W * 1.4 ? W * Math.min(share, 0.72) : W * share;
}

function wrapWords(ctx, words, maxWidth) {
  const lines = [];
  let line = [];
  let width = 0;
  // A wider gap than a plain space: outlined bold words otherwise touch.
  const space = ctx.measureText(' ').width + ctx.measureText('M').width * 0.18;
  for (const w of words) {
    const ww = ctx.measureText(w.w).width;
    if (line.length && width + space + ww > maxWidth) {
      lines.push({ words: line, width });
      line = [];
      width = 0;
    }
    width += (line.length ? space : 0) + ww;
    line.push({ ...w, width: ww });
  }
  if (line.length) lines.push({ words: line, width });
  // Every word stays: a long caption takes another line rather than losing its end.
  return { lines, space };
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Dark text on a light accent, light text on a dark one.
export function inkOn(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

/**
 * Draws captions and graphics. items: from overlaysAt (or plain { text } for a still frame).
 * look: { captionStyle, accent, emojis, progressBar, progress (0..1) }.
 */
const coverKey = (c) => [c.x0, c.y0, c.x1, c.y1].map((x) => Math.round((x || 0) * 1000)).join(',');

/**
 * Covers words burned into the recording: an opaque band (or box) over cover { x0, y0, x1, y1 },
 * shares of the picture, with soft ends. The same in the preview, the renders and the worker.
 */
export function drawCover(ctx, W, H, cover) {
  const x0 = Math.max(0, cover.x0) * W;
  const x1 = Math.min(1, cover.x1) * W;
  const y0 = Math.max(0, cover.y0) * H;
  const y1 = Math.min(1, cover.y1) * H;
  if (!(x1 > x0 && y1 > y0)) return;
  const full = x1 - x0 > W * 0.98;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgb(14, 14, 18)';
  ctx.beginPath();
  if (full) ctx.rect(0, y0, W, y1 - y0);
  else if (ctx.roundRect) ctx.roundRect(x0, y0, x1 - x0, y1 - y0, Math.min(W, H) * 0.025);
  else ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.fill();
  // A soft edge above and below, so the band reads as part of the design.
  const f = Math.min(H * 0.02, (y1 - y0) * 0.3);
  for (const [a, b] of [[y0 - f, y0], [y1 + f, y1]]) {
    const g = ctx.createLinearGradient(0, a, 0, b);
    g.addColorStop(0, 'rgba(14, 14, 18, 0)');
    g.addColorStop(1, 'rgba(14, 14, 18, 0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(full ? 0 : x0, Math.min(a, b), full ? W : x1 - x0, f);
  }
  ctx.restore();
}

export function drawOverlays(ctx, W, H, items, look = DEFAULT_LOOK) {
  const L = resolveLook(look);
  const base = Math.min(W, H);
  ctx.save();
  // Chapter cards first: the captions sit on top of them.
  const shown = shownItems(items, L);
  const ordered = [...shown.filter((it) => it.role === 'transition'), ...shown.filter((it) => it.role === 'chapter'), ...shown.filter((it) => it.role !== 'chapter' && it.role !== 'transition')];
  const cardUp = shown.some((it) => it.role === 'chapter' && chapterAlpha(it) > 0.05);
  const capsUp = shown.some((it) => (it.role || 'caption') === 'caption' && String(it.text || '').trim());
  // The designer styles' frame on the picture (a vignette, a rounded card on black, a halo).
  drawFrame(ctx, W, H, L);
  // Words burned into the recording, covered (the new captions go on top).
  if (L.cover) drawCover(ctx, W, H, L.cover);
  if (L.coverTitle && shown.some((it) => it.role === 'title')) drawCover(ctx, W, H, L.coverTitle);
  // Cinematic stack: the bottom of the picture fades to black under the words, like a film.
  if (L.captionStyle === 'stack') {
    const a = Math.max(0, ...shown.filter((it) => (it.role || 'caption') === 'caption' && !it.over).map((it) => motion('caption', 'stack', it.t ?? 10, it.dur ?? 20).alpha));
    if (a > 0.004) drawStackShade(ctx, W, H, a);
  }
  for (const it of ordered) {
    const t = it.t ?? 10;
    const dur = it.dur ?? 20;
    const role = it.role || 'caption';
    if (role === 'transition') {
      // On the picture, under the words.
      const a = transitionAlpha(it);
      if (a <= 0.004) continue;
      ctx.globalAlpha = a;
      ctx.fillStyle = it.transition === 'dip' ? '#000' : '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      continue;
    }
    if (role === 'chapter') {
      ctx.globalAlpha = 1;
      drawChapter(ctx, W, H, it, L, base);
      continue;
    }
    if (role === 'scene') {
      ctx.globalAlpha = 1;
      drawScene(ctx, W, H, it, L);
      continue;
    }
    if (role === 'addon') {
      ctx.globalAlpha = 1;
      drawAddon(ctx, W, H, it, L.accent);
      continue;
    }
    if (role === 'icon') {
      ctx.globalAlpha = 1;
      drawIconTile(ctx, W, H, { icon: it.icon, label: it.text, t, dur }, L.accent);
      continue;
    }
    if (role === 'big') {
      ctx.globalAlpha = 1;
      drawBig(ctx, W, H, it, L, base);
      continue;
    }
    if (role === 'title' || role === 'cta') {
      const mc = motion(role, role === 'title' && L.titleLook === 'headline' ? 'headline' : L.captionStyle, t, dur);
      if (mc.alpha <= 0.001) continue;
      ctx.globalAlpha = mc.alpha;
      // The end card goes to the top while a caption is up, so the words said under it show.
      drawCard(ctx, W, H, it.text, role, role === 'cta' && capsUp ? { ...mc, top: true } : mc, L, base);
      continue;
    }
    // While a chapter card darkens the top half, captions sit below it, not on it.
    const CL = captionLook(L, it.cs);
    drawCaption(ctx, W, H, it, t, dur, role, cardUp && (CL.captionY || 0) < 0 ? { ...CL, captionY: 0 } : CL, base);
  }
  ctx.globalAlpha = 1;
  if (String(L.handle || '').trim()) drawHandle(ctx, W, H, L, base);
  if (L.progressBar && Number.isFinite(look?.progress)) {
    const h = Math.max(3, Math.round(base * 0.008));
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(0, 0, W, h);
    ctx.fillStyle = L.accent;
    ctx.fillRect(0, 0, W * clamp01(look.progress), h);
  }
  ctx.restore();
}

// A caption (or a caption-like item), with the look for that caption (captionLook).
function drawCaption(ctx, W, H, it, t, dur, role, L, base) {
  {
    const m = motion(role, L.captionStyle, t, dur);
    if (m.alpha <= 0.001) return;
    ctx.globalAlpha = m.alpha;
    const punch = role === 'caption' && !isPro(L.captionStyle) && isPunch(it, L);
    // Finishing touch: captions bigger or smaller, higher or lower, left or right (cards stay
    // where they are); one caption can also move or grow on its own.
    const place = captionPlace(L);
    const cs = it.cs || {};
    const size = place.size * (cs.size || 1);
    const dx = place.x + (cs.x || 0);
    const dy = place.y + (cs.y || 0);
    ctx.save();
    if (Math.abs(size - 1) > 1e-6 || dx || dy) {
      ctx.translate(W * (0.5 + dx), H * (0.66 + dy));
      ctx.scale(size, size);
      ctx.translate(-W / 2, -H * 0.66);
    }
    if (punch) drawPunch(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'fitness') drawFitness(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'advice') drawAdvice(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'motivation') drawMotivation(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'stack') drawStack(ctx, W, H, it, t, m, L, base);
    else if (isPro(L.captionStyle)) drawPro(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'bold') drawBold(ctx, W, H, it, t, m, L, base);
    else if (L.captionStyle === 'word') drawWord(ctx, W, H, it, t, m, L, base);
    else drawSimple(ctx, W, H, it, m, L, base);
    if (L.emojis && role === 'caption' && !punch && !isPro(L.captionStyle)) {
      const e = emojiPop(it, t);
      if (e) {
        const size = Math.round(base * 0.13 * e.grow);
        ctx.save();
        ctx.globalAlpha = m.alpha;
        ctx.translate(W / 2, H * 0.555);
        ctx.rotate(e.tilt);
        ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(e.emoji, 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
  }
}

function drawBold(ctx, W, H, it, t, m, L, base) {
  const size = Math.round(base * 0.078);
  ctx.font = `900 ${size}px ${L.face || FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const words = it.words?.length ? it.words : String(it.text).split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0, b: 0 }));
  const { lines, space } = wrapWords(ctx, words, textWidth(W, H, 0.84));
  const lineH = size * 1.18;
  const cy = H * 0.7 + m.dy * H;
  const now = it.words?.length ? wordAt(it.words, t) : -1;
  const keys = L.keyWords ? captionKeys(it) : new Set();
  const timed = it.words?.some((w) => w.a > 0);
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(m.scale, m.scale);
  // Where each word sits, then two passes: the highlighters behind, then the words.
  const placed = [];
  let idx = 0;
  lines.forEach((line, j) => {
    let x = -line.width / 2;
    const y = (j - (lines.length - 1) / 2) * lineH;
    line.words.forEach((w, n) => {
      placed.push({ w, x, y, idx, first: n === 0, on: idx === now, wipe: keys.has(idx) ? keyWipe(w, t, timed) : 0 });
      x += w.width + space;
      idx++;
    });
  });
  const grow = (p) => {
    const g = p.on ? 1.08 : 1 + 0.06 * p.wipe;
    if (g === 1) return;
    ctx.translate(p.x + p.w.width / 2, p.y);
    ctx.scale(g, g);
    ctx.translate(-(p.x + p.w.width / 2), -p.y);
  };
  const pad = size * 0.14;
  for (const p of placed) {
    if (p.wipe <= 0) continue;
    // A highlighter in the accent colour sweeps in behind the key word as it is said; key
    // words side by side ("biggest mistake") share one.
    const joined = !p.first && keys.has(p.idx - 1);
    const x0 = joined ? p.x - space - pad : p.x - pad;
    ctx.save();
    if (!joined) grow(p);
    ctx.shadowColor = joined ? 'transparent' : 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = size * 0.2;
    ctx.shadowOffsetY = size * 0.06;
    ctx.fillStyle = L.accent;
    roundRect(ctx, x0, p.y - size * 0.6, (p.x + p.w.width + pad - x0) * ease.outCubic(p.wipe), size * 1.16, size * 0.18);
    ctx.fill();
    ctx.restore();
  }
  ctx.lineJoin = 'round';
  for (const p of placed) {
    ctx.save();
    grow(p);
    if (p.wipe < 0.5) {
      ctx.lineWidth = Math.max(2, size * 0.16) * (L.outline === 'thick' ? 1.9 : 1);
      ctx.strokeStyle = L.outline === 'none' ? 'transparent' : 'rgba(0,0,0,0.9)';
      ctx.strokeText(p.w.w, p.x, p.y);
    }
    ctx.fillStyle = p.wipe >= 0.5 ? inkOn(L.accent) : p.on ? L.accent : L.ink || '#fff';
    ctx.fillText(p.w.w, p.x, p.y);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * One word: which word of a caption shows at t, and how far its pop-in is (0..1).
 * With word timings, the word being said (the first until it is said); without, the caption's
 * words spread evenly over its length. { k, w (the word), pop, key (a key word) }.
 */
export function oneWord(it, t) {
  const words = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w) => ({ w }));
  if (!words.length) return { k: -1, w: '', pop: 1, key: false };
  let k;
  let since;
  if (it.words?.some((w) => w.a > 0)) {
    k = Math.max(0, wordAt(it.words, t));
    since = t - (it.words[k].a || 0);
  } else {
    const per = Math.max(0.12, (it.dur ?? 2) / words.length);
    k = Math.min(words.length - 1, Math.max(0, Math.floor(t / per)));
    since = t - k * per;
  }
  return { k, w: words[k].w, pop: clamp01(since / 0.1), key: !!it.words?.length && captionKeys(it).has(k) };
}

function drawWord(ctx, W, H, it, t, m, L, base) {
  const one = oneWord(it, t);
  if (!one.w) return;
  // Like the reference: the word as spoken (case and comma kept), black on a small white box at
  // chest height, popping in as it is said. A key word gets your accent colour.
  const text = spokenCase(one.w);
  const size = Math.round(base * 0.056);
  ctx.font = `800 ${size}px ${L.face || FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  // Long words shrink to fit, never off the frame.
  const width = ctx.measureText(text).width;
  const fit = Math.min(1, (W * 0.8) / Math.max(1, width + size * 0.6));
  const padX = size * 0.3;
  const boxW = width + padX * 2;
  const boxH = size * 1.32;
  const grow = 0.72 + 0.28 * ease.outBack(one.pop);
  const key = L.keyWords && one.key;
  ctx.save();
  ctx.translate(W / 2, H * 0.62 + m.dy * H);
  ctx.scale(grow * fit, grow * fit);
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = size * 0.2;
  ctx.shadowOffsetY = size * 0.05;
  ctx.fillStyle = key ? L.accent : L.ink || '#fff';
  roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, size * 0.16);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = key ? inkOn(L.accent) : L.ink ? inkOn(L.ink) : '#0b0b0b';
  ctx.fillText(text, 0, size * 0.04);
  ctx.restore();
}

// A colour with see-through: '#RRGGBB' and 0..1.
function tint(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Text with letters spaced out, centred or left-aligned at x; returns its width.
function spacedText(ctx, text, x, y, gap, align = 'left') {
  const chars = [...String(text)];
  const w = chars.reduce((s, c) => s + ctx.measureText(c).width, 0) + gap * Math.max(0, chars.length - 1);
  let at = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.textAlign = 'left';
  for (const c of chars) {
    ctx.fillText(c, at, y);
    at += ctx.measureText(c).width + gap;
  }
  return w;
}

// ---- Big words ("STILL CREATING / BAD EDIT") -----------------------------------------------

/**
 * Where big words are at: p = how far in each word is (0..1, as it is said), out = how far
 * from gone (1 = fully up). null when nothing shows.
 */
export function bigState(it) {
  const { top, bottom } = bigLines(it.text);
  const n = top.length + bottom.length;
  if (!n) return null;
  const t = it.t ?? 10;
  const dur = it.dur ?? 20;
  const out = clamp01((dur - t) / 0.22);
  if (out <= 0.001) return null;
  const timed = it.words?.length === n && it.words.some((w) => w.a > 0);
  const p = Array.from({ length: n }, (_, i) => clamp01((t - (timed ? it.words[i].a - 0.04 : i * 0.09)) / 0.24));
  if (!p.some((x) => x > 0)) return null;
  return { top, bottom, p, out };
}

// A colour mixed toward white (k 0..1).
function lighter(hex, k) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0x7c8cff;
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k));
  return `rgb(${c.join(',')})`;
}

/**
 * Two lines over the chest: the lead-in small and white, the strong word big in your colour
 * (lighter at the top). Each word rises into place out of a blur as it is said; the line in
 * colour lands with a little overshoot. It all lifts away at the end.
 */
function drawBig(ctx, W, H, it, L, base) {
  const b = bigState(it);
  if (!b) return;
  const maxW = textWidth(W, H, 0.9);
  const canBlur = typeof ctx.filter === 'string';
  const lines = [
    { words: b.top.map((w) => w.toUpperCase()), size: Math.round(base * 0.074), weight: 800, from: 0 },
    { words: b.bottom.map((w) => w.toUpperCase()), size: Math.round(base * 0.122), weight: 900, from: b.top.length },
  ].filter((l) => l.words.length);
  // Fit each line to the width.
  for (const l of lines) {
    ctx.font = `${l.weight} ${l.size}px ${FONT}`;
    const w = ctx.measureText(l.words.join(' ')).width;
    if (w > maxW) l.size = Math.floor(l.size * (maxW / w));
  }
  const gap = Math.round(base * 0.004);
  const blockH = lines.reduce((s, l) => s + l.size * 0.92, 0) + gap * (lines.length - 1);
  let y = H * 0.56 - blockH / 2 - (1 - b.out) * base * 0.03;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const l of lines) {
    ctx.font = `${l.weight} ${l.size}px ${FONT}`;
    const space = ctx.measureText(' ').width * 0.8;
    const widths = l.words.map((w) => ctx.measureText(w).width);
    const lineW = widths.reduce((s, w) => s + w, 0) + space * (l.words.length - 1);
    const baseline = y + l.size * 0.8;
    let x = W / 2 - lineW / 2;
    const colour = l.from > 0 || lines.length === 1;
    for (let i = 0; i < l.words.length; i++) {
      const p = b.p[l.from + i];
      if (p > 0) {
        const e = ease.outCubic(p);
        ctx.save();
        ctx.globalAlpha = clamp01(p * 1.6) * b.out;
        const cx = x + widths[i] / 2;
        ctx.translate(cx, baseline + (1 - e) * l.size * 0.38);
        if (colour) {
          const g = 1 + 0.22 * (1 - ease.outBack(p));
          ctx.scale(g, g);
        }
        if (canBlur && p < 1) ctx.filter = `blur(${((1 - e) * l.size * 0.16).toFixed(1)}px)`;
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = l.size * 0.22;
        ctx.shadowOffsetY = l.size * 0.04;
        if (colour) {
          const grad = ctx.createLinearGradient(0, -l.size * 0.78, 0, 0);
          grad.addColorStop(0, lighter(L.accent, 0.6));
          grad.addColorStop(1, L.accent);
          ctx.fillStyle = grad;
        } else ctx.fillStyle = '#ffffff';
        ctx.fillText(l.words[i], -widths[i] / 2, 0);
        ctx.restore();
      }
      x += widths[i] + space;
    }
    y += l.size * 0.92 + gap;
  }
  ctx.restore();
}

/**
 * A chapter card, like the reference: the top half goes dark with a bar ("IN THIS VIDEO",
 * a chip, 01 / 04) and the point in two lines (white, then your accent colour); you move to
 * the bottom half (preview.js drawComposite), and it all dissolves in.
 */
/** The label on a chapter card's bar. */
export function chapterLabel(L) {
  return String(L?.chapterLabel || '').trim().toUpperCase().slice(0, 18) || 'IN THIS VIDEO';
}

function drawChapter(ctx, W, H, it, L, base) {
  const a = chapterAlpha(it);
  if (a <= 0.001) return;
  const t = it.t ?? 10;
  const PH = splitHeight(H);
  const feather = Math.round(H * 0.05);
  ctx.save();
  ctx.globalAlpha = a;
  const g = ctx.createLinearGradient(0, 0, 0, PH + feather);
  const edge = PH / (PH + feather);
  g.addColorStop(0, '#040708');
  g.addColorStop(edge * 0.7, '#0a1316');
  g.addColorStop(edge, 'rgba(10,19,22,0.97)');
  g.addColorStop(1, 'rgba(10,19,22,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, PH + feather);
  // A soft glow of your colour behind the heading.
  const glow = ctx.createRadialGradient(W / 2, PH * 0.62, 0, W / 2, PH * 0.62, W * 0.75);
  glow.addColorStop(0, tint(L.accent, 0.11));
  glow.addColorStop(1, tint(L.accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, PH);

  // The bar: a thin outline with the label, the chip and the count.
  const fs = Math.round(base * 0.024);
  const barY = PH * 0.34;
  const barX = W * 0.07;
  const barW = W * 0.86;
  const barH = fs * 2.2;
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(1, base * 0.0018);
  roundRect(ctx, barX, barY - barH / 2, barW, barH, barH * 0.22);
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fs}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  // The label: a template's ("MYTH VS FACT", "WORKOUT"), else IN THIS VIDEO.
  const labelW = spacedText(ctx, chapterLabel(L), barX + fs * 0.9, barY, fs * 0.32);
  const count = it.of ? `${String(it.n || 1).padStart(2, '0')} / ${String(it.of).padStart(2, '0')}` : '';
  ctx.fillStyle = L.accent;
  const countW = count ? spacedText(ctx, count, barX + barW - fs * 0.9, barY, fs * 0.12, 'right') : 0;
  const chip = String(it.chip || '').trim();
  if (chip) {
    const cx = barX + fs * 0.9 + labelW + fs * 1.1;
    const room = barX + barW - fs * 0.9 - countW - fs * 1.1 - cx;
    ctx.font = `700 ${fs}px ${FONT}`;
    let label = chip;
    while (label.length > 3 && ctx.measureText(label).width + fs * 1.9 > room) label = label.slice(0, -1);
    if (label !== chip) label = label.replace(/\s+\S*$/, '') || label;
    const cw = ctx.measureText(label).width + fs * 1.9;
    if (cw <= room + 0.5) {
      ctx.fillStyle = '#fff';
      roundRect(ctx, cx, barY - fs * 0.78, cw, fs * 1.56, fs * 0.3);
      ctx.fill();
      ctx.fillStyle = L.accent;
      ctx.beginPath();
      ctx.arc(cx + fs * 0.6, barY, fs * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b0b0b';
      ctx.textAlign = 'left';
      ctx.fillText(label, cx + fs * 1.05, barY + fs * 0.03);
    }
  }

  // The heading: two even lines, white then your colour, rising into place.
  const words = String(it.text || '').toUpperCase().split(/\s+/).filter(Boolean);
  let size = Math.round(base * 0.088);
  ctx.font = `900 ${size}px ${FONT}`;
  let lines = [words.join(' ')];
  if (words.length > 1) {
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const wide = Math.max(...pair.map((x) => ctx.measureText(x).width));
      if (!best || wide < best.wide) best = { pair, wide };
    }
    lines = best.pair;
  }
  const maxW = W * 0.84;
  const wide = Math.max(...lines.map((x) => ctx.measureText(x).width));
  if (wide > maxW) {
    size = Math.floor((size * maxW) / wide);
    ctx.font = `900 ${size}px ${FONT}`;
  }
  const lineH = size * 1.06;
  const cy = PH * 0.64 + chapterRise(t) * H * 0.012;
  ctx.textAlign = 'center';
  lines.forEach((line, j) => {
    const y = cy + (j - (lines.length - 1) / 2) * lineH;
    ctx.fillStyle = j === lines.length - 1 && lines.length > 1 ? L.accent : '#fff';
    ctx.fillText(line, W / 2, y);
  });
  ctx.restore();
}

function drawSimple(ctx, W, H, it, m, L, base) {
  const size = Math.round(base * 0.068);
  ctx.font = `700 ${size}px ${L.face || FONT}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  // Key words in the accent colour.
  const keys = L.keyWords ? captionKeys(it) : new Set();
  const src = it.words?.length ? it.words : String(it.text).split(/\s+/).filter(Boolean).map((w) => ({ w }));
  const { lines } = wrapWords(ctx, src.map((w, i) => ({ w: w.w, key: keys.has(i) })), textWidth(W, H, 0.86));
  const lineH = Math.round(size * 1.3);
  const pad = Math.round(size * 0.28);
  const blockTop = Math.round(H * 0.7 - (lines.length * lineH) / 2 + m.dy * H);
  lines.forEach((line, j) => {
    const textLine = line.words.map((w) => w.w).join(' ');
    const w = ctx.measureText(textLine).width;
    const x = (W - w) / 2;
    const y = blockTop + j * lineH;
    if (L.captionStyle === 'clean') {
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = size * 0.25;
      ctx.shadowOffsetY = size * 0.06;
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - pad, y - pad, w + pad * 2, size + pad * 2);
    }
    let wx = x;
    for (const word of line.words) {
      ctx.fillStyle = word.key ? L.accent : L.ink || '#fff';
      ctx.fillText(word.w, wx, y);
      wx += ctx.measureText(`${word.w} `).width;
    }
    ctx.shadowColor = 'transparent';
  });
}

// Punch text: a key line shown big. The words around the key word sit small above and below
// it; the key word itself slams in, in capitals and the accent colour, as it is said, with a
// little shake as it lands.
function drawPunch(ctx, W, H, it, t, m, L, base) {
  const words = it.words;
  const ks = [...captionKeys(it)].sort((a, b) => a - b);
  const k0 = ks[0];
  const k1 = ks[ks.length - 1];
  const before = words.slice(0, k0);
  const key = words.slice(k0, k1 + 1);
  const after = words.slice(k1 + 1);
  const now = wordAt(words, t);
  const fit = isBrandFace(L.captionStyle);
  const face = L.face || (fit ? BRAND_FACE : FONT);
  const weight = fit ? '400' : '900';
  const small = Math.round(base * (fit ? 0.08 : 0.066));
  let big = Math.round(base * (fit ? 0.2 : 0.17));
  const keyText = key.map((w) => w.w).join(' ').replace(/[,.;:!?…]+$/, '').toUpperCase();
  ctx.font = `${weight} ${big}px ${face}`;
  // Too wide for the frame (clear of the app buttons on a vertical video): two words or more
  // stack on two lines at full size; only what still doesn't fit gets smaller.
  const maxW = textWidth(W, H, 0.88);
  let keyLines = [keyText];
  if (ctx.measureText(keyText).width > maxW) {
    const parts = keyText.split(/\s+/);
    let best = null;
    for (let i = 1; i < parts.length; i++) {
      const pair = [parts.slice(0, i).join(' '), parts.slice(i).join(' ')];
      const wide = Math.max(...pair.map((x) => ctx.measureText(x).width));
      if (!best || wide < best.wide) best = { pair, wide };
    }
    if (best) keyLines = best.pair;
  }
  const kw = Math.max(...keyLines.map((x) => ctx.measureText(x).width));
  if (kw > maxW) big = Math.floor((big * maxW) / kw);
  ctx.font = `${weight} ${small}px ${face}`;
  const shown = (ws) => (fit ? ws.map((w) => ({ ...w, w: String(w.w).toUpperCase() })) : ws);
  const wrap = (ws, off) => (ws.length ? wrapWords(ctx, ws.map((w, i) => ({ ...w, i: off + i })), textWidth(W, H, 0.86)).lines.slice(0, 2) : []);
  const top = wrap(shown(before), 0);
  const bottom = wrap(shown(after), k1 + 1);
  const space = ctx.measureText(' ').width + ctx.measureText('M').width * 0.18;
  const lineH = small * 1.15;
  const keyH = big * 1.02 * keyLines.length;
  const total = (top.length + bottom.length) * lineH + keyH;
  const cy = H * 0.66 + m.dy * H;
  ctx.save();
  ctx.translate(W / 2, cy);
  if (L.captionStyle === 'fitness') ctx.transform(1, 0, -SLANT, 1, 0, 0);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const smallLine = (line, y) => {
    let x = -line.width / 2;
    for (const w of line.words) {
      ctx.lineWidth = Math.max(2, small * 0.16) * (L.outline === 'thick' ? 1.9 : 1);
      ctx.strokeStyle = L.outline === 'none' ? 'transparent' : 'rgba(0,0,0,0.9)';
      ctx.strokeText(w.w, x, y);
      ctx.fillStyle = w.i === now ? L.accent : L.ink || '#fff';
      ctx.fillText(w.w, x, y);
      x += w.width + space;
    }
  };
  ctx.save();
  ctx.scale(m.scale, m.scale);
  let y = -total / 2 + lineH / 2;
  for (const line of top) {
    smallLine(line, y);
    y += lineH;
  }
  ctx.restore();
  const keyY = -total / 2 + top.length * lineH + keyH / 2;
  const pm = punchMotion(t, key[0].a);
  if (pm.show) {
    ctx.save();
    ctx.globalAlpha *= pm.alpha;
    ctx.translate(pm.dx * base, keyY);
    ctx.scale(pm.scale, pm.scale);
    ctx.font = `${weight} ${big}px ${face}`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = big * 0.25;
    ctx.shadowOffsetY = big * 0.08;
    ctx.lineWidth = Math.max(3, big * 0.14) * (L.outline === 'thick' ? 1.9 : 1);
    ctx.strokeStyle = L.outline === 'none' ? 'transparent' : 'rgba(0,0,0,0.95)';
    keyLines.forEach((line, j) => {
      const ly = (j - (keyLines.length - 1) / 2) * big * 1.02;
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.strokeText(line, 0, ly);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = L.accent;
      ctx.fillText(line, 0, ly);
    });
    ctx.restore();
  }
  ctx.save();
  ctx.scale(m.scale, m.scale);
  ctx.font = `${weight} ${small}px ${face}`;
  y = keyY + keyH / 2 + lineH / 2;
  for (const line of bottom) {
    smallLine(line, y);
    y += lineH;
  }
  ctx.restore();
  ctx.restore();
}

// Fitness: condensed capitals leaning forward, a hard shadow like a sticker, the word being
// said in your colour, and key words on a slanted bar of your colour. Simple, fast, sporty.
const SLANT = 0.17;
function drawFitness(ctx, W, H, it, t, m, L, base) {
  const size = Math.round(base * 0.1);
  ctx.font = `400 ${size}px ${L.face || BRAND_FACE}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const src = it.words?.length ? it.words : String(it.text).split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0, b: 0 }));
  const words = src.map((w) => ({ ...w, w: String(w.w).toUpperCase() }));
  const { lines, space } = wrapWords(ctx, words, W * 0.8);
  const lineH = size * 1.08;
  const now = it.words?.length ? wordAt(it.words, t) : -1;
  const keys = L.keyWords ? captionKeys(it) : new Set();
  const timed = it.words?.some((w) => w.a > 0);
  ctx.save();
  ctx.translate(W / 2 + (m.dx || 0) * W, H * 0.7 + m.dy * H);
  ctx.scale(m.scale, m.scale);
  ctx.transform(1, 0, -SLANT, 1, 0, 0);
  const placed = [];
  let idx = 0;
  lines.forEach((line, j) => {
    let x = -line.width / 2;
    const y = (j - (lines.length - 1) / 2) * lineH;
    line.words.forEach((w, n) => {
      placed.push({ w, x, y, idx, first: n === 0, on: idx === now, wipe: keys.has(idx) ? keyWipe(w, t, timed) : 0 });
      x += w.width + space;
      idx++;
    });
  });
  const pad = size * 0.16;
  // The bar is centred on the capitals (this face's capitals sit high in their box).
  const cap = ctx.measureText('H');
  const capTop = -(cap.actualBoundingBoxAscent || size * 0.6);
  const capBottom = cap.actualBoundingBoxDescent || 0;
  const barTop = capTop - size * 0.13;
  const barH = capBottom - capTop + size * 0.26;
  for (const p of placed) {
    if (p.wipe <= 0) continue;
    const joined = !p.first && keys.has(p.idx - 1);
    const x0 = joined ? p.x - space - pad : p.x - pad;
    const wBar = (p.x + p.w.width + pad - x0) * ease.outCubic(p.wipe);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    if (!joined) ctx.fillRect(x0 + size * 0.07, p.y + barTop + size * 0.08, wBar, barH);
    ctx.fillStyle = L.accent;
    ctx.fillRect(x0, p.y + barTop, wBar, barH);
    ctx.restore();
  }
  for (const p of placed) {
    const onBar = p.wipe >= 0.5;
    ctx.save();
    if (!onBar) {
      // A hard shadow down and to the right, and a thin dark edge so it reads on anything.
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(p.w.w, p.x + size * 0.06, p.y + size * 0.07);
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1.5, size * 0.06) * (L.outline === 'thick' ? 1.9 : 1);
      ctx.strokeStyle = L.outline === 'none' ? 'transparent' : 'rgba(0,0,0,0.75)';
      ctx.strokeText(p.w.w, p.x, p.y);
    }
    ctx.fillStyle = onBar ? inkOn(L.accent) : p.on ? L.accent : L.ink || '#fff';
    ctx.fillText(p.w.w, p.x, p.y);
    ctx.restore();
  }
  ctx.restore();
}

// How far a word has faded in (0..1) at t, for words that appear as they are said.
export function revealOf(w, t) {
  return clamp01((t - w.a + 0.02) / 0.12);
}

// Life advice: calm, upright and easy to read. White words with a soft shadow; the key words
// in your colour with an underline of your colour that draws itself in as they are said.
function drawAdvice(ctx, W, H, it, t, m, L, base) {
  const size = Math.round(base * 0.082);
  ctx.font = `400 ${size}px ${L.face || BRAND_FACE}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const src = it.words?.length ? it.words : String(it.text).split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  const { lines, space } = wrapWords(ctx, src.map((w) => ({ ...w })), textWidth(W, H, 0.84));
  const lineH = size * 1.28;
  const keys = L.keyWords ? captionKeys(it) : new Set();
  const timed = it.words?.some((w) => w.a > 0);
  const cap = ctx.measureText('H').actualBoundingBoxAscent || size * 0.72;
  ctx.save();
  ctx.translate(W / 2, H * 0.71 + m.dy * H);
  let idx = 0;
  lines.forEach((line, j) => {
    let x = -line.width / 2;
    const y = (j - (lines.length - 1) / 2) * lineH + cap / 2;
    for (const w of line.words) {
      const key = keys.has(idx);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = size * 0.35;
      ctx.shadowOffsetY = size * 0.05;
      ctx.fillStyle = key ? L.accent : L.ink || '#fff';
      ctx.fillText(w.w, x, y);
      if (key) {
        const u = ease.outCubic(keyWipe(w, t, timed));
        ctx.shadowBlur = size * 0.2;
        ctx.fillRect(x, y + size * 0.1, w.width * u, Math.max(2, size * 0.085));
      }
      ctx.restore();
      x += w.width + space;
      idx++;
    }
  });
  ctx.restore();
}

// Motivation: big capitals that build up word by word as you say them, the key words in
// your colour with a glow, the whole line slowly pushing in.
function drawMotivation(ctx, W, H, it, t, m, L, base) {
  const size = Math.round(base * 0.115);
  ctx.font = `400 ${size}px ${L.face || BRAND_FACE}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const src = it.words?.length ? it.words : String(it.text).split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  const words = src.map((w) => ({ ...w, w: String(w.w).toUpperCase() }));
  const { lines, space } = wrapWords(ctx, words, textWidth(W, H, 0.82));
  const lineH = size * 1.06;
  const keys = L.keyWords ? captionKeys(it) : new Set();
  const timed = it.words?.some((w) => w.a > 0);
  ctx.save();
  ctx.translate(W / 2, H * 0.62);
  ctx.scale(m.scale, m.scale);
  let idx = 0;
  lines.forEach((line, j) => {
    let x = -line.width / 2;
    const y = (j - (lines.length - 1) / 2) * lineH;
    for (const w of line.words) {
      // Words not said yet keep their place, so the line never jumps.
      const r = timed ? revealOf(w, t) : 1;
      if (r > 0) {
        const key = keys.has(idx);
        ctx.save();
        ctx.globalAlpha *= r;
        ctx.translate(0, (1 - ease.outCubic(r)) * size * 0.25);
        ctx.shadowColor = key ? L.accent : 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = size * (key ? 0.45 : 0.3);
        ctx.fillStyle = key ? L.accent : L.ink || '#fff';
        ctx.fillText(w.w, x, y);
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = size * 0.12;
        ctx.shadowOffsetY = size * 0.04;
        ctx.fillText(w.w, x, y);
        ctx.restore();
      }
      x += w.width + space;
      idx++;
    }
  });
  ctx.restore();
}

// ---- Cinematic stack ---------------------------------------------------------------------
// Small lead-in words over one big, heavy word ("and I'm" over OBSESSED), a few words at a
// time. Each word fades in as it is said; the big word comes in grey and turns white (or your
// colour, when it is a key word). Over a cutaway on the B-roll track the words go to the top.
const STACK_FACE = '"Inter", "Helvetica Neue", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const STACK_GROUP = 4; // at most this many words up at once
const STACK_PARTICLE = /^(up|down|out|off|over|away|back|through)$/i;
// Words that stay small (and, the, I'm…; Tagalog ang, ng, sa, na…).
export const STACK_SMALL = /^(a|an|and|the|of|to|in|on|at|for|with|i|i'm|im|i've|i'd|you|you're|we|they|they've|they're|he|she|it|it's|is|are|was|were|be|been|being|that|this|what|who|so|but|or|my|your|our|their|me|just|like|if|then|than|as|do|did|get|got|have|has|had|not|very|really|its|his|her|us|them|from|by|about|ang|hindi|ng|sa|na|ay|ko|mo|ka|ba|ako|ikaw|siya|kami|tayo|sila|yung|lang|din|rin|pa|po|ito|yan|iyan|nang|kung|para|kasi|pero|mga|si|ni|kay)$/i;

/**
 * A caption's words in groups, each ending on its big word: small words lead in and the strong
 * word that ends the thought is big ("and I'm" over OBSESSED, "version of" over MYSELF). A verb
 * keeps its particle ("give up"). At most four words a group. Returns
 * [{ from, to (exclusive), big, bigEnd (the big words, inclusive) }]. Pure.
 */
export function stackGroups(it, { keyEnds = false } = {}) {
  const ws = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  if (!ws.length) return [];
  // (The designer styles: a key word always ends its group, so it is the one shown big.)
  const keys = keyEnds ? captionKeys({ ...it, words: ws }) : new Set();
  const plain = (i) => String(ws[i].w).replace(/[^\p{L}\p{N}']/gu, '');
  const strong = (i) => !STACK_SMALL.test(plain(i)) && !STACK_PARTICLE.test(plain(i));
  const out = [];
  let from = 0;
  for (let i = 0; i < ws.length; i++) {
    if (strong(i)) {
      let end = i;
      while (end + 1 < ws.length && STACK_PARTICLE.test(plain(end + 1))) end++;
      // (Designer styles: a key word just ahead keeps the lead-in words with it, as the
      // reference's "one of the hardest / WORKOUTS".)
      const keyAhead = keyEnds && !keys.has(i) && end - from < 4 && [1, 2, 3].some((k) => keys.has(end + k) && end + k - from < 6);
      if (!keyAhead && (end - from + 1 >= 2 || end === ws.length - 1 || keys.has(i))) {
        // (Designer styles: up to two words said next stay under the big word, as its line
        // below; any words if it is a key word, else only small ones.)
        let to = end + 1;
        if (keyEnds) {
          // (Not a word that leads into a key word just after: "you're" goes with "not that BAD".)
          const leads = (k) => [1, 2, 3].some((d) => keys.has(k + d));
          const take = (k) => !leads(k) && (keys.has(i) ? !keys.has(k) : !strong(k));
          while (to < ws.length && to - end - 1 < 2 && take(to) && ws.length - to > 0) to++;
          if (ws.length - to === 1 && !strong(to) ) to++;
        }
        out.push({ from, to, big: i, bigEnd: end });
        from = to;
        i = to - 1;
        continue;
      }
      i = end;
    }
    if (i - from + 1 >= STACK_GROUP && !(keyEnds && i - from < 5 && [1, 2, 3].some((k) => keys.has(i + k)))) {
      // Four small words in a row: the last strong one (or the last word) is big.
      let big = i;
      for (let k = i; k >= from; k--) if (strong(k)) { big = k; break; }
      out.push({ from, to: i + 1, big, bigEnd: big });
      from = i + 1;
    }
  }
  if (from < ws.length) {
    const rest = Array.from({ length: ws.length - from }, (_, k) => from + k);
    const s = rest.filter(strong);
    // Only small words left: they trail the last group ("for me" under IT WASN'T).
    if (!s.length && out.length && ws.length - from <= 2) out[out.length - 1].to = ws.length;
    else out.push({ from, to: ws.length, big: s.length ? s[s.length - 1] : ws.length - 1, bigEnd: s.length ? s[s.length - 1] : ws.length - 1 });
  }
  return out;
}

/**
 * The group of a stacked caption up at t: { n (group index), before, big, after (words with
 * r: their fade-in 0..1), glow (the big word's grey→white, 0..1), key (is the big word a key
 * word) }, or null. Without word timings, the groups share the caption's time.
 */
export function stackAt(it, t, opts) {
  const groups = stackGroups(it, opts);
  if (!groups.length) return null;
  const ws = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  const timed = ws.some((w) => w.a > 0);
  const dur = it.dur ?? 20;
  let n = 0;
  if (timed) {
    for (let g = 0; g < groups.length; g++) if (t >= ws[groups[g].from].a - 0.02) n = g;
  } else n = Math.min(groups.length - 1, Math.floor((t / Math.max(0.01, dur)) * groups.length));
  const g = groups[n];
  const start = timed ? 0 : (n * dur) / groups.length;
  const r = (i) => (timed ? revealOf(ws[i], t) : clamp01((t - start) / 0.12));
  const word = (i) => ({ w: String(ws[i].w), r: r(i), i });
  const bigAt = timed ? ws[g.big].a : start;
  const keys = captionKeys({ ...it, words: ws });
  const end = g.bigEnd ?? g.big;
  const bigWords = Array.from({ length: end - g.big + 1 }, (_, k) => word(g.big + k));
  return {
    n,
    before: Array.from({ length: g.big - g.from }, (_, k) => word(g.from + k)),
    big: { w: bigWords.map((w) => w.w).join(' '), r: bigWords[0].r, i: g.big },
    after: Array.from({ length: g.to - end - 1 }, (_, k) => word(end + 1 + k)),
    get words() { return [...this.before, this.big, ...this.after]; },
    // Grey once it is up, then white over a third of a second (the reference holds grey a beat).
    glow: clamp01((t - bigAt - 0.12) / 0.35),
    key: bigWords.some((w) => keys.has(w.i)),
  };
}

function drawStackShade(ctx, W, H, a) {
  const g = ctx.createLinearGradient(0, H * 0.45, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, `rgba(0,0,0,${0.45 * a})`);
  g.addColorStop(1, `rgba(0,0,0,${0.82 * a})`);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, H * 0.45, W, H * 0.55);
  ctx.restore();
}

export const mixHex = (a, b, k) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`;
};

function drawStack(ctx, W, H, it, t, m, L, base) {
  const st = stackAt(it, t);
  if (!st) return;
  const maxW = textWidth(W, H, 0.84);
  const face = L.face || STACK_FACE;
  let big = Math.round(base * 0.17);
  ctx.save();
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${-Math.round(big * 0.045)}px`;
  ctx.font = `800 ${big}px ${face}`;
  const bw = ctx.measureText(st.big.w).width;
  if (bw > maxW) big = Math.max(Math.round(base * 0.07), Math.floor((big * maxW) / bw));
  const small = Math.round(Math.max(base * 0.045, big * 0.34));
  const cy = H * (it.over ? 0.22 : 0.66) + m.dy * H;
  const ink = L.ink || '#FFFFFF';
  const white = HEX.test(ink) ? ink : '#FFFFFF';
  const keyCol = L.keyWords && st.key && HEX.test(L.accent || '') ? L.accent : white;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.translate(W / 2, cy);
  // One line of small words, each fading in where it will be (the line never jumps).
  const line = (words, y) => {
    if (!words.length) return;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${-Math.round(small * 0.03)}px`;
    ctx.font = `700 ${small}px ${face}`;
    const sp = ctx.measureText(' ').width;
    const widths = words.map((w) => ctx.measureText(w.w).width);
    let x = -(widths.reduce((s, v) => s + v, 0) + sp * (words.length - 1)) / 2;
    ctx.textAlign = 'left';
    words.forEach((w, k) => {
      if (w.r > 0) {
        ctx.save();
        ctx.globalAlpha *= w.r;
        ctx.shadowColor = 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = small * 0.35;
        ctx.fillStyle = white;
        ctx.fillText(w.w, x, y + (1 - ease.outCubic(w.r)) * small * 0.3);
        ctx.restore();
      }
      x += widths[k] + sp;
    });
    ctx.textAlign = 'center';
  };
  // The big word: grey as it is said, then white (or your colour), with a slight settle.
  if (st.big.r > 0) {
    ctx.save();
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${-Math.round(big * 0.045)}px`;
    ctx.font = `800 ${big}px ${face}`;
    ctx.globalAlpha *= st.big.r;
    const s = 0.94 + 0.06 * ease.outCubic(st.big.r);
    ctx.scale(s, s);
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = big * 0.25;
    ctx.shadowOffsetY = big * 0.03;
    ctx.fillStyle = mixHex('#8C8C8C', keyCol.length === 7 ? keyCol : '#FFFFFF', ease.outCubic(st.glow));
    ctx.fillText(st.big.w, 0, 0);
    ctx.restore();
  }
  line(st.before, -big * 0.56);
  line(st.after, big * 0.54);
  ctx.restore();
}

// Your name or @handle, small at the top left of every frame, on a tag of your colour
// (slanted in the Fitness style), below where the apps put their own buttons.
function drawHandle(ctx, W, H, L, base) {
  const fit = isBrandFace(L.captionStyle);
  const size = Math.round(base * (fit ? 0.045 : 0.036));
  const text = String(L.handle).trim().slice(0, 40);
  ctx.save();
  ctx.globalAlpha = 0.95;
  ctx.font = fit ? `400 ${size}px ${BRAND_FACE}` : `800 ${size}px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const label = fit ? text.toUpperCase() : text;
  const mt = ctx.measureText(label);
  const w = mt.width;
  // Centred on the letters themselves, whatever the face.
  const mid = mt.actualBoundingBoxAscent ? (mt.actualBoundingBoxAscent - (mt.actualBoundingBoxDescent || 0)) / 2 : 0;
  const padX = size * 0.5;
  const h = size * 1.5;
  const x = W * 0.06;
  const y = H * 0.1;
  ctx.translate(x, y);
  if (L.captionStyle === 'fitness') ctx.transform(1, 0, -SLANT, 1, 0, 0);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = size * 0.3;
  ctx.shadowOffsetY = size * 0.08;
  ctx.fillStyle = L.accent;
  roundRect(ctx, 0, -h / 2, w + padX * 2, h, fit ? size * 0.1 : h / 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = inkOn(L.accent);
  ctx.fillText(label, padX, mid);
  ctx.restore();
}

// The headline hook of your reference videos: two lines of bold capitals at the top, the first
// white and the second in your colour, outlined, no box. Stays clear of the top bar.
function drawHeadline(ctx, W, H, text, m, L, base) {
  const words = String(text).toUpperCase().split(/\s+/).filter(Boolean);
  let size = Math.round(base * 0.09);
  ctx.font = `900 ${size}px ${FONT}`;
  // Two lines as even as can be (one line when it is a single word).
  let lines = [words.join(' ')];
  if (words.length > 1) {
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const wide = Math.max(...pair.map((x) => ctx.measureText(x).width));
      if (!best || wide < best.wide) best = { pair, wide };
    }
    lines = best.pair;
  }
  // The top of the frame is clear of the app buttons (they sit lower down the right side).
  const maxW = W * 0.88;
  const wide = Math.max(...lines.map((x) => ctx.measureText(x).width));
  if (wide > maxW) {
    size = Math.floor((size * maxW) / wide);
    ctx.font = `900 ${size}px ${FONT}`;
  }
  const lineH = size * 1.08;
  const top = H * (String(L.handle || '').trim() ? 0.165 : 0.13);
  ctx.save();
  ctx.translate(W / 2, top + ((lines.length - 1) * lineH) / 2 + m.dy * H);
  ctx.scale(m.scale, m.scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  lines.forEach((line, j) => {
    const y = (j - (lines.length - 1) / 2) * lineH;
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = size * 0.3;
    ctx.shadowOffsetY = size * 0.08;
    ctx.lineWidth = Math.max(2, size * 0.07);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.strokeText(line, 0, y);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = j === lines.length - 1 && lines.length > 1 ? L.accent : '#fff';
    ctx.fillText(line, 0, y);
  });
  ctx.restore();
}

function drawCard(ctx, W, H, text, role, m, L, base) {
  const title = role === 'title';
  if (title && L.titleLook === 'headline') return drawHeadline(ctx, W, H, text, m, L, base);
  const fit = isBrandFace(L.captionStyle);
  const size = Math.round(base * (title ? 0.085 : 0.066) * (fit ? 1.15 : 1));
  ctx.font = fit ? `400 ${size}px ${BRAND_FACE}` : `900 ${size}px ${FONT}`;
  if (fit) text = String(text).toUpperCase();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const label = !title && L.emojis ? `${text}  👉` : text;
  const { lines } = wrapWords(ctx, String(label).split(/\s+/).filter(Boolean).map((w) => ({ w })), W * 0.8);
  const lineH = size * 1.2;
  const width = Math.max(...lines.map((l) => l.width));
  const padX = size * 0.6;
  const padY = size * 0.45;
  const boxW = width + padX * 2;
  const boxH = lines.length * lineH + padY * 2 - (lineH - size);
  // The title sits a little lower when your @handle tag is above it.
  const cy = (title || m.top ? H * (String(L.handle || '').trim() ? 0.24 : 0.2) : H * 0.84) + m.dy * H;
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(m.scale, m.scale);
  if (L.captionStyle === 'fitness') ctx.transform(1, 0, -SLANT, 1, 0, 0);
  else if (title && !fit) ctx.rotate(-0.025);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = size * 0.4;
  ctx.shadowOffsetY = size * 0.12;
  ctx.fillStyle = L.accent;
  roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, fit ? size * 0.08 : size * (title ? 0.3 : 0.6));
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = inkOn(L.accent);
  // Anton's capitals sit high in their box: centre them on the capitals instead.
  let off = 0;
  if (fit) {
    ctx.textBaseline = 'alphabetic';
    off = (ctx.measureText('H').actualBoundingBoxAscent || size * 0.7) / 2;
  }
  lines.forEach((line, j) => ctx.fillText(line.words.map((w) => w.w).join(' '), 0, (j - (lines.length - 1) / 2) * lineH + off));
  ctx.restore();
}
