// Templates: the post formats that keep coming back in fitness, motivation and life-advice
// videos on TikTok, Reels and Shorts (the workout demo, myth vs fact, "3 mistakes", do this
// not that, day 1 vs now, the hard truth, "if you need to hear this", the rules you live by,
// "things I wish I knew", answering a comment, POV), each made into a whole edit with its own
// motion graphics. Original designs: the format is the idea, the look is the app's own.
//
// A template sets:
//   - the edit: the editing style, the kind of post, the length, the music, the ending line;
//   - the look: the caption face, the headline hook, the progress bar, the chapter card label;
//   - the structure: what each point's chapter card says on its chip ("MOVE", "MYTH", "FACT")
//     and the animation that comes with it (a cross on a myth, a tick on a fact);
//   - the animations at the start (a 3-2-1, a comment bubble) and at the end (Follow, a heart);
//   - a script to read from the teleprompter, with the words the app listens for;
//   - a sample, so its preview plays the real motion graphics before you film anything.
//
// applyTemplate() puts the structure on an edit made from your recording. It is pure (a new
// timeline back), so it runs the same in Quick Post, on a video you already made, and in Node.

import { secondsToFrames, framesToSeconds } from './time.js';
import { headlinePhrase } from './headlines.js';
import { addonById } from './addons.js';

export const NICHES = [
  ['fitness', 'Fitness tips', '💪'],
  ['motivation', 'Motivation', '🔥'],
  ['advice', 'Life advice', '🧭'],
];

// The colour a template shows in when you have no brand colour of your own.
const NICHE_ACCENT = { fitness: '#C6FF3D', motivation: '#FF7A2F', advice: '#7CC4FF' };

// Where an animation sits next to a chapter card: just under it, on the right.
export const BESIDE_CARD = { x: 0.84, y: 0.45, size: 0.2 };

