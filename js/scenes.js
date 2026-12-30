// Full-screen pages between the talking, the way motion designers cut them into a talking
// video: a numbered list when you count things, a question page when you ask one, two bars
// when you say "most" or a percentage, a statement page for your strongest short line, and
// a page with a window onto you when you name the thing you're talking about. Drawn in the
// caption style's own palette (look-pro.js drawScene). Pure: no network, no model.

import { secondsToFrames, framesToSeconds } from './time.js';
import { wordWeight } from './words.js';

const LIST = /^(first(ly)?|second(ly)?|third(ly)?|fourth|fifth|next|finally|lastly|step|number|una|pangalawa|pangatlo|pang-apat|1\.?|2\.?|3\.?|4\.?|5\.?)$/i;
const NUMBERED = /^(one|two|three|four|five|1|2|3|4|5)[,.:]?$/i;
const ASK = /^(how|why|what|when|where|who|which|should|can|do|does|is|are|paano|bakit|ano|saan|kailan|sino|alin|dapat)$/i;
const MOST = /\b(most|only|few|majority|percent|half|everyone|nobody|karamihan|halos|lahat|kalahati)\b|\d+\s?%/i;
const TOPIC = /\b(gym|bench press|squats?|deadlifts?|push[- ]?ups?|pull[- ]?ups?|protein|cardio|workouts?|training|coach|diet|meal prep|sleep|journal(ing)?|habits?|routine|discipline|money|business|career|morning|mindset|focus|goals?|dreams?|family|relationships?)\b/i;
const plain = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}%'-]/gu, '');

/** Lines of what is said: [{ words: [{ w, at, end }], at, end, text }] (pure). */
export function spokenLines(heard) {
  const out = [];
  let cur = [];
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
  for (const c of cand) {
    if (picked.length >= cap) break;
    const at = c.line.at - 0.05;
    const dur = Math.max(1.2, Math.min(3.5, c.line.end - c.line.at + 0.45));
    if (at < 1 || at + dur > end - 1.5) continue;
    if (picked.some((p) => at < p.at + p.dur + 2.5 && p.at < at + dur + 2.5)) continue;
    if (used + dur > end / 3) continue;
    used += dur;
    const ws = c.line.words.filter((x) => x.at < at + dur - 0.2);
    let best = -1;
    let bestV = 2.4;
    ws.forEach((x, i) => { const v = wordWeight(x.w); if (v > bestV) { best = i; bestV = v; } });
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
    caps.clips.push({
      id: `scene_${Math.random().toString(36).slice(2, 9)}`, role: 'scene', scene: s.scene, title: `Page: ${s.scene}`,
      start: F(s.at), duration: F(s.dur), text: s.text, words: s.words, kw: true, items: s.items, bars: s.bars,
      instruction: `Page designer: ${s.why}`, assetId: null, zoom: 1,
    });
  }
  caps.clips.sort((a, b) => a.start - b.start);
  return { timeline: tl, scenes };
}
