// The AI team: five specialists, each its own Claude request with one job, its own
// instructions and its own answer shape. This file is the pure part: who they are, what each
// is told, the shape each answers in, and the checks that turn an answer into changes. The
// checks are strict, so nothing goes on screen that you didn't say: a big word, a card or a
// headline must be made of your own words, and a fix that doesn't fit is left out (and said).
// ai-team.js asks them and puts their work on the edit.
//
//   Word checker       fixes words the speech-to-text misheard, before anything goes on screen
//   Reference watcher  watches a video you want to copy and writes down its style
//   Story editor       the hook, the cuts and the order (ai-claude.js directEdit)
//   Graphics designer  the headline and, line by line, key words, big words, icons, cards,
//                      animations and the caption look
//   Reviewer           watches the finished edit, fixes text on screen, scores it
//
// Without a Claude key none of them runs, and the app's own rules edit as before.

import { sentences, cleanWords, joinWords } from './words.js';
import { CAPTION_STYLES, CAPTION_SIZE_RANGE, CAPTION_FONTS, fontFace } from './look.js';
import { ADDONS, addonById } from './addons.js';
import { ICONS, iconById } from './icons.js';
import { PICTURE_PRESETS } from './picture.js';
import { MOODS } from './soundtrack.js';
import { secondsToFrames } from './time.js';
import { BESIDE_CARD } from './templates.js';

export const TEAM = [
  { id: 'words', station: 'script', name: 'Word checker', job: 'Fixes words the speech-to-text misheard (Tagalog, English, Taglish, names, numbers) before anything goes on screen.' },
  { id: 'reference', station: 'reference', name: 'Reference watcher', job: 'Watches frames of a video you want to copy and writes down its style: captions, headline, graphics, zooms, colour, music.' },
  { id: 'story', station: 'director', name: 'Story editor', job: 'Picks the hook, what to cut and the order, for what your videos are about.' },
  { id: 'design', station: 'editor', name: 'Graphics designer', job: 'Chooses the headline and, line by line, the key words, big words, icons, cards and animations, from what you say.' },
  { id: 'review', station: 'qa', name: 'Reviewer', job: 'Watches the finished edit, fixes wrong or misleading text on screen, and scores it.' },
];
export const memberById = (id) => TEAM.find((m) => m.id === id) || null;
export const memberAt = (station) => TEAM.find((m) => m.station === station) || null;

// What your videos are about, for the team (Settings → Claude). Editable.
export const DEFAULT_ABOUT = 'Fitness tips, life advice and motivation. I speak English, Tagalog and Taglish (mixed), the way I talk.';

// ---- Shared ----------------------------------------------------------------------------

const str = { type: 'string' };
const num = { type: 'number' };
const int = { type: 'integer' };
const bool = { type: 'boolean' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: 'array', items });
const oneOf = (list) => ({ type: 'string', enum: list });

export const CAPTION_IDS = CAPTION_STYLES.map(([id]) => id).filter((id) => id !== 'brand');
export const FONT_IDS = CAPTION_FONTS.map(([id]) => id);
export const PICTURE_IDS = PICTURE_PRESETS.map(([id]) => id);
export const ADDON_IDS = ADDONS.map((a) => a.id);
export const ICON_IDS = ICONS.map((i) => i.id);
export const MOOD_IDS = MOODS.map((m) => m.id);
// Where captions sit, as the share of the frame they move up or down (look.captionY).
export const POSITIONS = { top: -0.3, upper: -0.24, middle: -0.16, lower: 0, bottom: 0.12 };
const POSITION_IDS = Object.keys(POSITIONS);

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v, a, b, d) => (Number.isFinite(Number(v)) ? Math.max(a, Math.min(b, Number(v))) : d);
const r2 = (x) => Math.round(x * 100) / 100;

// A word as it is compared: lower case, letters and digits only (Tagalog accents kept).
export const tok = (w) => String(w ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}']/gu, '').replace(/^'+|'+$/g, '');
const toks = (text) => String(text ?? '').replace(/\|/g, ' ').split(/\s+/).map(tok).filter(Boolean);

/**
 * Where the words of `text` are in `words` ([{ w }]), in order, allowing words to be left out
 * in between (a big word or card may drop small words, never add or reorder them).
 * Returns the indexes into `words`, or null when the text isn't made of them.
 */
export function inOrder(text, words) {
  const want = toks(text);
  if (!want.length) return null;
  const have = words.map((x) => tok(x.w));
  const at = [];
  let j = 0;
  for (const t of want) {
    while (j < have.length && have[j] !== t) j++;
    if (j >= have.length) return null;
    at.push(j++);
  }
  return at;
}

// Small words that don't carry what a line says (English and Tagalog).
const SMALL = new Set('a an the and or but so to of in on at for with is are was were be been it its this that these those you your i my me we our they them he she his her ang ng sa na mga si ni ay at ko mo ka ako ikaw siya kami tayo sila ito iyan iyon yung yun lang din rin po ba pa nga kasi para kung pag'.split(' '));

/**
 * True when a headline or card is about what is said: most of its words that carry meaning
 * are words you say (any form is fine for a headline: "3 myths" when you say "three myths"
 * counts the number). `spoken`: all the words said in the video.
 */