export const TEMPLATES = [
  {
    id: 'fit-workout', niche: 'fitness', name: 'Workout in 4 moves', emoji: '🏋️',
    seen: 'The workout demo: right now the fitness format that most often beats a creator’s usual views.',
    what: 'A 3-2-1 to start, a card for each move with its sets and reps, a progress bar, and a Follow tap at the end.',
    formatId: 'list', lengthSec: 40, styleId: 'creator-explainer', sound: 'upbeat', action: 'Save this for your next workout',
    look: { captionStyle: 'fitness', titleLook: 'headline', progressBar: true, keyWords: true, chapterLabel: 'WORKOUT' },
    chip: 'MOVE', start: 'countdown', end: 'follow',
    script: [
      'Do this 4-move ___ workout. No equipment.',
      'First, ___. 3 sets of 12.',
      'Second, ___. 3 sets of 10.',
      'Third, ___. Squeeze at the top.',
      'Fourth, ___. As many as you can.',
      'Save this for your next workout.',
    ],
    tips: ['Say “first”, “second”, “third”: each move gets its own card.', 'Film the moves from the side, or put clips of them on the B-roll track.'],
    sample: {
      title: 'This 4-move leg workout', hook: 'Do this four move leg workout at home',
      beats: [
        { chip: '3 × 12', text: 'Goblet squats', say: 'First goblet squats three sets of twelve' },
        { chip: '3 × 10', text: 'Reverse lunges', say: 'Second reverse lunges slow on the way down' },
        { icon: 'water', label: 'water', say: 'Drink water between sets' },
        { chip: '3 × 15', text: 'Glute bridges', say: 'Third glute bridges squeeze at the top' },
      ],
      cta: 'Save this for leg day',
    },
  },
  {
    id: 'fit-myth', niche: 'fitness', name: 'Myth vs fact', emoji: '🧪',
    seen: 'Myth busting: a claim everyone believes, then what is true. A staple of fitness TikTok and Reels.',
    what: 'A MYTH card with a red cross, then a FACT card with a green tick, big words on the strongest line.',
    formatId: 'list', lengthSec: 35, styleId: 'creator-explainer', sound: 'upbeat', action: 'Follow for more fitness tips',
    look: { captionStyle: 'bold', titleLook: 'headline', keyWords: true, punchText: true, chapterLabel: 'MYTH VS FACT' },
    markers: [
      { words: 'myth|mito', chip: 'MYTH', addon: 'cross' },
      { words: 'fact|truth|reality|totoo|katotohanan', chip: 'FACT', addon: 'check' },
    ],
    end: 'follow',
    script: [
      'Fitness myths you still believe.',
      'Myth: ___.',
      'Fact: ___.',
      'Myth: ___.',
      'Fact: ___.',
      'Follow for more fitness tips.',
    ],
    tips: ['Start each line with “Myth” or “Fact”: the app puts the card and the cross or tick there.'],
    sample: {
      title: 'Fitness myths you still believe', hook: 'Fitness myths you still believe',
      beats: [
        { chip: 'MYTH', text: 'Cardio burns the most fat', say: 'Myth cardio burns the most fat', addon: 'cross' },
        { chip: 'FACT', text: 'Muscle burns more all day', say: 'Fact muscle burns more all day', addon: 'check' },
        { big: 'Lift | heavy', say: 'So lift heavy' },
      ],
      cta: 'Follow for more fitness tips',
    },
  },
  {
    id: 'fit-mistakes', niche: 'fitness', name: '3 mistakes killing your progress', emoji: '🚫',
    seen: 'The mistakes list: “stop doing this” videos, counted off one by one.',
    what: 'A card for each mistake with a red cross, icons on the key words, a Follow tap at the end.',
    formatId: 'list', lengthSec: 40, styleId: 'creator-explainer', sound: 'upbeat', action: 'Follow for more fitness tips',
    look: { captionStyle: 'fitness', titleLook: 'headline', keyWords: true, chapterLabel: 'STOP DOING THIS' },
    chip: 'MISTAKE', point: 'cross', end: 'follow',
    script: [
      '3 mistakes killing your ___ progress.',
      'Mistake number one: ___.',
      'Number two: ___.',
      'Number three: ___.',
      'Fix these and you will see it. Follow for more.',
    ],
    tips: ['Say “number one”, “number two”: each mistake gets its card and a cross.'],
    sample: {
      title: '3 mistakes killing your gains', hook: 'Three mistakes killing your gains',
      beats: [
        { chip: 'MISTAKE', text: 'Skipping the warm up', say: 'Number one skipping the warm up', addon: 'cross' },
        { chip: 'MISTAKE', text: 'Ego lifting', say: 'Number two ego lifting', addon: 'cross' },
        { icon: 'stop', label: 'stop', say: 'Stop doing it' },
        { chip: 'MISTAKE', text: 'Too little protein', say: 'Number three too little protein', addon: 'cross' },
      ],
      cta: 'Follow for more fitness tips',
    },
  },
  {
    id: 'fit-swap', niche: 'fitness', name: 'Do this, not that', emoji: '🔁',
    seen: 'The swap: the way most people do it, then the better way. Quick and easy to save.',
    what: 'NOT THAT with a red cross, DO THIS with a green tick, a heart at the end.',
    formatId: 'list', lengthSec: 30, styleId: 'creator-explainer', sound: 'upbeat', action: 'Save this and try it',
    look: { captionStyle: 'fitness', titleLook: 'headline', keyWords: true, chapterLabel: 'SWAP THIS' },
    markers: [
      { words: "don't|dont|never|stop|huwag", chip: 'NOT THAT', addon: 'cross' },
      { words: 'instead|try|better|gawin', chip: 'DO THIS', addon: 'check' },
    ],
    end: 'like',
    script: [
      'Stop doing ___ for ___.',
      "Don't ___.",
      'Instead, ___.',
      "Don't ___.",
      'Instead, ___.',
      'Save this and try it.',
    ],
    tips: ['Start the lines with “Don’t” and “Instead”: the app puts the cards and the cross or tick there.'],
    sample: {
      title: 'Stop doing crunches for abs', hook: 'Stop doing crunches for abs',
      beats: [
        { chip: 'NOT THAT', text: 'Crunches every day', say: "Don't do crunches every day", addon: 'cross' },
        { chip: 'DO THIS', text: 'Dead bugs and planks', say: 'Instead dead bugs and planks', addon: 'check' },
        { big: 'Core | strength', say: 'Real core strength' },
      ],
      cta: 'Save this and try it',
    },
  },
  {
    id: 'fit-progress', niche: 'fitness', name: 'Day 1 vs now', emoji: '📈',
    seen: 'Before and after: of the fitness formats, the one that most often goes past usual views.',
    what: 'A BEFORE card, then a NOW card with confetti, sparkles on the result, a heart at the end.',
    formatId: 'story', lengthSec: 35, styleId: 'creator-explainer', sound: 'cinematic', action: 'Start your day 1 today',
    look: { captionStyle: 'fitness', titleLook: 'headline', keyWords: true, chapterLabel: 'MY PROGRESS' },
    markers: [
      { words: 'before|back|dati|noon', chip: 'BEFORE', addon: null },
      { words: 'now|today|after|ngayon', chip: 'NOW', addon: 'confetti' },
    ],
    end: 'like',
    script: [
      'Day 1 versus today.',
      'Before: ___.',
      'What changed: ___.',
      'Now: ___.',
      'Start your day 1 today.',
    ],
    tips: ['Start the lines with “Before” and “Now”.', 'Put your old photo or clip on the B-roll track where you say “Before”.'],
    sample: {
      title: 'Day 1 vs day 365', hook: 'Day one versus day three sixty five',
      beats: [
        { chip: 'BEFORE', text: 'Couldn’t run 1 km', say: 'Before I could not run one kilometre' },
        { icon: 'clock', label: 'every day', say: 'Twenty minutes every day' },
        { chip: 'NOW', text: 'My first 10K', say: 'Now I ran my first ten K', addon: 'confetti' },
      ],
      cta: 'Start your day 1 today', endAddon: 'sparkle',
    },
  },
  {
    id: 'mot-truth', niche: 'motivation', name: 'Hard truth', emoji: '🥶',
    seen: 'The hard truth: one honest line said straight to camera, moody colour, slow music.',
    what: 'A cinematic headline, big words rising out of a blur on the line that hits hardest, a fire icon, a heart at the end.',
    formatId: 'motivate', lengthSec: 30, styleId: 'creator-explainer', sound: 'cinematic', action: 'Save this for the hard days',
    look: { captionStyle: 'motivation', titleLook: 'headline', keyWords: true, chapterLabel: 'HARD TRUTH', picture: { brightness: -0.03, contrast: 1.14, saturation: 0.82, warmth: -0.04 } },
    end: 'like',
    script: [
      'Here is a hard truth: ___.',
      'Nobody is coming to ___.',
      'You will not always feel ___.',
      'Do it anyway.',
      'Save this for the hard days.',
    ],
    tips: ['Say it slowly. Pauses are cut, the weight stays.'],
    sample: {
      title: 'Nobody is coming to save you', hook: 'Nobody is coming to save you',
      beats: [
        { say: 'You will not always feel motivated' },
        { big: 'Do it | anyway', say: 'Do it anyway' },
        { icon: 'fire', label: 'discipline', say: 'That is discipline' },
      ],
      cta: 'Save this for the hard days',
    },
  },
  {
    id: 'mot-reminder', niche: 'motivation', name: 'If you need to hear this today', emoji: '💬',
    seen: 'The reminder: “if you need to hear this today”, said to one person, like a message.',
    what: 'A typing bubble pops up with the headline, warm captions word by word, a bell at the end.',
    formatId: 'motivate', lengthSec: 30, styleId: 'creator-explainer', sound: 'gentle', action: 'Follow for your daily reminder',
    look: { captionStyle: 'motivation', titleLook: 'headline', keyWords: true, chapterLabel: 'A REMINDER' },
    start: 'comment', end: 'bell',
    script: [
      'If you need to hear this today:',
      'You are not behind.',
      '___.',
      'Keep going. I am proud of you.',
      'Follow for your daily reminder.',
    ],
    tips: ['Talk to one person, close to the camera.'],
    sample: {
      title: 'If you need to hear this today', hook: 'If you need to hear this today',
      beats: [
        { say: 'You are not behind in life' },
        { big: 'Keep | going', say: 'Keep going' },
        { icon: 'heart', label: 'proud of you', say: 'I am proud of you' },
      ],
      cta: 'Follow for your daily reminder',
    },
  },
  {
    id: 'mot-rules', niche: 'motivation', name: '3 rules I live by', emoji: '📜',
    seen: 'The rules list: the rules you live by, counted off. Gets saved and shared.',
    what: 'A RULE card for each, a tick as each one lands, big words on the last, a Follow tap.',
    formatId: 'list', lengthSec: 35, styleId: 'creator-explainer', sound: 'cinematic', action: 'Follow for more',
    look: { captionStyle: 'motivation', titleLook: 'headline', keyWords: true, chapterLabel: 'MY RULES' },
    chip: 'RULE', point: 'check', end: 'follow',
    script: [
      '3 rules that changed my life.',
      'Rule number one: ___.',
      'Rule number two: ___.',
      'Rule number three: ___.',
      'Follow for more.',
    ],
    tips: ['Say “rule number one”, “number two”: each rule gets its card and a tick.'],
    sample: {
      title: '3 rules that changed my life', hook: 'Three rules that changed my life',
      beats: [
        { chip: 'RULE', text: 'Never miss twice', say: 'Rule number one never miss twice', addon: 'check' },
        { chip: 'RULE', text: 'Win the morning', say: 'Rule number two win the morning', addon: 'check' },
        { chip: 'RULE', text: 'Hard things first', say: 'Rule number three hard things first', addon: 'check' },
      ],
      cta: 'Follow for more',
    },
  },
  {
    id: 'adv-lessons', niche: 'advice', name: 'Things I wish I knew at 20', emoji: '🧭',
    seen: '“Things I wish I knew”: lessons counted off, calm and personal. Big on Reels and Shorts.',
    what: 'A LESSON card for each with sparkles, soft captions that rise in, gentle music, a Follow tap.',
    formatId: 'list', lengthSec: 45, styleId: 'creator-explainer', sound: 'gentle', action: 'Follow for more life advice',
    look: { captionStyle: 'advice', titleLook: 'headline', keyWords: true, chapterLabel: 'I WISH I KNEW' },
    chip: 'LESSON', point: 'sparkle', end: 'follow',
    script: [
      '3 things I wish I knew at ___.',
      'First: ___.',
      'Second: ___.',
      'Third: ___.',
      'Follow for more life advice.',
    ],
    tips: ['Say “first”, “second”, “third”: each lesson gets its card.'],
    sample: {
      title: 'Things I wish I knew at 20', hook: 'Things I wish I knew at twenty',
      beats: [
        { chip: 'LESSON', text: 'Your circle shapes you', say: 'First your circle shapes you', addon: 'sparkle' },
        { chip: 'LESSON', text: 'Save before you spend', say: 'Second save before you spend', addon: 'sparkle' },
        { icon: 'moon', label: 'rest', say: 'And rest is not lazy' },
      ],
      cta: 'Follow for more life advice',
    },
  },
  {
    id: 'adv-reply', niche: 'advice', name: 'Answering your question', emoji: '🙋',
    seen: 'Reply to a comment: a viewer’s question on screen, then your answer. Brings people back.',
    what: 'A comment bubble with the question as the headline, a card for each step of the answer, a Follow tap.',
    formatId: 'list', lengthSec: 40, styleId: 'creator-explainer', sound: 'gentle', action: 'Ask me your question in the comments',
    look: { captionStyle: 'advice', titleLook: 'headline', keyWords: true, chapterLabel: 'YOU ASKED' },
    chip: 'STEP', start: 'comment', end: 'follow',
    script: [
      'Someone asked me: ___?',
      'First, ___.',
      'Second, ___.',
      'And third, ___.',
      'Ask me your question in the comments.',
    ],
    tips: ['Type the question as the opening line in the editor’s Headline, or say it first.'],
    sample: {
      title: 'How do I stay consistent?', hook: 'Someone asked me how do I stay consistent',
      beats: [
        { chip: 'STEP', text: 'Start smaller than you think', say: 'First start smaller than you think' },
        { chip: 'STEP', text: 'Track it where you see it', say: 'Second track it where you see it' },
        { big: 'Show | up', say: 'Then just show up' },
      ],
      cta: 'Ask me in the comments',
    },
  },
  {
    id: 'adv-pov', niche: 'advice', name: 'POV', emoji: '🎬',
    seen: 'POV: a moment from your life the viewer steps into, told as a short story.',
    what: 'A “POV:” headline, captions that rise in like a story, big words on the turn, a heart at the end.',
    formatId: 'story', lengthSec: 30, styleId: 'creator-explainer', sound: 'cinematic', action: 'Follow for more',
    look: { captionStyle: 'advice', titleLook: 'headline', keyWords: true, chapterLabel: 'POV', picture: { brightness: 0, contrast: 1.08, saturation: 0.95, warmth: 0.12 } },
    end: 'like',
    script: [
      'POV: you finally stopped ___.',
      'For years I ___.',
      'Then one day ___.',
      'Now ___.',
      'Follow for more.',
    ],
    tips: ['Type the “POV: …” line as the headline in the editor, or say it first.'],
    sample: {
      title: 'POV: you stopped waiting to feel ready', hook: 'You stopped waiting to feel ready',
      beats: [
        { say: 'For years I waited for the perfect time' },
        { big: 'Just | start', say: 'Then I just started' },
        { icon: 'chart', label: 'progress', say: 'Now I see progress' },
      ],
      cta: 'Follow for more',
    },
  },
];

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));
export const templateById = (id) => BY_ID.get(id) || null;

