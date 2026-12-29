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
    if (mk?.addon) beat.animation = mk.addon;
    else if (plain.some((w) => NO.test(w))) beat.animation = 'cross';
    else if (plain.slice(0, 2).some((w) => YES.test(w))) beat.animation = 'check';
    if (amount !== 'none' && want) {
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
