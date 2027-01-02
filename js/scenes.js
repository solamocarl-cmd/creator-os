// Full-screen pages between the talking, the way motion designers cut them into a talking
// video: a numbered list when you count things, a question page when you ask one, two bars
// when you say "most" or a percentage, a statement page for your strongest short line, and
// a page with a window onto you when you name the thing you're talking about. Drawn in the
// caption style's own palette (look-pro.js drawScene). Pure: no network, no model.

import { secondsToFrames, framesToSeconds } from './time.js';
import { wordWeight } from './words.js';
import { STACK_SMALL } from './look.js';

const LIST = /^(first(ly)?|second(ly)?|third(ly)?|fourth|fifth|next|finally|lastly|step|number|una|pangalawa|pangatlo|pang-apat|1\.?|2\.?|3\.?|4\.?|5\.?)$/i;
const NUMBERED = /^(one|two|three|four|five|1|2|3|4|5)[,.:]?$/i;
const ASK = /^(how|why|what|when|where|who|which|should|can|do|does|is|are|paano|bakit|ano|saan|kailan|sino|alin|dapat)$/i;
const MOST = /\b(most|only|few|majority|percent|half|everyone|nobody|karamihan|halos|lahat|kalahati)\b|\d+\s?%/i;
const TOPIC = /\b(gym|bench press|squats?|deadlifts?|push[- ]?ups?|pull[- ]?ups?|protein|cardio|workouts?|training|coach|diet|meal prep|sleep|journal(ing)?|habits?|routine|discipline|money|business|career|morning|mindset|focus|goals?|dreams?|family|relationships?)\b/i;
const plain = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}%'-]/gu, '');

/**
 * Lines of what is said: [{ words: [{ w, at, end }], at, end, text }] (pure). The words come
 * as { w, at, end } or as review.spokenWords gives them, { w, s, e } (seconds on the edit).
 */
