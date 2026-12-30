// Looks: the cards you pick on the Make screen. Each one is a whole edit in one tap: the
// editing style (pace, pause cuts, punch-ins), the kind of post and its length, the caption
// face, the music. Built on the style library (edit-styles.js), the post formats (posts.js)
// and your brand faces (look.js), so a look edits exactly as those do in the rest of the app.

import { styleById, EDIT_STYLES } from './edit-styles.js';

export const LOOKS = [
  { id: 'talking-head', name: 'Talking head', what: 'Cuts every pause, close and wide in turn, one word at a time, a headline hook.',
    styleId: 'creator-explainer', formatId: 'tip', lengthSec: 30, sound: 'upbeat', sample: 'This changed everything' },
  { id: 'fitness', name: 'Fitness tip', what: 'Fast and upbeat. Bold slanted captions, key words in your colour.',
    styleId: 'creator-explainer', formatId: 'tip', lengthSec: 30, sound: 'upbeat', look: { captionStyle: 'fitness' }, action: 'Follow for more fitness tips', sample: 'Stop skipping leg day' },
  { id: 'motivation', name: 'Motivation', what: 'A slow build. Big cinematic words, moody colour.',
    styleId: 'creator-explainer', formatId: 'motivate', lengthSec: 30, sound: 'cinematic', look: { captionStyle: 'motivation' }, action: 'Save this for the hard days', sample: 'Nobody is coming to save you' },
  { id: 'cinematic', name: 'Cinematic', what: 'Fast cuts with your cinematic B-roll, small words stacked over one big word, the key word in red, dark film colour.',
    styleId: 'cinematic-motivation', formatId: 'motivate', lengthSec: 30, sound: 'cinematic', action: 'Save this for the hard days', sample: 'and they give up' },
  { id: 'kinetic', name: 'Gym promo', what: 'Studio kinetic: small words around one big lowercase word, grey turning white; dark pages with fine lines and your topic huge on a light page.',
    styleId: 'studio-kinetic', formatId: 'tip', lengthSec: 30, sound: 'upbeat', action: 'Follow for more training tips', sample: 'one of the best exercises' },
  { id: 'glow', name: 'Podcast glow', what: 'A small line over one big glowing word in warm orange; cream paper pages with growing bars.',
    styleId: 'studio-glow', formatId: 'motivate', lengthSec: 45, sound: 'chill', action: 'Follow for more life advice', sample: "Here's how to build Discipline" },
  { id: 'serif', name: 'Red serif', what: 'Small bold words over one big red italic serif word; a red question page.',
    styleId: 'studio-serif', formatId: 'motivate', lengthSec: 30, sound: 'tension', action: 'Save this for the hard days', sample: 'everyone is obsessed with motivation' },
  { id: 'editorial', name: 'Bold editorial', what: 'Your video in a rounded card on black; heavy italic words, the key word in green; numbered blocks.',
    styleId: 'studio-editorial', formatId: 'tip', lengthSec: 30, sound: 'cinematic', action: 'Follow for more', sample: 'People only root for you twice' },
  { id: 'cosmic', name: 'Cosmic', what: 'Clean subtitles with a glowing blue serif key word, a blue halo and orbit rings; a glass checklist for your routine.',
    styleId: 'studio-cosmic', formatId: 'motivate', lengthSec: 30, sound: 'cinematic', action: 'Save this routine', sample: 'your habits shape your world' },
  { id: 'advice', name: 'Life advice', what: 'Calm and personal. Clear captions, key words underlined.',
    styleId: 'creator-explainer', formatId: 'motivate', lengthSec: 45, sound: 'gentle', look: { captionStyle: 'advice' }, action: 'Follow for more life advice', sample: 'I wish I knew this at 20' },
  { id: 'fast', name: 'Fast cuts', what: 'Jump cuts every second or two, punch-ins, big punch words.',
    styleId: 'fast-retention', formatId: 'tip', lengthSec: 30, sound: 'upbeat', sample: 'Watch till the end' },
  { id: 'minimal', name: 'Clean & minimal', what: 'Soft colour, clean captions, calm pace. Lets you do the talking.',
    styleId: 'glass-ui', formatId: 'tip', lengthSec: 45, sound: 'chill', sample: 'Here is the simple version' },
  { id: 'story', name: 'Mini doc', what: 'A story told slowly: pauses kept, warm film colour, cinematic music.',
    styleId: 'mini-doc', formatId: 'story', lengthSec: 60, sound: 'cinematic', sample: 'It started with one decision' },
  { id: 'retro', name: 'Retro film', what: 'Warm faded film colour and a nostalgic feel.',
    styleId: 'retro-film', formatId: 'story', lengthSec: 30, sound: 'chill', sample: 'Back to the start' },
  { id: 'vlog', name: 'Vlog', what: 'Day-in-the-life pace, music up, few captions.',
    styleId: 'silent-vlog', formatId: 'tidy', lengthSec: 45, sound: 'chill', sample: 'A normal Tuesday' },
];

