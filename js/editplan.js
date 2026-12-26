// The cut list, made the way an editor makes it: in whole sentences, toward the video's goal.
// 1. Every sentence of the transcript is judged: retakes, stalls, greetings and sign-offs go;
//    the rest is scored for what it adds to this goal and this brief.
// 2. The opening: the line that works best as a hook for this goal, if it beats how the
//    recording already opens, and makes sense on its own.
// 3. Length: when the edit is longer than the target, the lines that add least go first,
//    whole, together with lines that lean on them. Never a cut in the middle of a sentence.
// 4. The ending: a spoken call to action goes last; the edit ends on a finished sentence.
// 5. Inside kept lines: stumbles at the start ("So, um,"), lone "um"s, stutters ("the the"),
//    phrases said twice, false starts the speaker corrects, filler phrases ("you know",
//    "I mean") and long pauses go, as long as what is left plays long enough not to flash.
//    A line that makes a point already made earlier in the video goes as a repeat.
//    Each cut sits in the gap between words, with a little air kept around the words so no
//    consonant is clipped, at the quietest moment of the gap when the sound level is known.
// Pure: words in, segments of source time out (Node tests).

import { sentences, cleanWords, findRedundantWords, topicWords, wantedWords } from './words.js';
import { hookScore } from './posts.js';
import { countCues, tokens, lineKind, leansOnPrevious, continuesSequence } from './goals.js';