export function grounded(text, spoken, share = 0.6) {
  const said = new Set(spoken.map((x) => tok(x.w)));
  const digits = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', isa: '1', dalawa: '2', tatlo: '3', apat: '4', lima: '5' };
  for (const [w, d] of Object.entries(digits)) if (said.has(w)) said.add(d);
  const content = toks(text).filter((t) => !SMALL.has(t) && t.length > 1);
  if (!content.length) return false;
  const hits = content.filter((t) => said.has(t) || [...said].some((s) => s.length >= 5 && t.length >= 5 && (s.startsWith(t.slice(0, 5)) || t.startsWith(s.slice(0, 5)))));
  return hits.length / content.length >= share;
}

const numbered = (list) => list.map((x, i) => `${i}. [${x.start.toFixed(1)}–${x.end.toFixed(1)} s] ${x.text}`).join('\n');

// ---- 1. Word checker -------------------------------------------------------------------

export const WORDS_SYSTEM = `You are the word checker on a video team. You check a speech-to-text transcript of a creator's short video before its words go on screen as captions, headlines and cards. Speech-to-text often mishears words, above all in Tagalog, English and Taglish, names, numbers, brand names and fitness terms. A misheard word on screen makes the creator look careless or says something they didn't mean, so this matters.
Fix only words that were clearly misheard: a sound-alike that makes no sense where it is, a wrong name or term, a number written wrong, a Tagalog word written as an English one or the other way round.
Rules:
- Never translate. Keep the creator's mix of Tagalog and English exactly as they speak it.
- Don't correct grammar, style or slang, and don't remove fillers, stumbles or repeats: the editor handles those.
- Don't add anything that wasn't said.
- heard: the exact consecutive words from that sentence, copied as they appear in the transcript (at most 6 words). meant: what was said instead, about the same number of words.
- When you are not sure, leave it. When nothing is wrong, fixes is empty.
- why: a few words ("sound-alike of 'protein'", "Tagalog 'tubig'").
- language: what the creator speaks, in a few words ("Taglish", "English").`;

export const WORDS_SCHEMA = obj({
  fixes: arr(obj({ sentence: int, heard: str, meant: str, why: str })),
  language: str,
});

export function wordsRequest(words, { about = '', title = '' } = {}) {
  const list = sentences(words);
  return {
    list,
    text: [
      about ? `About the creator: ${about}` : '',
      title ? `Video: ${title}` : '',
      `Transcript, numbered sentences with times:\n${numbered(list)}`,
      'Check it.',
    ].filter(Boolean).join('\n\n'),
  };
}

/**
 * Puts the word checker's fixes into the transcript: each misheard run of words is replaced,
 * keeping its timing (spread over the same stretch when the count changes). Returns
 * { words (cleaned, {w,s,e}), applied: [{ heard, meant, at, why }], skipped: [{ heard, why }] }.
 */
export function applyWordFixes(words, fixes = []) {
  const base = cleanWords(words);
  const list = sentences(base);
  const offsets = [];
  let n = 0;
  for (const s of list) {
    offsets.push(n);
    n += s.words.length;
  }
  const out = base.map((x) => ({ ...x }));
  const replaced = new Set();
  const applied = [];
  const skipped = [];
  // Last first, so a fix that changes the count doesn't move the ones before it.
  const plan = [];
  for (const f of fixes || []) {
    const i = Number(f?.sentence);
    const heard = String(f?.heard || '').trim();
    const meant = String(f?.meant || '').trim();
    const why = String(f?.why || '').trim();
    if (!Number.isInteger(i) || !list[i] || !heard || !meant) {
      skipped.push({ heard, why: 'not found' });
      continue;
    }
    const h = heard.split(/\s+/);
    const m = meant.split(/\s+/);
    if (h.length > 6 || m.length > Math.max(3, h.length * 2) || toks(heard).join(' ') === toks(meant).join(' ')) {
      skipped.push({ heard, why: 'not a word fix' });
      continue;
    }
    const sw = list[i].words.map((x) => tok(x.w));
    const want = h.map(tok);
    let at = -1;
    for (let k = 0; k + want.length <= sw.length && at < 0; k++) if (want.every((t, q) => sw[k + q] === t)) at = k;
    if (at < 0) {
      skipped.push({ heard, why: 'not in that sentence' });
      continue;
    }
    const from = offsets[i] + at;
    const to = from + want.length; // exclusive
    let clash = false;
    for (let q = from; q < to; q++) clash ||= replaced.has(q);
    if (clash) {
      skipped.push({ heard, why: 'overlaps another fix' });
      continue;
    }
    for (let q = from; q < to; q++) replaced.add(q);
    plan.push({ from, to, m, heard, meant, why });
  }
  plan.sort((a, b) => b.from - a.from);
  for (const p of plan) {
    const old = out.slice(p.from, p.to);
    const s = old[0].s;
    const e = old[old.length - 1].e;
    const tail = /[,.!?…;:]+$/.exec(old[old.length - 1].w)?.[0] || '';
    const cap = /^\p{Lu}/u.test(old[0].w);
    const next = p.m.map((w, k) => {
      const keep = old.length === p.m.length ? old[k] : null;
      let word = w;
      if (k === 0 && cap) word = word.charAt(0).toUpperCase() + word.slice(1);
      if (k === p.m.length - 1 && tail && !/[,.!?…;:]$/.test(word)) word += tail;
      const ws = keep ? keep.s : s + ((e - s) * k) / p.m.length;
      const we = keep ? keep.e : s + ((e - s) * (k + 1)) / p.m.length;
      return { w: word, s: Number(ws.toFixed(3)), e: Number(we.toFixed(3)) };
    });
    out.splice(p.from, p.to - p.from, ...next);
    applied.unshift({ heard: p.heard, meant: p.meant, at: s, why: p.why });
  }
  applied.sort((a, b) => a.at - b.at);
  return { words: out, applied, skipped, text: joinWords(out) };
}