/** The colour a template is shown in: yours when you have one, else its niche's. */
export function templateAccent(t, brandAccent = null) {
  return brandAccent || NICHE_ACCENT[t?.niche] || '#FFD21F';
}

/**
 * What a template sets on the video's look (on top of its editing style). brandAccent: your
 * brand colour; a template only brings its own colour when you have none.
 */
export function templateLook(t, { brandAccent = null } = {}) {
  if (!t) return {};
  const out = { ...t.look, template: t.id };
  if (t.look.picture) out.picture = { ...t.look.picture };
  if (!brandAccent) out.accent = templateAccent(t);
  return out;
}

/** The teleprompter text: the script, one line each, with blanks to fill in. */
export function templateScript(t) {
  return (t?.script || []).join('\n');
}

/** The Make screen's look card for a template (same shape as looks.js). */
export function lookFromTemplate(t, { brandAccent = null } = {}) {
  return {
    id: `tpl:${t.id}`, name: t.name, what: t.what, styleId: t.styleId, formatId: t.formatId, lengthSec: t.lengthSec,
    sound: t.sound, action: t.action, look: templateLook(t, { brandAccent }), sample: t.sample.title, template: t.id,
  };
}

// ---- Putting a template on an edit ---------------------------------------------------------

const plain = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const isCaption = (c) => (!c.role || c.role === 'caption') && String(c.text || '').trim();
const firstWord = (c) => plain(c.words?.[0]?.w ?? String(c.text || '').split(/\s+/)[0]);