const LONE_FILLER = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'uhm', 'hmm', 'mm']);
const LEAD_FILLER = new Set([...LONE_FILLER, 'so', 'okay', 'ok', 'well', 'like', 'basically', 'anyway', 'alright', 'right', 'now', 'ano', 'eh', 'ayun', 'ayon', 'parang', 'tapos', 'kasi']);
const bare = (w) => String(w).toLowerCase().replace(/[^a-z']/g, '');
const RECAP = /^\W*(like i said|as i said|like i mentioned|as i mentioned|again|so again|once again|remember)\b[,:]?/i;
const GREETING_WORDS = new Set(['welcome', 'back', 'channel', 'guys', 'everyone', 'everybody', 'video', 'today', 'hello', 'hey', 'kumusta', 'kamusta', 'magandang']);

// Breathing room kept before a word and after it (seconds), capped by the gap to the
// neighbouring word so a cut never takes part of another word.
export const LEAD_SEC = 0.12;
export const TAIL_SEC = 0.2;

const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

// Loudness of a stretch in dB from the measured levels, or null.
function loudness(m, a, b) {
  const lv = m?.levels;
  const step = m?.levelStepSec;
  if (!lv?.length || !step) return null;
  const i0 = Math.max(0, Math.floor(a / step));
  const i1 = Math.min(lv.length, Math.max(i0 + 1, Math.ceil(b / step)));
  let p = 0;
  for (let k = i0; k < i1; k++) p += 10 ** (lv[k] / 10);
  return 10 * Math.log10(p / (i1 - i0) || 1e-12);
}

// The quietest moment of the sound level in [lo, hi], or null without levels.
function quietIn(m, lo, hi) {
  const lv = m?.levels;
  const step = m?.levelStepSec;
  if (!lv?.length || !step || hi - lo < step) return null;
  let best = null;
  let bestDb = Infinity;
  for (let k = Math.ceil(lo / step); k * step <= hi; k++) {
    const db = lv[Math.max(0, Math.min(lv.length - 1, k))];
    if (db < bestDb - 0.5) {
      bestDb = db;
      best = k * step;
    }
  }
  return best;
}

/**
 * opts: {
 *   goal: GOALS entry or null, brief, action (what viewers should do), targetSec,
 *   minSilenceSec (pauses at least this long are cut), hookStrategy ('auto'|'loudest'|'start'),
 *   range: {start,end}|null, durationSec, measures: { levels, levelStepSec } | null,
 *   remove: [{start,end,reason,why}] (retakes, Claude's cuts), trims: [{start,end,text,why}],
 *   aiHook: {start,end,why}|null, loudest: {start,end}|null (the loudest stretch, measured),
 * }
 * Returns { lines, kept, dropped, hook, segments, estSec, trimmed, endsOn }.
 * segments: [{ start, end, lines: [index], isHook, words }] in the order they play.
 */
export function planCut(words, opts = {}) {
  const goal = opts.goal || null;
  const D = opts.durationSec || Infinity;
  const minSilence = opts.minSilenceSec ?? 0.6;
  const m = opts.measures || null;
  // Words timed past the end of the video (the speech model can invent some) are ignored.
  const all = cleanWords(words).filter((w) => w.s < D - 0.05).map((w) => (w.e > D ? { ...w, e: D } : w));
  let lines = sentences(all).map((s, i) => ({ ...s, i, kind: lineKind(s.text), leans: leansOnPrevious(s.text) }));
  if (opts.range) lines = lines.filter((s) => (s.start + s.end) / 2 >= opts.range.start && (s.start + s.end) / 2 <= opts.range.end);
  const dropped = [];
  const drop = (s, reason, why) => {
    s.drop = { reason, why };
    dropped.push({ i: s.i, start: s.start, end: s.end, text: s.text, reason, why });
  };

  // 1. Judge each line.
  for (const s of lines) {
    const r = (opts.remove || []).find((x) => overlap(x, s) > 0.5 * (s.end - s.start));
    if (r) {
      drop(s, r.reason || 'retake', r.why || 'Cut.');
      continue;
    }
    if (s.kind === 'stall') drop(s, 'stall', 'Thinking out loud or restarting; a viewer doesn\'t need it.');
    else if (!goal?.keepAll && s.kind === 'intro' && tokens(s.text).filter((t) => !GREETING_WORDS.has(t)).length <= 2) drop(s, 'intro', 'A greeting before the point. Viewers decide in the first seconds, so the video starts on substance.');
    else if (!goal?.keepAll && s.kind === 'outro') drop(s, 'outro', 'A sign-off. The video ends on its last point instead, which keeps people watching to the end.');
    else if (goal && !goal.keepAll && s.kind === 'announce') drop(s, 'intro', 'Announces the topic instead of getting into it. The video opens on the point itself.');
    else if (goal && !goal.keepAll && s.kind === 'aside') drop(s, 'aside', 'An aside, off the point of the video.');
  }
  const want = new Set([...tokens(opts.brief), ...tokens(opts.action)]);
  const live = () => lines.filter((s) => !s.drop);
  // A point made twice: a later line whose words are mostly those of an earlier kept line
  // ("The light matters most." … "Like I said, light is what matters most."). The first
  // time stays, unless the later one says it more fully.
  if (!goal?.keepAll && opts.repeats !== false) {
    const content = (s) => new Set(tokens(s.text.replace(RECAP, '')).map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t)));
    const kept = [];
    for (const s of live()) {
      const b = content(s);
      if (b.size >= 3 && s.kind !== 'cta') {
        const twin = kept.find((x) => {
          const shared = [...b].filter((t) => x.set.has(t)).length;
          // "Like I said…", "Again,…": the speaker says outright it is a repeat.
          const recap = RECAP.test(s.text);
          return shared / b.size >= (recap ? 0.5 : 0.7) && shared / x.set.size >= (recap ? 0.5 : 0.6);
        });
        if (twin) {
          const longer = b.size > twin.set.size + 1 && s.words.length > twin.line.words.length * 1.3;
          const [goes, stays] = longer && !twin.line.drop ? [twin.line, s] : [s, twin.line];
          drop(goes, 'repeat', `Makes the same point as “${stays.text.length > 60 ? `${stays.text.slice(0, 57)}…` : stays.text}” (${stays.start.toFixed(1)} s)${goes === twin.line ? ', which says it more fully' : ''}.`);
          if (goes === twin.line) {
            twin.line = s;
            twin.set = b;
          }
          continue;
        }
      }
      kept.push({ line: s, set: b });
    }
  }
  // What the video is about, from what is said: words the creator keeps coming back to.
  const topic = topicWords(all);
  const brief = wantedWords(opts.brief, opts.action);
  for (const s of live()) {
    const t = tokens(s.text);
    const n = s.words.length;
    const fill = s.words.filter((w) => LONE_FILLER.has(bare(w.w))).length;
    let v = 0;
    const why = [];
    const rel = t.filter((x) => want.has(x)).length;
    if (rel) {
      v += Math.min(4, rel * 1.5);
      why.push('on the topic of the brief');
    }
    // On the topic the recording keeps coming back to (when no brief says what it is).
    const stems = t.map((x) => (x.length > 3 && x.endsWith('s') && !x.endsWith('ss') ? x.slice(0, -1) : x));
    const onTopic = stems.filter((x) => (topic.get(x) || 0) >= 2 && !brief.has(x)).length;
    if (onTopic) {
      v += Math.min(1.5, onTopic * 0.5);
      if (!rel) why.push('on the topic you keep coming back to');
    } else if (!rel && !(goal && countCues(goal.cues, s.text)) && lines.length > 6) {
      v -= 0.5;
      why.push('off the main topic');
    }
    const cue = goal ? countCues(goal.cues, s.text) : 0;
    if (cue) {
      v += Math.min(3, cue);
      why.push(`carries the ${goal.label.toLowerCase()}`);
    }
    v += Math.max(0, hookScore(s.text)) * 0.5;
    v += Math.min(2, t.length / 4);
    if (n < 3) v -= 2;
    if (fill / Math.max(1, n) > 0.2) {
      v -= 1.5;
      why.push('hesitant');
    }
    if (s.kind === 'aside') {
      v -= 2.5;
      why.push('an aside');
    }
    if (s.kind === 'intro') v -= 1;
    s.value = v;
    s.why = why;
  }
  const kept0 = live();
  if (kept0.length) {
    kept0[0].value += 1; // sets up what follows
    kept0[kept0.length - 1].value += 1; // the conclusion
  }

  // 2. The opening.
  let hook = null;
  const body = live();
  const ai = opts.aiHook ? body.find((s) => overlap(opts.aiHook, s) > 0.5 * (s.end - s.start)) : null;
  if (ai) {
    hook = { line: ai, why: opts.aiHook.why || 'Claude picked it.', ai: true };
  } else if (!goal?.noHook && opts.hookStrategy !== 'start' && body.length > 2) {
    const levels = body.map((s) => loudness(m, s.start, s.end));
    const known = levels.filter((x) => x !== null);
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
    const score = (s, k) => {
      let sc = hookScore(s.text) + (goal ? Math.min(3, countCues(goal.hookCues, s.text) * 1.5) : 0);
      if (avg !== null && levels[k] !== null) sc += Math.max(-1, Math.min(2, (levels[k] - avg) / 3)) * (opts.hookStrategy === 'loudest' ? 2 : 1);
      if (s.words.some((w) => want.has(bare(w.w)))) sc += 1;
      if (isLoudest(s)) sc += opts.hookStrategy === 'loudest' ? 2 : 1;
      return sc;
    };
    const L = opts.loudest;
    const isLoudest = (s) => !!L && L.start + 0.5 >= s.start - 0.05 && L.start + 0.5 <= s.end + 0.3;
    const opener = body[0];
    const openerScore = score(opener, 0);
    let best = null;
    const lastBody = [...body].reverse().find((s) => s.kind !== 'cta');
    body.forEach((s, k) => {
      const len = s.end - s.start;
      if (k === 0 || s.leans || continuesSequence(s.text) || s.kind !== 'body' || len < 1.2 || len > 8 || s.words.length < 4) return;
      // A story or a joke doesn't give its ending away at the start.
      if (s === lastBody && goal && ['story', 'entertain'].includes(goal.id)) return;
      // Lines that lean on it move with it ("…forgot the tent. And then it rained."), so none dangles.
      const followers = [];
      for (let j = k + 1; j < body.length && body[j].leans; j++) followers.push(body[j]);
      const all = followers.length ? body[k + followers.length].end - s.start : len;
      if (all > 10) return;
      const sc = score(s, k);
      if (!best || sc > best.sc) best = { s, sc, followers };
    });
    if (best && best.sc >= openerScore + 2) {
      const reasons = [];
      if (goal && countCues(goal.hookCues, best.s.text)) reasons.push(`it is the kind of line a ${goal.label.toLowerCase()} video should open on`);
      if (hookScore(best.s.text) >= 3) reasons.push('it promises something or asks a question');
      if (isLoudest(best.s)) reasons.push('it is the loudest sentence, said with the most energy');
      const k = body.indexOf(best.s);
      if (avg !== null && levels[k] !== null && levels[k] - avg > 1.5) reasons.push(`it is said with the most energy (${(levels[k] - avg).toFixed(1)} dB above your average)`);
      hook = { line: best.s, followers: best.followers, why: `Opens on this line because ${reasons.join(', and ') || 'it is the strongest line'}; the recording's own first line (“${opener.text}”) is a weaker start.` };
    }
  }
  if (hook) {
    hook.line.isHook = true;
    hook.followers = hook.followers || [];
    for (const f of hook.followers) f.isHook = true;
  }

  // 3. Length. Lines are dropped whole, weakest first, with the lines that lean on them.
  const target = opts.targetSec || Infinity;
  const said = (s) => {
    // Time the line takes once its long pauses are cut.
    let t = 0;
    for (let k = 0; k < s.words.length; k++) {
      t += s.words[k].e - s.words[k].s;
      if (k) t += Math.min(s.words[k].s - s.words[k - 1].e, minSilence > 0 ? 0.25 : Infinity);
    }
    return t + LEAD_SEC + TAIL_SEC;
  };
  const isCta = (s) => s.kind === 'cta';
  const est = () => live().reduce((a, s) => a + said(s), 0);
  let trimmed = 0;
  if (!goal?.keepAll && est() > target * 1.08) {
    const protectedLine = (s) => s.isHook || isCta(s);
    for (let guard = 0; guard < lines.length && est() > target * 1.08; guard++) {
      const cand = live();
      // A unit: a line plus the following lines that lean on it.
      const units = [];
      for (let k = 0; k < cand.length; k++) {
        const u = [cand[k]];
        for (let j = k + 1; j < cand.length && cand[j].leans && !cand[j].isHook; j++) u.push(cand[j]);
        if (u.some(protectedLine)) continue;
        // The last line ends the video: it goes only if there is nothing else to drop.
        const last = cand[cand.length - 1];
        const avg = u.reduce((a, s) => a + s.value, 0) / u.length + (u.includes(last) ? 3 : 0);
        units.push({ u, avg });
      }
      if (!units.length) break;
      // Weakest first; between equals, the one that brings the length closest to target.
      const over = est() - target;
      units.sort((a, b) => a.avg - b.avg || Math.abs(over - a.u.reduce((x, s) => x + said(s), 0)) - Math.abs(over - b.u.reduce((x, s) => x + said(s), 0)));
      for (const s of units[0].u) {
        drop(s, 'length', `Left out to fit ${Math.round(target)} s: it adds the least${s.why?.length ? ` (${s.why.join(', ')})` : ''}${s.kind === 'aside' ? '' : ' of what was said'}.`);
        trimmed++;
      }
    }
  }

  // 4. Order: the hook first, then the rest as recorded, a spoken call to action last.
  const keep = live();
  const ordered = [];
  if (hook) ordered.push(hook.line, ...hook.followers.filter((f) => !f.drop));
  const rest = keep.filter((s) => !s.isHook);
  const ctas = goal?.ctaLast ? rest.filter(isCta) : [];
  ordered.push(...rest.filter((s) => !ctas.includes(s)), ...ctas);

  // 5. Words inside the kept lines.
  const cutWords = [];
  const trims = (opts.trims || []).filter((t) => t.end > t.start);
  const wordsOf = (s) => {
    let ws = s.words.filter((w) => !trims.some((t) => w.s >= t.start - 0.02 && w.e <= t.end + 0.02));
    // A stumble at the start ("So, um, basically…").
    let k = 0;
    // ("Like I said" is a phrase, left to the filler check below.)
    while (k < ws.length - 3 && k < 3 && LEAD_FILLER.has(bare(ws[k].w)) && !(bare(ws[k].w) === 'like' && /^(i|we)$/.test(bare(ws[k + 1].w)))) k++;
    if (k) cutWords.push({ start: ws[0].s, end: ws[k - 1].e, text: ws.slice(0, k).map((w) => w.w).join(' '), why: 'A stumble at the start of the line.' });
    ws = ws.slice(k);
    // Lone "um"/"uh".
    ws = ws.filter((w) => {
      if (!LONE_FILLER.has(bare(w.w))) return true;
      cutWords.push({ start: w.s, end: w.e, text: w.w, why: 'A hesitation.' });
      return false;
    });
    if (opts.tighten === false) return ws;
    // Stutters, phrases said twice, false starts, filler phrases. What stays between two cuts
    // must play long enough to read as speech, not a flash: else that cut is skipped.
    const MIN_RUN = 0.45;
    const cuts = findRedundantWords(ws);
    const gone = new Set();
    let lastKeptStart = 0; // index where the current kept run begins
    for (const c of cuts) {
      const runSec = c.from > lastKeptStart ? ws[c.from - 1].e - ws[lastKeptStart].s : Infinity;
      const isFirst = c.from === 0 || lastKeptStart === c.from;
      if (!isFirst && runSec < MIN_RUN && gone.size) continue;
      if (c.to >= ws.length && c.from === 0) continue; // never the whole line
      for (let k = c.from; k < c.to; k++) gone.add(k);
      cutWords.push({ start: ws[c.from].s, end: ws[c.to - 1].e, text: c.text, why: c.why, kind: c.kind });
      lastKeptStart = c.to;
    }
    return gone.size ? ws.filter((_, k) => !gone.has(k)) : ws;
  };

  // 6. Segments of continuous source time, with handles inside the gaps between words.
  // Position of a word in the recording (lines hold copies of the words, so by time and text).
  const key = (w) => `${w.s}|${w.w}`;
  const pos = new Map(all.map((w, k) => [key(w), k]));
  const idx = { get: (w) => pos.get(key(w)) };
  const before = (w) => {
    const k = idx.get(w);
    return k > 0 ? all[k - 1].e : (opts.range ? Math.max(0, opts.range.start - 1) : 0);
  };
  const after = (w) => {
    const k = idx.get(w);
    return k < all.length - 1 ? all[k + 1].s : Math.min(D, opts.range ? opts.range.end + 1 : D);
  };
  const startAt = (w) => {
    const room = Math.max(0, w.s - before(w));
    const lo = w.s - Math.min(LEAD_SEC, room / 2);
    return Math.max(0, quietIn(m, lo, w.s - 0.02) ?? lo);
  };
  const endAt = (w) => {
    const room = Math.max(0, after(w) - w.e);
    const hi = w.e + Math.min(TAIL_SEC, room / 2);
    // The quietest moment after the word's end: the sound often runs past Whisper's end time.
    return Math.min(D, quietIn(m, w.e + Math.min(0.08, room / 3), hi) ?? hi);
  };
  const segments = [];
  for (const s of ordered) {
    const ws = wordsOf(s);
    if (!ws.length) continue;
    let run = [ws[0]];
    const flush = () => {
      const seg = { start: startAt(run[0]), end: endAt(run[run.length - 1]), lines: [s.i], isHook: !!s.isHook, words: run };
      const prev = segments[segments.length - 1];
      // Joins the previous segment when it continues it in the recording.
      if (prev && prev.isHook === seg.isHook && Math.abs(seg.start - prev.end) < 0.06 + 1e-9 && idx.get(run[0]) === idx.get(prev.words[prev.words.length - 1]) + 1) {
        prev.end = seg.end;
        prev.words.push(...run);
        if (!prev.lines.includes(s.i)) prev.lines.push(s.i);
      } else segments.push(seg);
    };
    for (let k = 1; k < ws.length; k++) {
      const gap = ws[k].s - ws[k - 1].e;
      const contiguous = idx.get(ws[k]) === idx.get(ws[k - 1]) + 1;
      if (!contiguous || (minSilence > 0 && gap >= minSilence)) {
        flush();
        run = [ws[k]];
      } else run.push(ws[k]);
    }
    flush();
  }
  // Lines that follow each other in the recording join up when only a short pause separates
  // them (it stays: a natural breath between sentences).
  for (let k = segments.length - 1; k > 0; k--) {
    const a = segments[k - 1];
    const b = segments[k];
    const wa = a.words[a.words.length - 1];
    const wb = b.words[0];
    if (a.isHook === b.isHook && idx.get(wb) === idx.get(wa) + 1 && wb.s - wa.e < Math.max(0.05, minSilence)) {
      a.end = b.end;
      a.words.push(...b.words);
      a.lines.push(...b.lines.filter((x) => !a.lines.includes(x)));
      segments.splice(k, 1);
    }
  }
  const estSec = segments.reduce((a, s) => a + (s.end - s.start), 0);
  const last = ordered[ordered.length - 1];
  return {
    lines,
    kept: ordered.map((s) => ({ i: s.i, start: s.start, end: s.end, text: s.text, kind: s.kind, isHook: !!s.isHook })),
    dropped,
    hook: hook ? (() => {
      const hs = [hook.line, ...hook.followers.filter((f) => !f.drop)];
      return { i: hook.line.i, start: hook.line.start, end: hs[hs.length - 1].end, text: hs.map((x) => x.text).join(' '), why: hook.why, ai: !!hook.ai };
    })() : null,
    segments,
    cutWords,
    estSec,
    trimmed,
    endsOn: last ? { text: last.text, kind: last.kind } : null,
  };
}