// ---- 2. Reference watcher ----------------------------------------------------------------

const STYLE_HELP = CAPTION_STYLES.filter(([id]) => id !== 'brand').map(([id, label]) => `${id} = ${label}`).join('; ');

export const REFERENCE_SYSTEM = `You are the reference watcher on a video team. The creator dropped a short vertical video they want their own videos to look like. You get frames from it with their times, measurements from the file (shot lengths, pauses, loudness) and sometimes its transcript. Write down its style, so the team can make the creator's video look the same, with the creator's own content.
Describe only what you see in the frames and the numbers. Point at the evidence ("frames 2, 5", "average shot 1.8 s"). If something can't be seen, say so (onScreen false), don't guess.
Write it in the editing app's terms:
- captions: whether there are captions of what is said; style, the closest of: ${STYLE_HELP}. font: '' (the style's own), clean (plain sans), condensed (tall, narrow, bold), serif, rounded or mono (typewriter). size: 0.7 (small) to 1.4 (very big), 1 is a normal caption. position: top, upper, middle, lower (about two thirds down, the usual place) or bottom. ink: the text colour as #RRGGBB. highlight: the colour of highlighted words as #RRGGBB, '' if none. outline: none, thick or default. keyWords: true when some words stand out in another colour or box.
- headline: whether a headline sits on screen over the first seconds (a hook in big text, usually at the top).
- graphics: how much there is beyond captions (none, light or heavy); bigWords (a key phrase shown huge in the middle), icons (small picture tiles or stickers), emojis, chapterCards (a card naming the point or step, "STEP 1", "MYTH"), progressBar (a bar filling along an edge), animations: which of these the video uses: ${ADDON_IDS.join(', ')} (only ones you see).
- camera: zoomIns (none, some, often: the picture punches in closer between or inside shots), zoom (how close the close shots are: 1 is none, 1.1 slight, 1.25 strong, up to 1.4), slowPush (a slow zoom in during a shot).
- picture: the closest colour finish: ${PICTURE_IDS.join(', ')}.
- sound: music, the closest mood (${MOOD_IDS.join(', ')}) or none; soundEffects (whooshes, pops, hits on cuts and graphics), from the measurements and what the frames suggest; say when you can't tell.
- cannotCopy: things the reference does that are not in this list (transitions such as whips or flashes, text behind the person, stickers and paper textures, green screen, speed ramps, split screens, special fonts), each in a few plain words, so the creator knows to film or add them.
- summary: two sentences for the creator on how this video is made. Plain, no hype.`;

export const REFERENCE_SCHEMA = obj({
  summary: str,
  captions: obj({ onScreen: bool, style: oneOf(CAPTION_IDS), font: oneOf(FONT_IDS), size: num, position: oneOf(POSITION_IDS), ink: str, highlight: str, outline: oneOf(['none', 'thick', 'default']), keyWords: bool, evidence: str }),
  headline: obj({ onScreen: bool, evidence: str }),
  graphics: obj({ amount: oneOf(['none', 'light', 'heavy']), bigWords: bool, icons: bool, emojis: bool, chapterCards: bool, progressBar: bool, animations: arr(oneOf(ADDON_IDS)), evidence: str }),
  camera: obj({ zoomIns: oneOf(['none', 'some', 'often']), zoom: num, slowPush: bool, evidence: str }),
  picture: obj({ preset: oneOf(PICTURE_IDS), evidence: str }),
  sound: obj({ music: oneOf([...MOOD_IDS, 'none']), soundEffects: bool, evidence: str }),
  cannotCopy: arr(str),
});

/**
 * A copied style (edit-styles.js styleFromReference) with what the reference watcher saw on
 * top: the captions, headline, graphics, animations, zooms, colour and sound. Pure; returns a
 * new style with .spec (the watcher's notes, for the designer and the reviewer).
 */