/**
 * The spoken beats a template listens for ("Myth: …", "Fact: …", "Don't …", "Instead …"):
 * captions that start with one of its words. Returns [{ marker, clip, text, ends }] in order, or []
 * when fewer than two are heard (then the recording doesn't follow the script).
 */
export function findBeats(captions, t) {
  if (!t?.markers?.length) return [];
  const res = t.markers.map((m) => [m, new RegExp(`^(${m.words})$`, 'i')]);
  const caps = captions.filter(isCaption).sort((a, b) => a.start - b.start);
  const out = [];
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    const hit = res.find(([, re]) => re.test(firstWord(c)));
    if (!hit) continue;
    // What the beat says: the rest of this caption and, when that is short, the next one.
    const words = String(c.text || '').split(/\s+/).slice(1);
    // The rest of the sentence, from the captions after it (Whisper splits "Myth." off).
    let last = c;
    const ended = () => words.length && /[.!?]$/.test(words[words.length - 1]);
    for (let j = i + 1; j <= i + 3 && caps[j] && !ended() && words.length < 8; j++) {
      if (res.some(([, re]) => re.test(firstWord(caps[j])))) break;
      words.push(...String(caps[j].text).split(/\s+/));
      last = caps[j];
    }
    const said = words.join(' ').replace(/^[:,\-–—\s]+/, '').replace(/^(is|are|ay)\s+/i, '');
    const text = (headlinePhrase(said, 6) || said.split(/\s+/).slice(0, 5).join(' ')).replace(/[.!?,;:]+$/, '');
    if (text.split(/\s+/).filter(Boolean).length < 2) continue;
    out.push({ marker: hit[0], clip: c, text, ends: last.start + last.duration });
  }
  return out.length >= 2 ? out : [];
}