export function spokenLines(heard) {
  const out = [];
  let cur = [];
  heard = (heard || [])
    .map((x) => ({ ...x, w: String(x.w ?? x.text ?? ''), at: Number(x.at ?? x.s), end: Number(x.end ?? x.e) }))
    .filter((x) => x.w.trim() && Number.isFinite(x.at) && Number.isFinite(x.end));
  const push = () => {
    if (cur.length) out.push({ words: cur, at: cur[0].at, end: cur[cur.length - 1].end, text: cur.map((x) => x.w).join(' ') });
    cur = [];
  };
  for (const x of heard || []) {
    const prev = cur[cur.length - 1];
    if (prev && (x.at - prev.end > 0.6 || cur.length >= 12)) push();
    cur.push(x);
    if (/[.!?]["”']?$/.test(x.w)) push();
  }
  push();
  return out;
}

/** Which page a line wants, or null: { scene, why }. */
export function sceneKindOf(line, { listOpen = false } = {}) {
  const ws = line.words.map((x) => plain(x.w));
  if (!ws.length) return null;
  if (LIST.test(ws[0]) || (listOpen && NUMBERED.test(ws[0]))) return { scene: 'list', why: `you count (“${line.words[0].w}”)` };
  if (/\?["”']?$/.test(line.text) || (ASK.test(ws[0]) && ws.length >= 4 && ws.length <= 12)) return { scene: 'question', why: 'you ask a question' };
  if (MOST.test(line.text) && ws.length <= 12) return { scene: 'chart', why: `you compare (“${line.text.match(MOST)[0]}”)` };
  const strong = line.words.filter((x) => wordWeight(x.w) >= 2.5).length;
  if (strong >= 1 && ws.length >= 3 && ws.length <= 8) return { scene: 'statement', why: 'a short, strong line' };
  if (TOPIC.test(line.text) && ws.length <= 12) return { scene: 'window', why: `you name it (“${line.text.match(TOPIC)[0]}”)` };
  return null;
}

const PRIORITY = { list: 5, question: 4, chart: 3, statement: 2, window: 1 };

/**
 * The words a page shows from a line (pure): a list item or a question whole; otherwise a
 * short phrase that stands on its own, about six words: a dangling word before the first
 * comma goes ("goes, you win, you're not that good" → "you win, you're not that good"), and
 * a long line keeps its strongest part ("you're not that good").
 */
export function pagePhrase(words, scene) {
  if (scene === 'list' || scene === 'question') return words;
  const clauses = [];
  let cur = [];
  for (const x of words) {
    cur.push(x);
    if (/[,;:.!?…—]["”']?$/.test(x.w)) {
      clauses.push(cur);
      cur = [];
    }
  }
  if (cur.length) clauses.push(cur);
  while (clauses.length > 1 && clauses[0].length <= 1) clauses.shift();
  const all = clauses.flat();
  if (all.length <= 6) return all;
  const weight = (c) => Math.max(...c.map((x) => wordWeight(x.w)));
  let best = clauses.filter((c) => c.length >= 2).sort((a, b) => weight(b) - weight(a) || clauses.indexOf(b) - clauses.indexOf(a))[0] || all;
  // A long clause: its end, which is where the point lands ("…you become along the way").
  if (best.length > 7) best = best.slice(-6);
  return best;
}

/**
 * The pages for a video from what is said: [{ scene, at, dur, words: [{ w, a, b, k }], text,
 * items, bars, why }], at most one every ~5 s, none in the first second or the last 1.5 s, none
 * back to back, at most a third of the video. Pure.
 */
export function scenesByRules(heard, { total = null, max = null } = {}) {
  const lines = spokenLines(heard);
  if (!lines.length) return [];
  const end = total ?? lines[lines.length - 1].end;
  const cand = [];
  let listOpen = false;
  const items = [];
  for (const l of lines) {
    const k = sceneKindOf(l, { listOpen });
    if (!k) continue;
    if (k.scene === 'list') listOpen = true;
    cand.push({ line: l, ...k, items: k.scene === 'list' ? [...items] : [] });
    if (k.scene === 'list') items.push(l.text.replace(/[.!?,]+$/, ''));
  }
  // Best first: lists (they are the structure), then questions, charts, statements, windows.
  cand.sort((a, b) => PRIORITY[b.scene] - PRIORITY[a.scene] || a.line.at - b.line.at);
  const cap = max ?? Math.max(1, Math.floor(end / 5));
  const picked = [];
  let used = 0;
  // Every word, in order: a page hides the captions while it is up, so it must show every word
  // said under it.
  const stream = lines.flatMap((l) => l.words);
  const pageLen = (ph) => Math.max(1.2, Math.min(3.5, ph[ph.length - 1].end - ph[0].at + 0.45));
  for (const c of cand) {
    if (picked.length >= cap) break;
    let phrase = pagePhrase(c.line.words, c.scene);
    if (!phrase.length) continue;
    const at = phrase[0].at - 0.05;
    let dur = pageLen(phrase);
    // The words said right after the phrase, while the page would still be up, join it (up to
    // 8 words, if they follow on); otherwise the page ends before them.
    const first = stream.indexOf(phrase[phrase.length - 1]) + 1;
    let j = first;
    let grown = phrase;
    while (j > 0 && j < stream.length && stream[j].at < at + pageLen(grown) - 0.05 && grown.length < 8 && stream[j].at - grown[grown.length - 1].end < 0.6) grown = [...grown, stream[j++]];
    // They join only as a whole clause ("…consistent? You just show up."), never cut mid-way.
    if (j > first && /[,;:.!?…—]["”']?$/.test(grown[grown.length - 1].w)) phrase = grown;
    else j = first;
    dur = pageLen(phrase);
    if (j > 0 && j < stream.length && stream[j].at < at + dur - 0.05) dur = stream[j].at - 0.05 - at;
    if (dur < 0.9) continue;
    if (at < 1 || at + dur > end - 1.5) continue;
    if (picked.some((p) => at < p.at + p.dur + 2.5 && p.at < at + dur + 2.5)) continue;
    if (used + dur > end / 3) continue;
    used += dur;
    const ws = phrase.filter((x) => x.at < at + dur - 0.2);
    // The key word is the point the line lands on: the strongest word of its last clause
    // ("you win, you're not that GOOD"), else of the whole line.
    let best = -1;
    let bestV = 2.4;
    let lastStart = 0;
    ws.forEach((x, i) => { if (i < ws.length - 1 && /[,;:—]["”']?$/.test(x.w)) lastStart = i + 1; });
    ws.forEach((x, i) => { const v = wordWeight(x.w); if (i >= lastStart && v > bestV) { best = i; bestV = v; } });
    // (A plain word can be the point too: the last word of the last clause that isn't small.)
    if (best < 0 && lastStart > 0) for (let i = ws.length - 1; i >= lastStart && best < 0; i--) if (!STACK_SMALL.test(plain(ws[i].w))) best = i;
    if (best < 0) ws.forEach((x, i) => { const v = wordWeight(x.w); if (v > bestV) { best = i; bestV = v; } });
    const pct = c.line.text.match(/(\d+)\s?%/);
    picked.push({
      scene: c.scene,
      at: Number(at.toFixed(3)),
      dur: Number(dur.toFixed(3)),
      text: ws.map((x) => x.w).join(' '),
      words: ws.map((x, i) => ({ w: x.w, a: Number(Math.max(0, x.at - at).toFixed(3)), b: Number(Math.max(0, x.end - at).toFixed(3)), ...(i === best ? { k: true } : {}) })),
      items: c.items.slice(-2),
      bars: c.scene === 'chart' ? (pct ? [Math.max(0.08, 1 - Number(pct[1]) / 100), Math.min(1, Number(pct[1]) / 100)] : [0.3, 0.9]) : null,
      why: c.why,
    });
  }
  return picked.sort((a, b) => a.at - b.at);
}

/** The timeline with the pages on the captions track (role 'scene'); earlier pages replaced. */
export function addScenes(timeline, heard, rate, opts = {}) {
  const tl = structuredClone(timeline);
  const caps = tl.tracks.find((t) => t.id === 'captions');
  if (!caps) return { timeline: tl, scenes: [] };
  const main = tl.tracks.find((t) => t.id === 'main')?.clips || [];
  const total = main.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  const scenes = scenesByRules(heard, { total: total ? framesToSeconds(total, rate) : null, ...opts });
  caps.clips = caps.clips.filter((c) => c.role !== 'scene');
  const F = (s) => secondsToFrames(s, rate);
  for (const s of scenes) {
    // (Never a page that would stop the edit: no time, no length or no words.)
    if (!Number.isFinite(s.at) || !(s.dur > 0) || !String(s.text || '').trim()) continue;
    caps.clips.push({
      id: `scene_${Math.random().toString(36).slice(2, 9)}`, role: 'scene', scene: s.scene, title: `Page: ${s.scene}`,
      start: F(s.at), duration: F(s.dur), text: s.text, words: s.words, kw: true, items: s.items, bars: s.bars,
      instruction: `Page designer: ${s.why}`, assetId: null, zoom: 1,
    });
  }
  caps.clips.sort((a, b) => a.start - b.start);
  return { timeline: tl, scenes };
}