export function styleFromSpec(style, spec) {
  if (!spec) return style;
  const s = structuredClone(style);
  const r = s.recipe;
  const L = r.look;
  const c = spec.captions || {};
  r.captions = c.onScreen !== false;
  if (c.onScreen !== false) {
    if (CAPTION_IDS.includes(c.style)) L.captionStyle = c.style;
    L.captionSize = r2(clamp(c.size, CAPTION_SIZE_RANGE[0], CAPTION_SIZE_RANGE[1], L.captionSize || 1));
    if (c.position in POSITIONS) L.captionY = POSITIONS[c.position];
    // The on-device reader measures the exact place.
    if (Number.isFinite(c.y)) L.captionY = r2(clamp(c.y, -0.3, 0.15, 0));
    if (c.font && fontFace(c.font)) {
      L.captionFont = c.font;
      L.face = fontFace(c.font);
    }
    if (HEX.test(c.ink || '')) L.ink = c.ink.toUpperCase();
    if (HEX.test(c.highlight || '')) L.accent = c.highlight.toUpperCase();
    if (c.outline === 'none' || c.outline === 'thick') L.outline = c.outline;
    L.keyWords = !!c.keyWords;
  }
  L.titleLook = spec.headline?.onScreen ? 'headline' : null;
  const g = spec.graphics || {};
  r.graphics = g.amount !== 'none';
  r.bigWords = !!g.bigWords && g.amount !== 'none';
  r.icons = !!g.icons && g.amount !== 'none';
  r.chapters = !!g.chapterCards;
  L.punchText = r.bigWords;
  L.emojis = !!g.emojis;
  L.progressBar = !!g.progressBar;
  r.animations = [...new Set((g.animations || []).filter((id) => addonById(id)))];
  const cam = spec.camera || {};
  const shot = r.maxShotSec / 1.3;
  if (cam.zoomIns === 'none') {
    r.punchSec = null;
    r.zoom = 1;
  } else {
    r.punchSec = r2(clamp(cam.zoomIns === 'often' ? shot : shot * 1.6, 1.2, 6, 3));
    r.zoom = r2(clamp(cam.zoom, 1.04, 1.4, r.zoom || 1.1));
  }
  r.push = cam.slowPush ? 0.05 : 0;
  const pic = PICTURE_PRESETS.find(([id]) => id === spec.picture?.preset);
  if (pic) L.picture = { ...pic[2] };
  const snd = spec.sound || {};
  if (snd.music === 'none') {
    r.music = false;
  } else if (MOOD_IDS.includes(snd.music)) {
    r.mood = snd.music;
    r.music = true;
  }
  r.sfx = !!snd.soundEffects;
  const cannot = (spec.cannotCopy || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
  s.what = String(spec.summary || s.what).trim().slice(0, 300);
  s.yours = [
    ...cannot.map((x) => `Not in the app yet, so film or add it yourself: ${x}.`),
    ...(s.yours || []).filter((y) => !/not its camera work or its graphics/.test(y)),
  ];
  // Measured on the device (ref-read.js): the transitions, the feel, the format it follows.
  const tr = spec.transitions;
  r.transitions = tr?.kind === 'flash' || tr?.kind === 'dip' ? { kind: tr.kind, share: r2(clamp(tr.share, 0.2, 1, 0.5)) } : null;
  if (['calm', 'warm', 'intense', 'hype'].includes(spec.emotion)) r.emotion = spec.emotion;
  if (spec.template) s.template = spec.template;
  s.spec = spec;
  s.watchedBy = spec.by === 'app' ? 'app' : 'claude';
  return s;
}

/** The reference watcher's notes in a few lines, for the story editor and the designer. */
export function specNotes(spec) {
  if (!spec) return '';
  const c = spec.captions || {};
  const g = spec.graphics || {};
  const cam = spec.camera || {};
  return [
    spec.summary,
    c.onScreen === false ? 'No captions.' : `Captions: ${c.style}, size ${c.size}, ${c.position}${c.keyWords ? ', key words highlighted' : ''}.`,
    spec.headline?.onScreen ? 'A headline on screen over the opening.' : 'No headline.',
    `Graphics: ${g.amount}${g.bigWords ? ', big words' : ''}${g.icons ? ', icons' : ''}${g.chapterCards ? ', chapter cards' : ''}${g.emojis ? ', emojis' : ''}${g.animations?.length ? `, animations: ${g.animations.join(', ')}` : ''}.`,
    `Camera: zoom-ins ${cam.zoomIns}${cam.slowPush ? ', slow push-in' : ''}.`,
  ].filter(Boolean).join(' ');
}

// ---- 4. Graphics designer ----------------------------------------------------------------

const ICON_HELP = ICONS.map((i) => `${i.id} (${i.name.toLowerCase()})`).join(', ');
const ADDON_HELP = 'check (a tick: right, correct, a fact, do this), cross (wrong, a myth, don\'t), like (a heart: a relatable line), comment (a question to viewers), follow and bell (the call to follow at the end), countdown (3-2-1 just before a list or a move starts), confetti (a win, a result), arrow and circle (point at something in the picture), wow (a surprising fact), new (something new), sparkle (a highlight), linkbio (when they mention the link in their bio)';

export const DESIGN_SYSTEM = `You are the graphics designer on a video team, finishing a creator's short vertical video (TikTok, Reels, Shorts). The cut is made. You get its lines with their times on the edit, what the creator's videos are about, sometimes the style of a reference video they want to look like, sometimes a template they chose, and what is on screen already.
Design the text and graphics line by line, so the video looks made by a professional editor for this creator's niche, not a generic template. Use only what this app can draw:
- headline: the hook on screen over the opening seconds, 3 to 7 words, in the language the creator speaks (Taglish when they mix), true to what they say: a promise, a problem, a number or a warning. No emojis or hashtags.
- look: captionStyle (${CAPTION_IDS.join(', ')}), font ('' for the style's own, ${FONT_IDS.filter(Boolean).join(', ')}), captionSize (0.7 to 1.4), position (${POSITION_IDS.join(', ')}), picture (${PICTURE_IDS.join(', ')}), progressBar. Follow the reference style when there is one.
- beats, one per line you change (leave the others out):
  keyWords: 1 or 2 words from that line that carry it (a number, the point), copied exactly, never filler.
  graphic: none, big (the key phrase huge on screen), icon (a picture tile: ${ICON_HELP}) or card (a card naming the point: cardChip a short label like MYTH, STEP 1, TIP, RULE, up to 10 characters; cardText the point in at most 6 words).
  bigText: the words shown huge, taken from that line in the same order (you may leave words out, never add or change any), with " | " between the lead-in and the strong words ("stop doing | crunches"). cardText too must be the line's own words in order.
  animation: ${ADDON_HELP}; '' for none.
Rules:
- Every word on screen must be a word the creator says in that line. Nothing that isn't said, nothing that changes the meaning. This is the most important rule: a misleading graphic is worse than none.
- Less is more: a graphic only on lines that carry the point, at most one every 3 seconds; an animation at most every 2 seconds; none on the first line (the headline is there).
- If a template is used, its cards are already there: don't add cards, and fit around them.
- If the reference has no graphics, keep it clean: key words and captions only.
- why: a few words for each beat.
notes: one sentence for the creator on the design.`;

export const DESIGN_SCHEMA = obj({
  headline: str,
  look: obj({ captionStyle: oneOf(CAPTION_IDS), font: oneOf(FONT_IDS), captionSize: num, position: oneOf(POSITION_IDS), picture: oneOf(PICTURE_IDS), progressBar: bool }),
  beats: arr(obj({ line: int, keyWords: arr(str), graphic: oneOf(['none', 'big', 'icon', 'card']), bigText: str, icon: oneOf(['', ...ICON_IDS]), cardChip: str, cardText: str, animation: oneOf(['', ...ADDON_IDS]), why: str })),
  notes: str,
});

/** The lines of the edit (edit-time words, review.spokenWords) the designer works from. */
// A label said as its own sentence (“Myth.” “Step one.”) joins the line it introduces, so a card
// can carry both: “MYTH · Cardio burns the most fat”.
export function editLines(spoken) {
  const out = [];
  let held = null;
  for (const l of sentences(spoken)) {
    if (held && l.start - held.end < 1.5) {
      out.push({ start: held.start, end: l.end, text: `${held.text} ${l.text}`, words: [...held.words, ...l.words] });
      held = null;
      continue;
    }
    if (held) out.push(held);
    held = l.words.length <= 2 ? l : null;
    if (!held) out.push(l);
  }
  if (held) out.push(held);
  return out;
}

export function designRequest(lines, { about = '', title = '', spec = null, template = null, onScreen = [], look = {} } = {}) {
  return [
    about ? `About the creator: ${about}` : '',
    title ? `Video: ${title}` : '',
    spec ? `Reference style to match: ${specNotes(spec)}` : 'No reference video: design for the niche.',
    template ? `Template: ${template.name}. ${template.what}` : '',
    `Caption style now: ${look.captionStyle || 'bold'}.`,
    onScreen.length ? `Already on screen:\n${onScreen.map((x) => `- ${x.start.toFixed(1)}–${x.end.toFixed(1)} s ${x.role}: ${x.text}`).join('\n')}` : '',
    `Lines of the edit, numbered, with their times on the edit:\n${numbered(lines)}`,
    'Design it.',
  ].filter(Boolean).join('\n\n');
}

const capsTrack = (tl) => tl.tracks.find((t) => t.id === 'captions');
const fxTrack = (tl) => tl.tracks.find((t) => t.id === 'fx');
const isCaption = (c) => !c.role || c.role === 'caption';
const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

/**
 * Puts the designer's plan on an edit. Pure. lines: editLines(spoken), in timeline seconds.
 * Every word it puts on screen is checked against what is said in that line; anything that
 * fails is left out and listed in `rejected`. Returns { timeline, lookPatch, headline,
 * added: { keyWords, big, icon, card, animation }, rejected: [{ line, what, why }] }.
 */
export function applyDesign(timeline, design, lines, rate, { template = null, spoken = null } = {}) {
  const tl = structuredClone(timeline);
  const added = { keyWords: 0, big: 0, icon: 0, card: 0, animation: 0 };
  const rejected = [];
  const no = (line, what, why) => rejected.push({ line, what, why });
  if (!design) return { timeline: tl, lookPatch: null, headline: null, added, rejected };
  const F = (sec) => secondsToFrames(sec, rate);
  const S = (f) => (f * rate.den) / rate.num;
  let caps = capsTrack(tl);
  if (!caps) tl.tracks.push((caps = { id: 'captions', type: 'captions', clips: [] }));
  let fx = fxTrack(tl);
  if (!fx) tl.tracks.push((fx = { id: 'fx', type: 'fx', clips: [] }));
  const allSpoken = spoken || lines.flatMap((l) => l.words);
  const total = Math.max(0, ...tl.tracks.flatMap((t) => t.clips).map((c) => S(c.start + c.duration)));
  const title = caps.clips.find((c) => c.role === 'title');
  const titleEnd = title ? S(title.start + title.duration) : 0;

  // The headline.
  let headline = null;
  const h = String(design.headline || '').trim().replace(/^["“']|["”']$/g, '').replace(/[.…]+$/, '');
  if (h) {
    const n = h.split(/\s+/).length;
    if (n < 2 || n > 9) no(-1, 'headline', 'not 2 to 9 words');
    else if (!grounded(h, allSpoken, 0.5)) no(-1, 'headline', `“${h}” isn't about what is said`);
    else {
      headline = h;
      if (title) title.text = h;
    }
  }

  // Valid beats, in time order, one per line.
  const seen = new Set();
  const beats = (design.beats || [])
    .filter((b) => Number.isInteger(b?.line) && lines[b.line] && !seen.has(b.line) && seen.add(b.line))
    .sort((a, b) => a.line - b.line);
  const designs = beats.some((b) => b.graphic && b.graphic !== 'none');
  const cards = !template && beats.some((b) => b.graphic === 'card');
  // The designer's graphics replace the app's own (and an earlier design's); a template's stay.
  if (designs) caps.clips = caps.clips.filter((c) => !((c.role === 'big' || c.role === 'icon') && !c.template));
  if (cards) caps.clips = caps.clips.filter((c) => !(c.role === 'chapter' && !c.template));
  fx.clips = fx.clips.filter((c) => !c.team);

  const graphicsAt = () => caps.clips.filter((c) => ['big', 'icon', 'chapter'].includes(c.role)).map((c) => [S(c.start), S(c.start + c.duration)]);
  const clear = (a, b, gap) => graphicsAt().every(([s, e]) => b + gap <= s || a >= e + gap);
  const fxBusy = (a, b) => fx.clips.some((c) => !c.transition && a < S(c.start + c.duration) && S(c.start) < b);
  let lastAnim = -Infinity;

  for (const b of beats) {
    const line = lines[b.line];
    const lw = line.words;
    // Key words: the caption words said in this line.
    const keys = (b.keyWords || []).map(String).filter((k) => inOrder(k, lw));
    if ((b.keyWords || []).length > keys.length) no(b.line, 'key word', 'not said in that line');
    if (keys.length) {
      const want = new Set(keys.flatMap(toks));
      for (const c of caps.clips.filter((x) => isCaption(x) && x.words?.length)) {
        const cs = S(c.start);
        const ce = S(c.start + c.duration);
        if (ce <= line.start - 0.05 || cs >= line.end + 0.05) continue;
        let any = false;
        for (const w of c.words) {
          const t = cs + (Number(w.a) || 0);
          const inLine = t >= line.start - 0.15 && t <= line.end + 0.15;
          if (inLine && want.has(tok(w.w))) {
            w.k = true;
            any = true;
          }
        }
        if (any) {
          c.kw = true;
          added.keyWords++;
        }
      }
    }
    // The graphic.
    const g = b.graphic || 'none';
    // A line said entirely under the headline gets nothing; one that runs past it gets its
    // graphic when the headline goes.
    const early = line.end < titleEnd + 0.6;
    const from = Math.max(line.start, titleEnd + 0.05);
    if (g !== 'none' && early) no(b.line, g, 'under the headline');
    else if (g === 'big') {
      const text = String(b.bigText || '').trim();
      const at = inOrder(text, lw);
      if (!at || at.length < 2 || at.length > 6) no(b.line, 'big words', at ? 'needs 2 to 6 words' : `“${text}” isn't said in that line`);
      else {
        const ws = at.map((i) => lw[i]);
        const start = Math.max(0, ws[0].s - 0.08);
        const dur = Math.min(3.2, Math.max(1.1, ws[ws.length - 1].e - start + 0.45));
        if (start < titleEnd) no(b.line, 'big words', 'under the headline');
        else if (!clear(start, start + dur, 0.5)) no(b.line, 'big words', 'too close to another graphic');
        else {
          const shown = ws.map((x) => String(x.w).replace(/[^\p{L}\p{N}'%-]/gu, ''));
          const split = text.includes('|') ? Math.max(1, Math.min(shown.length - 1, toks(text.split('|')[0]).length)) : shown.length - 1;
          caps.clips.push({
            id: uid('team_big'), role: 'big', title: 'Big words', start: F(start), duration: F(dur),
            text: [...shown.slice(0, split), '|', ...shown.slice(split)].join(' '),
            words: ws.map((x, k) => ({ w: shown[k], a: Number(Math.max(0, x.s - start).toFixed(3)), b: Number(Math.max(0, x.e - start).toFixed(3)) })),
            instruction: `Graphics designer: ${b.why || 'the key phrase'}`, team: true, assetId: null, zoom: 1,
          });
          added.big++;
        }
      }
    } else if (g === 'icon') {
      const icon = iconById(b.icon);
      if (!icon) no(b.line, 'icon', 'no such icon');
      else {
        const word = keys[0] ? lw[inOrder(keys[0], lw)[0]] : lw[Math.min(lw.length - 1, 1)];
        const start = Math.max(from, word.s - 0.08);
        if (!clear(start, start + 1.6, 0.6)) no(b.line, 'icon', 'too close to another graphic');
        else {
          caps.clips.push({ id: uid('team_icon'), role: 'icon', icon: icon.id, title: `Icon: ${icon.name}`, start: F(start), duration: F(1.6), text: tok(word.w) || icon.name.toLowerCase(), instruction: `Graphics designer: ${b.why || icon.name}`, team: true, assetId: null, zoom: 1 });
          added.icon++;
        }
      }
    } else if (g === 'card') {
      const text = String(b.cardText || '').trim();
      const chip = String(b.cardChip || '').trim().toUpperCase().slice(0, 12);
      const at = inOrder(text, lw);
      if (template) no(b.line, 'card', 'the template has the cards');
      else if (!at || at.length < 2 || at.length > 6) no(b.line, 'card', at ? 'needs 2 to 6 words' : `“${text}” isn't said in that line`);
      else {
        const start = from;
        const next = lines[b.line + 1]?.start ?? total;
        // It ends before the next line, so the next point can have its own card.
        const dur = Math.min(2.2, Math.max(1.0, Math.min(line.end + 0.6, next - 0.45) - start), total - start - 0.1);
        if (dur < 1.0 || !clear(start, start + dur, 0.4)) no(b.line, 'card', 'no room');
        else {
          const shown = at.map((i) => lw[i].w).join(' ').replace(/[,.;:!?…]+$/, '');
          caps.clips.push({ id: uid('team_card'), role: 'chapter', chip: chip || null, title: chip ? `${chip}: ${shown}` : shown, start: F(start), duration: F(dur), text: shown.charAt(0).toUpperCase() + shown.slice(1), instruction: `Graphics designer: ${b.why || 'the point'}`, team: true, assetId: null, zoom: 1 });
          added.card++;
        }
      }
    }
    // The animation.
    const a = b.animation ? addonById(b.animation) : null;
    if (b.animation && !a) no(b.line, 'animation', 'no such animation');
    if (a) {
      const start = Math.max(0, line.start + 0.15, early ? 0 : titleEnd + 0.15);
      const dur = Math.min(a.sec, Math.max(0.6, total - start));
      const card = caps.clips.find((c) => c.role === 'chapter' && Math.abs(S(c.start) - from) < 0.3);
      const place = card && (a.id === 'check' || a.id === 'cross') ? BESIDE_CARD : null;
      if (start - lastAnim < 1.8) no(b.line, a.label, 'too soon after another animation');
      else if (early && !['countdown', 'comment'].includes(a.id)) no(b.line, a.label, 'under the headline');
      else if (dur < 0.6 || start + dur > total + 0.01 || fxBusy(start, start + dur)) no(b.line, a.label, 'no room');
      else {
        fx.clips.push({ id: uid('team_fx'), title: a.label, addon: a.id, start: F(start), duration: F(dur), text: '', zoom: 1, assetId: null, ...(place ? { x: place.x, y: place.y, size: place.size } : {}), instruction: `Graphics designer: ${b.why || a.label}`, team: true });
        lastAnim = start;
        added.animation++;
      }
    }
  }

  // The look.
  const L = design.look || {};
  const lookPatch = {};
  if (CAPTION_IDS.includes(L.captionStyle) && !template) lookPatch.captionStyle = L.captionStyle;
  if (Number.isFinite(Number(L.captionSize))) lookPatch.captionSize = r2(clamp(L.captionSize, CAPTION_SIZE_RANGE[0], CAPTION_SIZE_RANGE[1], 1));
  if (L.position in POSITIONS) lookPatch.captionY = POSITIONS[L.position];
  if (L.font && fontFace(L.font)) {
    lookPatch.captionFont = L.font;
    lookPatch.face = fontFace(L.font);
  } else if (L.font === '') {
    lookPatch.captionFont = null;
    lookPatch.face = null;
  }
  const pic = PICTURE_PRESETS.find(([id]) => id === L.picture);
  if (pic) lookPatch.picture = { ...pic[2] };
  if (typeof L.progressBar === 'boolean') lookPatch.progressBar = L.progressBar;
  if (added.keyWords) lookPatch.keyWords = true;
  return { timeline: tl, lookPatch: Object.keys(lookPatch).length ? lookPatch : null, headline, added, rejected, notes: String(design.notes || '').trim() };
}

// ---- 5. Reviewer -------------------------------------------------------------------------

export const REVIEW_SYSTEM = `You are the reviewer on a video team: the last check before a creator's short vertical video is posted. You get frames of the finished edit with their times, everything shown on screen as a numbered list (headline, captions, cards, big words, icon labels), what the creator actually says with times, what their videos are about, and sometimes the style of a reference video they wanted.
Check, in this order:
1. Text on screen that is wrong: a misheard word (a caption that doesn't match what is said, or a word that makes no sense there), a typo, or a headline, card or big words that say something the creator doesn't say, or that changes or exaggerates what they mean (misleading). These are the most important: fix each one.
2. Text that is in the wrong place, too long to read in time, or covers the face in the frames.
3. Whether it looks like the reference (when there is one) and like a professional edit for this niche.
textFixes: one per item to change. item: its number in the list. problem: misheard, typo, misleading, not_said, too_long or wrong_place. action: replace (text: the corrected text; for a caption the same number of words, as said; for a headline or card, words true to what is said) or remove. why: quote what is said.
look: captionSize (0.7 to 1.4, or -1 to keep), position (top, upper, middle, lower, bottom or keep), picture (natural, pop, warm, cool, moody, bw or keep): only when the frames show it clearly needs it.
notes: at most 6, most important first, level fix, tip or good, with atSec (-1 for the whole video).
score: 0 to 100, how ready it is to post. summary: two plain sentences for the creator. No hype.`;

export const REVIEW_SCHEMA = obj({
  score: int,
  summary: str,
  textFixes: arr(obj({ item: int, problem: oneOf(['misheard', 'typo', 'misleading', 'not_said', 'too_long', 'wrong_place']), action: oneOf(['replace', 'remove']), text: str, why: str })),
  look: obj({ captionSize: num, position: oneOf([...POSITION_IDS, 'keep']), picture: oneOf([...PICTURE_IDS, 'keep']) }),
  notes: arr(obj({ level: oneOf(['fix', 'tip', 'good']), atSec: num, title: str, why: str })),
});

/** Everything shown on screen, numbered for the reviewer: [{ i, id, role, start, end, text }]. */
export function onScreenItems(timeline, rate) {
  const S = (f) => (f * rate.den) / rate.num;
  const caps = capsTrack(timeline)?.clips || [];
  return [...caps]
    .filter((c) => String(c.text || '').trim())
    .sort((a, b) => a.start - b.start)
    .map((c, i) => ({ i, id: c.id, role: c.role || 'caption', start: S(c.start), end: S(c.start + c.duration), text: c.role === 'chapter' && c.chip ? `[${c.chip}] ${c.text}` : String(c.text).replace(/\s*\|\s*/g, ' ') }));
}

export function reviewRequest(items, lines, { about = '', title = '', spec = null } = {}) {
  return [
    about ? `About the creator: ${about}` : '',
    title ? `Video: ${title}` : '',
    spec ? `Reference style they wanted: ${specNotes(spec)}` : '',
    `On screen, numbered:\n${items.map((x) => `${x.i}. ${x.start.toFixed(1)}–${x.end.toFixed(1)} s ${x.role}: ${x.text}`).join('\n')}`,
    `What is said, with times on the edit:\n${lines.map((l) => `[${l.start.toFixed(1)}–${l.end.toFixed(1)} s] ${l.text}`).join('\n')}`,
    'Review it.',
  ].filter(Boolean).join('\n\n');
}

/**
 * Puts the reviewer's fixes on the edit. Pure. A caption is corrected word for word (same
 * count, same timing); a headline or card is replaced only by words true to what is said near
 * it; big words and icons can only be removed; the call to action is yours and is left.
 * Returns { timeline, lookPatch, applied: [{ item, role, from, to, why }], skipped }.
 */
export function applyReview(timeline, review, items, lines, rate) {
  const tl = structuredClone(timeline);
  const applied = [];
  const skipped = [];
  const caps = capsTrack(tl);
  const near = (it) => lines.filter((l) => l.end >= it.start - 1.5 && l.start <= it.end + 1.5).flatMap((l) => l.words);
  const allSpoken = lines.flatMap((l) => l.words);
  const done = new Set();
  for (const f of review?.textFixes || []) {
    const it = items[f?.item];
    if (!it || done.has(it.id)) {
      skipped.push({ item: f?.item, why: 'no such item' });
      continue;
    }
    const clip = caps?.clips.find((c) => c.id === it.id);
    if (!clip) continue;
    const text = String(f.text || '').trim().replace(/^["“']|["”']$/g, '');
    const why = String(f.why || '').trim();
    const skip = (r) => skipped.push({ item: it.i, role: it.role, why: r });
    if (it.role === 'cta') {
      skip('the call to action is yours');
      continue;
    }
    if (f.action === 'remove') {
      if (it.role === 'caption') {
        skip('captions are corrected, not removed');
        continue;
      }
      caps.clips = caps.clips.filter((c) => c.id !== clip.id);
      done.add(it.id);
      applied.push({ item: it.i, role: it.role, from: it.text, to: null, why });
      continue;
    }
    if (!text) {
      skip('no text');
      continue;
    }
    if (it.role === 'caption') {
      const nw = text.split(/\s+/);
      if (!clip.words?.length || nw.length !== clip.words.length) {
        skip('a caption fix must keep the same number of words');
        continue;
      }
      clip.words = clip.words.map((w, k) => ({ ...w, w: nw[k] }));
      clip.text = nw.join(' ');
    } else if (it.role === 'title') {
      const n = text.split(/\s+/).length;
      if (n < 2 || n > 9 || !grounded(text, allSpoken, 0.5)) {
        skip(`“${text}” isn't true to what is said`);
        continue;
      }
      clip.text = text.replace(/[.…]+$/, '');
    } else if (it.role === 'chapter') {
      const bare = text.replace(/^\[[^\]]*\]\s*/, '');
      const at = inOrder(bare, near(it));
      if (!at || at.length < 2 || at.length > 6) {
        skip(`“${bare}” isn't said there`);
        continue;
      }
      clip.text = bare.charAt(0).toUpperCase() + bare.slice(1);
    } else {
      skip('big words and icons can only be removed');
      continue;
    }
    done.add(it.id);
    applied.push({ item: it.i, role: it.role, from: it.text, to: clip.text, why });
  }
  const L = review?.look || {};
  const lookPatch = {};
  if (Number(L.captionSize) >= CAPTION_SIZE_RANGE[0] && Number(L.captionSize) <= CAPTION_SIZE_RANGE[1]) lookPatch.captionSize = r2(Number(L.captionSize));
  if (L.position in POSITIONS) lookPatch.captionY = POSITIONS[L.position];
  const pic = PICTURE_PRESETS.find(([id]) => id === L.picture);
  if (pic) lookPatch.picture = { ...pic[2] };
  return { timeline: tl, lookPatch: Object.keys(lookPatch).length ? lookPatch : null, applied, skipped };
}

/** When to show the reviewer the edit: on each graphic, and spread over the rest. */
export function reviewTimes(items, totalSec, max = 8) {
  const at = items.filter((x) => x.role !== 'caption').map((x) => Math.min(x.end - 0.1, x.start + 0.7));
  const spread = Array.from({ length: max }, (_, i) => ((i + 0.5) * totalSec) / max);
  const out = [];
  for (const t of [...at, ...spread]) {
    if (out.length >= max) break;
    if (t > 0 && t < totalSec && out.every((x) => Math.abs(x - t) > 1.2)) out.push(Number(t.toFixed(2)));
  }
  return out.sort((a, b) => a - b);
}