function fxClip(addon, start, duration, place, why) {
  const a = addonById(addon);
  return {
    id: `tpl_${addon}_${start}_${Math.random().toString(36).slice(2, 7)}`,
    title: a.label, addon, start, duration, text: '', zoom: 1, assetId: null,
    ...(place ? { x: place.x, y: place.y, size: place.size } : {}),
    instruction: why, template: true,
  };
}

/**
 * Puts a template on an edit: chapter cards labelled the template's way (and new ones where
 * you said its words), its animations at the start, on each point and at the end. Animations
 * you placed yourself stay. Returns { timeline, added: { cards, animations } }.
 */
export function applyTemplate(timeline, t, rate) {
  const tl = structuredClone(timeline);
  if (!t) return { timeline: tl, added: { cards: 0, animations: 0 } };
  const fps = rate.num / rate.den;
  const F = (sec) => secondsToFrames(sec, rate);
  let caps = tl.tracks.find((x) => x.id === 'captions');
  if (!caps) tl.tracks.push((caps = { id: 'captions', type: 'captions', clips: [] }));
  let fx = tl.tracks.find((x) => x.id === 'fx');
  if (!fx) tl.tracks.push((fx = { id: 'fx', type: 'fx', clips: [] }));
  const main = tl.tracks.find((x) => x.id === 'main')?.clips || [];
  const total = Math.max(0, ...main.map((c) => c.start + c.duration), ...caps.clips.map((c) => c.start + c.duration));
  // Animations an earlier template put here go; yours stay.
  fx.clips = fx.clips.filter((c) => !c.template);
  const title = caps.clips.find((c) => c.role === 'title');
  const titleEnd = title ? title.start + title.duration : 0;
  let cards = 0;

  // 1. New cards where you said the template's words ("Myth: …", "Instead …").
  // A beat said under the opening title gets its card when the title is gone, if you are still on it.
  const beats = findBeats(caps.clips, t).filter((b) => b.ends > titleEnd + F(0.6));
  const chapters = () => caps.clips.filter((c) => c.role === 'chapter').sort((a, b) => a.start - b.start);
  const covered = (f) => chapters().some((c) => f >= c.start - F(0.3) && f < c.start + c.duration);
  beats.forEach((b, i) => {
    const at = Math.max(b.clip.start, titleEnd);
    if (covered(at)) return;
    const next = beats[i + 1] ? Math.max(beats[i + 1].clip.start, titleEnd) : total;
    const duration = Math.min(F(2.2), next - at - F(0.3), total - at - F(0.1));
    if (duration < F(1.0)) return;
    caps.clips.push({
      id: `tpl_card_${at}_${i}`, title: `${b.marker.chip}: ${b.text}`, role: 'chapter', chip: b.marker.chip,
      start: at, duration, text: b.text, assetId: null, zoom: 1, instruction: 'Chapter card from the template.', template: true,
      beat: t.markers.indexOf(b.marker),
    });
    cards++;
  });
  // Cards you counted off ("first…", "number two…") get the template's chip.
  if (t.chip) for (const c of chapters()) if (!c.chip) c.chip = t.chip;
  // Big words and icons give way to the cards (as the app's own do).
  const cs = chapters();
  caps.clips = caps.clips.filter((c) => !(c.role === 'big' || c.role === 'icon') || !cs.some((k) => c.start < k.start + k.duration && k.start < c.start + c.duration));

  // 2. Animations: one on each point, then the start and the end.
  const busy = (s, d) => fx.clips.some((c) => s < c.start + c.duration && c.start < s + d);
  const add = (addon, s, d, place, why) => {
    const a = addonById(addon);
    if (!a || s < 0 || d < F(0.5) || s + d > total + F(0.01) || busy(s, d)) return false;
    fx.clips.push(fxClip(addon, s, d, place, why));
    return true;
  };
  let animations = 0;
  // The ending's place is kept for it: the point animations stop before it (the last point's
  // used to run into it and push the Follow out).
  let endSlot = null;
  if (t.end && addonById(t.end)) {
    const cta = caps.clips.find((c) => c.role === 'cta');
    const d = Math.min(Math.round(addonById(t.end).sec * fps), total);
    const s = cta ? cta.start : Math.max(0, total - d);
    endSlot = { s, d: Math.min(d, total - s) };
  }
  for (const c of chapters()) {
    const m = c.beat != null ? t.markers?.[c.beat] : null;
    const addon = m ? m.addon : t.point;
    if (!addon) continue;
    const a = addonById(addon);
    const s = c.start + F(0.35);
    let d = Math.min(c.duration - F(0.35), Math.round(a.sec * fps * (a.end === 'hold' ? 2 : 1)));
    if (endSlot && s < endSlot.s) d = Math.min(d, endSlot.s - s);
    const place = addon === 'confetti' ? null : BESIDE_CARD;
    if (add(addon, s, d, place, `The template’s ${a.label.toLowerCase()} on “${c.text}”.`)) animations++;
  }
  if (t.start) {
    const a = addonById(t.start);
    const d = Math.round(a.sec * fps);
    const first = chapters()[0];
    // A 3-2-1 counts down into the first point; a comment bubble comes up with the question.
    const s = t.start === 'countdown' && first && first.start - d >= titleEnd ? first.start - d : F(0.3);
    if (add(t.start, s, d, null, `The template opens with ${a.label.toLowerCase()}.`)) animations++;
  }
  if (endSlot) {
    const a = addonById(t.end);
    if (add(t.end, endSlot.s, endSlot.d, null, `The template ends with ${a.label.toLowerCase()}.`)) animations++;
  }
  for (const tr of tl.tracks) tr.clips.sort((a, b) => a.start - b.start);
  return { timeline: tl, added: { cards, animations } };
}