export const lookById = (id) => LOOKS.find((l) => l.id === id) || null;

/** A look from one of the library styles, for “All styles”. */
export function lookFromStyle(style) {
  const story = (style.recipe.pauseSec ?? 1) >= 0.6;
  return { id: `style:${style.id}`, name: style.name.replace(/\s*\(.*\)$/, ''), what: style.what, styleId: style.id, formatId: story ? 'story' : 'tip', lengthSec: story ? 45 : 30, sound: style.recipe.mood || 'auto', sample: 'Your words here' };
}

/** A look from a style copied from a video you dropped (edit-styles.styleFromReference). */
export function lookFromCopied(style) {
  const r = style.recipe;
  const story = r.pauseSec === null || r.pauseSec >= 0.6;
  return { id: `mine:${style.id}`, name: style.name, what: style.what, style, styleId: null, formatId: story ? 'story' : 'tip', lengthSec: story ? 45 : 30, sound: r.music === false ? false : r.mood || 'auto', mine: true, sample: 'Your words here', template: style.template || null };
}

/** The style a look edits in (an object). */
export const styleOfLook = (look) => look?.style || styleById(look?.styleId) || styleById('creator-explainer');

/** All the library styles not already a card above, as looks. */
export function moreLooks() {
  const used = new Set(LOOKS.map((l) => l.styleId));
  return EDIT_STYLES.filter((s) => !used.has(s.id)).map(lookFromStyle);
}

/**
 * Three looks to suggest for a recording, best first, from what was measured: how much of it
 * is talking (analysis.activeRatio), whether you are in the picture (asset.focus) and what you
 * say (the transcript text: fitness, motivation or advice words). Your last look comes first.
 */
export function suggestLooks({ analysis = null, asset = null, text = '', last = null, mine = [] } = {}) {
  const talk = Number.isFinite(analysis?.activeRatio) ? analysis.activeRatio : null;
  const face = asset?.focus !== undefined ? !!asset.focus : null;
  const t = String(text || '').toLowerCase();
  const score = new Map(LOOKS.map((l) => [l.id, 0]));
  const add = (id, n) => score.set(id, (score.get(id) || 0) + n);
  add('talking-head', 3);
  add('fitness', 1);
  add('motivation', 1);
  add('advice', 1);
  if (talk !== null && talk < 0.45) {
    add('vlog', 6);
    add('story', 4);
    add('retro', 3);
    add('talking-head', -3);
  } else if (talk !== null && talk > 0.85) {
    add('fast', 2);
    add('talking-head', 1);
  }
  if (face === false) {
    add('story', 2);
    add('vlog', 2);
  }
  const hits = (re) => (t.match(re) || []).length;
  add('fitness', 2 * hits(/\b(gym|workout|reps?|sets?|squats?|legs?|protein|muscle|cardio|fat|lift|training|exercise|ehersisyo|katawan)\b/g));
  add('motivation', 2 * hits(/\b(never|give up|discipline|dream|goal|hard|win|fail|push|keep going|kaya mo|laban|pangarap)\b/g));
  add('cinematic', hits(/\b(never|give up|discipline|dream|obsessed|grind\w*|quit|purpose|pangarap|laban)\b/g));
  add('kinetic', hits(/\b(gym|coach\w*|training|bench|squats?|members?|program|ehersisyo)\b/g));
  add('editorial', hits(/\b(first|second|third|step|una|pangalawa|pangatlo)\b/g));
  add('cosmic', hits(/\b(habits?|routine|morning|journal\w*|mindset|aware\w*|gawi)\b/g));
  add('serif', hits(/\b(how do i|why do|paano|bakit)\b/g));
  add('glow', hits(/\b(\d+%|most people|half|karamihan)\b/g));
  add('advice', 2 * hits(/\b(life|learned|lesson|advice|relationship|money|people|mindset|buhay|natutunan|payo)\b/g));
  const ranked = LOOKS.slice().sort((a, b) => score.get(b.id) - score.get(a.id));
  const out = [];
  const push = (l) => l && !out.some((x) => x.id === l.id) && out.push(l);
  if (last) push(last.startsWith('mine:') ? mine.find((m) => m.id === last) : lookById(last));
  for (const l of ranked) push(l);
  return out.slice(0, 3);
}
