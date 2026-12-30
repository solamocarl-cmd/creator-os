// The free graphics designer: the app's own rules design an edit line by line, as much as the
// reference video does (ref-read.js / team.js spec), with no AI service. It writes the same
// plan as the paid designer (team.js DESIGN_SCHEMA), so the same checks put it on the edit
// (applyDesign): every word on screen is a word you said, in order, with room around it.
//
// What it listens for:
//   - a template's words at the start of a line ("Myth…", "Fact…", "Don't…", "Instead…",
//     "Number one…", in English or Tagalog): a card with that label, and its cross or tick;
//   - a number with its word ("3 sets", "10 minutes"): big words;
//   - a topic word (water, sleep, protein, money, goal…, and the Tagalog ones): its icon;
//   - "stop / never / huwag" and "do this / always / gawin": a cross or a tick;
//   - the strongest word of each line: highlighted.
// It never uses the same idea twice in a row, so two videos with different words look different.

import { TEMPLATES } from './templates.js';
import { PICTURE_PRESETS } from './picture.js';

const tok = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}'%-]/gu, '');
const STOP = new Set('a an the and or but so to of in on at for with is are was were be been it its this that these those i you he she we they my your our me us him her them do does did not no yes just very really can will would should could have has had if then than as by from up out about into over get got one ang ng sa na mga si ay at para ko mo ka ako ikaw siya kami tayo sila ito iyan iyon lang din rin po ba kasi pero kung yung nang pag'.split(' '));
const NUMBER = /^(\d+([.,]\d+)?%?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|fifty|hundred|isa|dalawa|tatlo|apat|lima|anim|pito|walo|siyam|sampu)$/i;
const EMPHASIS = /^(never|always|most|best|worst|only|every|biggest|secret|truth|mistake|huwag|wag|lagi|palagi|totoo|sikreto|pinaka\w*)$/i;
const NO = /^(stop|never|don'?t|dont|avoid|quit|huwag|wag|tigil|iwasan)$/i;
const YES = /^(instead|always|do|try|start|gawin|subukan|simulan|dapat)$/i;

// Topic words → icons (icons.js ids).
const TOPICS = [
  ['water', /^(water|hydrat\w*|drink\w*|tubig|uminom)$/i],
  ['moon', /^(sleep\w*|rest\w*|recover\w*|night|tulog|matulog|pahinga|gabi)$/i],
  ['dumbbell', /^(workout\w*|gym|lift\w*|train\w*|exercise\w*|squats?|push-?ups?|reps?|sets?|muscles?|ehersisyo|buhat)$/i],
  ['fire', /^(fat|burn\w*|calories?|cardio|sweat\w*|taba|pawis)$/i],
  ['clock', /^(minutes?|hours?|time|daily|everyday|routine|oras|araw-?araw|minuto)$/i],
  ['brain', /^(mind\w*|think\w*|brain|focus\w*|mental|isip|utak)$/i],
  ['money', /^(money|budget|save|saving|salary|pera|ipon|sweldo|gastos)$/i],
  ['target', /^(goals?|target|plan|discipline|consisten\w*|layunin|pangarap)$/i],
  ['heart', /^(love|heart|self|health\w*|care|mahal|puso|kalusugan)$/i],
  ['trophy', /^(win\w*|success\w*|results?|achieve\w*|champion|panalo|tagumpay)$/i],
  ['bulb', /^(tips?|idea|hack|trick|lesson|learn\w*|aral|tip)$/i],
  ['chart', /^(progress|growth|grow|improv\w*|better|level|asenso|lago)$/i],
  ['question', /^(why|how|what|bakit|paano|ano)$/i],
];

// Every template's spoken markers, as one list: "myth" → MYTH card with a cross, …
const MARKERS = (() => {
  const seen = new Map();
  for (const t of TEMPLATES) for (const m of t.markers || []) for (const w of String(m.words).split('|')) if (!seen.has(w)) seen.set(w, { chip: m.chip, addon: m.addon || '' });
  seen.set('number', { chip: '', addon: '' });
  return seen;
})();

const content = (w) => {
  const t = tok(w);
  return t.length > 2 && !STOP.has(t);
};

/** The strongest words of a line: numbers, emphasis words, topic words, then the longest. */
export function keyWordsOf(words, max = 2) {
  const ws = words.map((w) => String(w.w || w));
  const score = (w) => (NUMBER.test(tok(w)) ? 5 : EMPHASIS.test(tok(w)) ? 4 : TOPICS.some(([, re]) => re.test(tok(w))) ? 3 : content(w) ? 1 + tok(w).length / 20 : 0);
  return [...new Set(ws.filter((w) => score(w) > 1).sort((a, b) => score(b) - score(a)))].slice(0, max).map(tok);
}

// A card's words: what follows the marker, up to the end of the thought (2 to 6 words).
function cardText(ws, from) {
  const out = [];
  for (let i = from; i < ws.length && out.length < 6; i++) {
    const w = ws[i];
    if (!tok(w)) continue;
    if (out.length === 0 && /^(is|are|ay|na|number|one|two|three|isa|dalawa|tatlo|\d+)$/i.test(tok(w))) continue;
    out.push(w);
    if (/[.!?;:]$/.test(w)) break;
  }
  return out.length >= 2 ? out.join(' ') : '';
}

/**
 * The design for a cut. lines: [{ start, end, text, words }] (team.js editLines).
 * spec: what the reference has (graphics amount, cards, big words, icons); emotion: its feel;
 * template: the template picked (it has the cards then); seed: a number, so it varies.
 * Returns a design for team.js applyDesign.
 */
export function designByRules(lines, { spec = null, emotion = null, template = null, seed = 0 } = {}) {
  const g = spec?.graphics || {};
  const amount = g.amount || 'light';
  const cardsOk = !template && (spec ? !!g.chapterCards || amount === 'heavy' : true);
  const bigOk = spec ? !!g.bigWords || amount === 'heavy' : true;
  const iconsOk = spec ? !!g.icons || amount === 'heavy' : true;
  const feel = emotion || spec?.emotion || 'warm';
  // How often a line gets a graphic: every line, every other, every third.
  const every = amount === 'none' ? Infinity : amount === 'heavy' || feel === 'hype' ? 1 : feel === 'calm' ? 3 : 2;
  const beats = [];
  const usedIcons = new Set();
  let lastKind = '';
  let sinceGraphic = every;
  // Lines that open with a card's word: the line before stays free, so the card has room.
  const cardAt = (l) => {
    if (!cardsOk) return false;
    const ws = l.words.map((w) => String(w.w || ''));
    const m = MARKERS.get(tok(ws[0]));
    return !!(m?.chip && cardText(ws, 1));
  };
  lines.forEach((l, i) => {
    const ws = l.words.map((w) => String(w.w || ''));
    const plain = ws.map(tok);
    const beat = { line: i, keyWords: keyWordsOf(l.words), graphic: 'none', bigText: '', icon: '', cardChip: '', cardText: '', animation: '', why: '' };
    if (i === 0) {
      // The opening sits under the headline.
      beat.keyWords = beat.keyWords.slice(0, 1);
      beats.push(beat);
      return;
    }
    sinceGraphic++;
    const want = sinceGraphic >= every;
    // A template's words at the start: a card (if the reference has them) and its mark.
    const mk = MARKERS.get(plain[0]) || (plain[0] === 'number' ? MARKERS.get('number') : null);
    if (mk && mk.chip && cardsOk) {
      const text = cardText(ws, 1);
      if (text) {
        Object.assign(beat, { graphic: 'card', cardChip: mk.chip, cardText: text, animation: mk.addon, why: `you said “${ws[0]}”` });
        sinceGraphic = 0;
        lastKind = 'card';
        beats.push(beat);
        return;
      }
    }
    // A reference with no graphics gets none: no stickers either.
    if (amount === 'none') {
      beats.push(beat);
      return;
    }
    if (mk?.addon) beat.animation = mk.addon;
    else if (plain.some((w) => NO.test(w))) beat.animation = 'cross';
    else if (plain.slice(0, 2).some((w) => YES.test(w))) beat.animation = 'check';
    if (amount !== 'none' && want && !(lines[i + 1] && cardAt(lines[i + 1]))) {
      // A number and its word: big words.
      const n = plain.findIndex((w, k) => NUMBER.test(w) && plain[k + 1] && content(ws[k + 1]));
      const topic = plain.map((w) => TOPICS.find(([, re]) => re.test(w))?.[0]).find((id) => id && !usedIcons.has(id));
      if (bigOk && n >= 0 && lastKind !== 'big') {
        const two = ws.slice(n, n + Math.min(3, ws.length - n)).filter((w, k) => k < 2 || content(w));
        Object.assign(beat, { graphic: 'big', bigText: `${two[0]} | ${two.slice(1).join(' ')}`, why: 'a number' });
      } else if (iconsOk && topic && lastKind !== 'icon') {
        const word = ws[plain.findIndex((w) => TOPICS.find(([id, re]) => id === topic && re.test(w)))];
        Object.assign(beat, { graphic: 'icon', icon: topic, keyWords: [tok(word), ...beat.keyWords.filter((k) => k !== tok(word))].slice(0, 2), why: `about ${topic}` });
        usedIcons.add(topic);
      } else if (bigOk && lastKind !== 'big' && amount === 'heavy') {
        // The line's strongest two words, in the order said.
        const k = beat.keyWords;
        const at = k.length ? plain.indexOf(k[0]) : -1;
        if (at >= 0 && at + 1 < ws.length) Object.assign(beat, { graphic: 'big', bigText: `${ws[at]} | ${ws[at + 1]}`, why: 'the key phrase' });
      }
      if (beat.graphic !== 'none') {
        sinceGraphic = 0;
        lastKind = beat.graphic;
      }
    }
    beats.push(beat);
  });
  // The end: ask for the follow, and a little celebration on a high-energy video.
  const last = beats[beats.length - 1];
  if (last && last.line > 0 && !last.animation && amount !== 'none' && !template) last.animation = 'follow';
  if (feel === 'hype' && beats.length > 3) {
    const win = beats.find((b) => b.line > 0 && !b.animation && lines[b.line].words.some((w) => /^(win\w*|results?|done|panalo|tagumpay|success\w*)$/i.test(tok(w.w))));
    if (win) win.animation = 'confetti';
  }
  return {
    headline: '',
    look: {},
    beats,
    notes: `Designed by the app's rules${spec ? ', as much as the reference has' : ''} (${amount}, ${feel}).`,
  };
}

/**
 * Transitions on the cuts, as often as the reference has them: a white flash (0.3 s) or a dip
 * to black (0.5 s), centred on the cut, as Animations clips. Cuts closer than a second apart
 * are skipped so it doesn't strobe. Returns a new timeline.
 */
export function addTransitions(timeline, { kind, share = 0.5 } = {}, rate) {
  if (kind !== 'flash' && kind !== 'dip') return timeline;
  const tl = structuredClone(timeline);
  const sec = (f) => (f * rate.den) / rate.num;
  const frames = (s) => Math.round((s * rate.num) / rate.den);
  let fx = tl.tracks.find((t) => t.id === 'fx');
  if (!fx) tl.tracks.push((fx = { id: 'fx', type: 'fx', clips: [] }));
  fx.clips = fx.clips.filter((c) => !c.transition);
  const main = [...(tl.tracks.find((t) => t.id === 'main')?.clips || [])].sort((a, b) => a.start - b.start);
  const total = Math.max(0, ...main.map((c) => c.start + c.duration));
  const dur = frames(kind === 'dip' ? 0.5 : 0.3);
  const every = Math.max(1, Math.round(1 / Math.max(0.1, Math.min(1, share))));
  let n = 0;
  let last = -Infinity;
  for (const c of main.slice(1)) {
    const at = c.start;
    if (sec(at) < 1 || sec(total - at) < 1 || sec(at) - last < 1) continue;
    if (n++ % every) continue;
    fx.clips.push({ id: `tr_${at}`, title: kind === 'dip' ? 'Dip to black' : 'White flash', transition: kind, start: Math.max(0, at - Math.floor(dur / 2)), duration: dur, text: '', zoom: 1, assetId: null });
    last = sec(at);
  }
  return tl;
}

// ---- Make it mine ---------------------------------------------------------------------------

/**
 * A copied style in your brand: the reference's pace, layout, graphics, camera and sound, with
 * your caption face, colour, font and @handle. brand: your saved look (My style), or null.
 */
export function keepMyBrand(style, brand) {
  if (!brand) return style;
  const s = structuredClone(style);
  const L = s.recipe.look;
  // On a designer look its type and colour are the look: only your @handle comes along.
  if (s.designer) {
    if (brand.handle) L.handle = brand.handle;
    s.brand = true;
    return s;
  }
  for (const k of ['captionStyle', 'accent', 'handle', 'captionFont', 'face', 'ink', 'emojis']) if (brand[k] !== undefined && brand[k] !== null && brand[k] !== '') L[k] = brand[k];
  s.brand = true;
  s.what = `${s.what} In your brand: your caption look, colour${brand.handle ? ' and @handle' : ''}.`;
  return s;
}

const COLOURS = { yellow: '#FFD21F', dilaw: '#FFD21F', red: '#FF3B3B', pula: '#FF3B3B', green: '#3DDC84', berde: '#3DDC84', blue: '#3D8BFF', asul: '#3D8BFF', pink: '#FF4F9A', orange: '#FF8A1F', purple: '#9B5CFF', lila: '#9B5CFF', white: '#FFFFFF', puti: '#FFFFFF', volt: '#C6FF00' };
const MOOD_WORDS = [['upbeat', /\b(upbeat|hype|energetic|masaya)\b/], ['chill', /\b(chill|relax\w*|lofi|lo-fi)\b/], ['cinematic', /\b(cinematic|epic|dramatic music)\b/], ['tension', /\b(tension|intense|serious)\b/], ['gentle', /\b(gentle|soft music|calm music|piano)\b/], ['playful', /\b(playful|fun music|funny)\b/], ['bright', /\b(bright music|happy)\b/]];
const PICTURES = Object.fromEntries(PICTURE_PRESETS.map(([id, , v]) => [id, v]));

/**
 * Your wish for a copied style, in plain words (English, Tagalog or Taglish): "captions
 * bigger", "no music", "warmer", "more graphics", "faster", "yellow", "flash transitions",
 * "walang music", "mas malaki ang captions". Returns { style, did: [what changed] }.
 */
export function applyWish(style, wish, { pictures = PICTURES } = {}) {
  const s = structuredClone(style);
  const r = s.recipe;
  const L = r.look;
  const w = ` ${String(wish || '').toLowerCase()} `;
  const did = [];
  const has = (re) => re.test(w);
  const r2 = (x) => Math.round(x * 100) / 100;
  const no = '(no|without|walang|wala|huwag|ayaw|remove|tanggalin)';
  if (has(/\b(bigger|larger|mas malaki|lakihan|palakihin)\b/)) {
    L.captionSize = r2(Math.min(1.4, (L.captionSize || 1) + 0.15));
    did.push('bigger captions');
  } else if (has(/\b(smaller|mas maliit|liitan|paliitin)\b/)) {
    L.captionSize = r2(Math.max(0.7, (L.captionSize || 1) - 0.15));
    did.push('smaller captions');
  }
  if (has(/\b(captions?|text|subtitles?)\b.*\b(higher|up|top|itaas|taas)\b|\b(higher|itaas)\b/)) {
    L.captionY = r2(Math.max(-0.3, (L.captionY || 0) - 0.1));
    did.push('captions higher');
  } else if (has(/\b(captions?|text|subtitles?)\b.*\b(lower|down|bottom|ibaba|baba)\b|\b(lower|ibaba)\b/)) {
    L.captionY = r2(Math.min(0.15, (L.captionY || 0) + 0.1));
    did.push('captions lower');
  }
  if (has(/\bone word|word by word|isang salita\b/)) {
    L.captionStyle = 'word';
    did.push('one word at a time');
  }
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(music|musika|kanta)\\b`))) {
    r.music = false;
    did.push('no music');
  } else {
    const mood = MOOD_WORDS.find(([, re]) => re.test(w));
    if (mood && has(/\b(music|musika|kanta|song|beat)\b/)) {
      r.music = true;
      r.mood = mood[0];
      did.push(`${mood[0]} music`);
    }
  }
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(sound effects?|sfx|whoosh)\\b`))) {
    r.sfx = false;
    did.push('no sound effects');
  } else if (has(/\b(more|add|dagdag)\b[^.,]*\b(sound effects?|sfx|whoosh)\b/)) {
    r.sfx = true;
    did.push('sound effects');
  }
  const amount = s.spec?.graphics?.amount;
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(graphics|animations?|icons?|stickers?)\\b|\\bclean\\b`))) {
    r.graphics = false;
    if (s.spec?.graphics) s.spec.graphics.amount = 'none';
    did.push('no graphics');
  } else if (has(/\b(more|lots of|maraming|dagdag)\b[^.,]*\b(graphics|animations?|icons?|stickers?|text)\b/)) {
    delete r.graphics;
    r.bigWords = true;
    r.icons = true;
    s.spec = { ...(s.spec || {}), graphics: { ...(s.spec?.graphics || {}), amount: 'heavy', bigWords: true, icons: true } };
    did.push('more graphics');
  } else if (has(/\b(less|fewer|konti|kaunti)\b[^.,]*\b(graphics|animations?|icons?|stickers?)\b/) && amount) {
    s.spec.graphics.amount = amount === 'heavy' ? 'light' : 'none';
    did.push('fewer graphics');
  }
  if (has(/\b(faster|quicker|more cuts|bilis|mas mabilis)\b/)) {
    r.maxShotSec = r2(Math.max(1.2, (r.maxShotSec || 4) * 0.75));
    if (r.pauseSec !== null) r.pauseSec = r2(Math.max(0.25, (r.pauseSec ?? 0.4) * 0.75));
    if (r.punchSec) r.punchSec = r2(Math.max(1, r.punchSec * 0.8));
    did.push('faster');
  } else if (has(/\b(slower|calmer|fewer cuts|bagal|mas mabagal)\b/)) {
    r.maxShotSec = r2(Math.min(8, (r.maxShotSec || 4) * 1.35));
    if (r.punchSec) r.punchSec = r2(Math.min(5, r.punchSec * 1.3));
    did.push('slower');
  }
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(zooms?|punch[- ]?ins?)\\b`))) {
    r.punchSec = null;
    r.zoom = 1;
    did.push('no zoom-ins');
  } else if (has(/\b(more|add|dagdag)\b[^.,]*\b(zooms?|punch[- ]?ins?)\b/)) {
    r.zoom = r2(Math.min(1.3, Math.max(1.12, (r.zoom || 1) + 0.06)));
    r.punchSec = r.punchSec || 2.5;
    did.push('more zoom-ins');
  }
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(transitions?|flash(es)?)\\b`))) {
    r.transitions = null;
    did.push('plain cuts');
  } else if (has(/\b(flash|white flash)\b/)) {
    r.transitions = { kind: 'flash', share: 0.5 };
    did.push('flash transitions');
  } else if (has(/\b(dip|fade to black|black)\b[^.,]*\b(transitions?|cuts?)?\b/) && has(/\b(dip|fade)\b/)) {
    r.transitions = { kind: 'dip', share: 0.5 };
    did.push('dip-to-black transitions');
  }
  if (has(new RegExp(`\\b${no}\\b[^.,]*\\b(headline|title|pamagat)\\b`))) {
    L.titleLook = null;
    did.push('no headline');
  }
  const pic = has(/\b(black and white|b&w|grayscale)\b/) ? 'bw' : has(/\b(warmer|warm)\b/) ? 'warm' : has(/\b(cooler|cool|colder)\b/) ? 'cool' : has(/\b(moody|dark look)\b/) ? 'moody' : has(/\b(vivid|more colou?r|pop)\b/) ? 'pop' : null;
  if (pic && pictures[pic]) {
    L.picture = { ...pictures[pic] };
    did.push(pic === 'bw' ? 'black and white' : `${pic} picture`);
  }
  const hex = w.match(/#[0-9a-f]{6}\b/i)?.[0];
  const named = Object.keys(COLOURS).find((c) => new RegExp(`\\b${c}\\b`).test(pic === 'bw' ? w.replace(/black and white|b&w/g, '') : w));
  if (hex || named) {
    L.accent = (hex || COLOURS[named]).toUpperCase();
    did.push(`${hex || named} colour`);
  }
  if (did.length) {
    s.wish = String(wish).trim().slice(0, 200);
    s.what = `${s.what} Changed: ${did.join(', ')}.`;
  }
  return { style: s, did };
}