// ---- The preview ---------------------------------------------------------------------------

const BEAT_SEC = 2.6;
const TITLE_SEC = 2.8;
const WORD_SEC = 0.3;

// A line said in captions of up to four words, one word every WORD_SEC from `at` (seconds).
function captionsFor(say, at, rate, until) {
  const words = String(say || '').split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i += 4) {
    const chunk = words.slice(i, i + 4);
    const s = at + i * WORD_SEC;
    const e = i + 4 < words.length ? at + (i + 4) * WORD_SEC : until;
    if (s >= until - 0.2) break;
    out.push({ text: chunk.join(' '), auto: true, start: secondsToFrames(s, rate), duration: Math.max(1, secondsToFrames(e - s, rate)), words: chunk.map((w, k) => ({ w, a: +(k * WORD_SEC).toFixed(2) })) });
  }
  return out;
}

/**
 * A short timeline that plays the template with its sample: the headline hook, each point's
 * card, big words and icons, the animations and the ending. No video: the preview draws a
 * stand-in (or one of your videos) under it. Returns { timeline, totalSec, shots } where shots
 * are the seconds the picture cuts (wide and close in turn, like the edit).
 */
export function previewTimeline(t, rate = { num: 30, den: 1 }) {
  const F = (sec) => secondsToFrames(sec, rate);
  const caps = [];
  const fx = [];
  const shots = [0];
  const s = t.sample;
  caps.push({ role: 'title', text: s.title, start: 0, duration: F(TITLE_SEC) });
  caps.push(...captionsFor(s.hook, 0.25, rate, TITLE_SEC));
  if (t.start === 'countdown') fx.push({ addon: 'countdown', start: F(TITLE_SEC - 0.1), duration: F(1.6) });
  else if (t.start) fx.push({ addon: t.start, start: F(0.2), duration: F(TITLE_SEC - 0.3) });
  let at = TITLE_SEC + (t.start === 'countdown' ? 1.5 : 0);
  for (const b of s.beats) {
    shots.push(at);
    const end = at + BEAT_SEC;
    if (b.chip) {
      caps.push({ role: 'chapter', chip: b.chip, text: b.text, start: F(at), duration: F(BEAT_SEC - 0.15) });
      const addon = b.addon ?? (t.point || null);
      if (addon) {
        const a = addonById(addon);
        fx.push({ addon, start: F(at + 0.35), duration: F(BEAT_SEC - 0.5), ...(addon === 'confetti' ? {} : (a ? BESIDE_CARD : {})) });
      }
      caps.push(...captionsFor(b.say, at + 0.15, rate, end - 0.1));
    } else if (b.big) {
      const words = b.big.split(/\s+/).filter((w) => w !== '|');
      caps.push({ role: 'big', text: b.big, start: F(at), duration: F(BEAT_SEC - 0.15), words: words.map((w, k) => ({ w, a: +(0.15 + k * 0.32).toFixed(2) })) });
    } else if (b.icon) {
      caps.push({ role: 'icon', icon: b.icon, text: b.label, start: F(at + 0.2), duration: F(1.8) });
      caps.push(...captionsFor(b.say, at + 0.1, rate, end - 0.1));
    } else {
      caps.push(...captionsFor(b.say, at + 0.1, rate, end - 0.1));
    }
    at = end;
  }
  shots.push(at);
  caps.push({ role: 'cta', text: s.cta, start: F(at), duration: F(BEAT_SEC + 0.4) });
  if (t.end) fx.push({ addon: t.end, start: F(at + 0.15), duration: F(BEAT_SEC + 0.2) });
  if (s.endAddon) fx.push({ addon: s.endAddon, start: F(at + 0.6), duration: F(BEAT_SEC - 0.2) });
  at += BEAT_SEC + 0.4;
  const id = (p, i) => `${p}${i}`;
  const timeline = {
    projectId: `template:${t.id}`,
    tracks: [
      { id: 'main', type: 'main', clips: [] },
      { id: 'captions', type: 'captions', clips: caps.map((c, i) => ({ id: id('c', i), zoom: 1, ...c })) },
      { id: 'fx', type: 'fx', clips: fx.filter((c) => addonById(c.addon)).map((c, i) => ({ id: id('fx', i), title: addonById(c.addon).label, ...c })) },
    ],
  };
  return { timeline, totalSec: at, shots };
}

/** Seconds into the preview that show the template at its best (a point's card is up). */
export function posterSec(t, rate = { num: 30, den: 1 }) {
  const { timeline } = previewTimeline(t, rate);
  const card = timeline.tracks[1].clips.find((c) => c.role === 'chapter') || timeline.tracks[1].clips.find((c) => c.role === 'big');
  return card ? framesToSeconds(card.start, rate) + 1.1 : 1.2;
}
