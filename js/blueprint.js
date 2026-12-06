// Blueprint generator. Every suggestion comes from measured facts (audio levels, word
// timings, footage similarity scores), the user's Editing DNA, the creative direction,
// and optional AI picks passed in by the caller, each with its reason. Pure functions.

import { secondsToFrames, framesToSeconds, formatSeconds } from './time.js';
import { sourceDuration, newTimeline, rippleMain, getTrack, sortTrack } from './timeline.js';
import { cleanWords, pausesFromWords, sentenceAt, nearestGap, applyAutoCaptions, findRetakes } from './words.js';

export const DEFAULT_DNA = {
  targetLengthSec: 45,
  pacing: 'balanced',
  hookStrategy: 'loudest',
  hookSeconds: 3,
  trimSilence: true,
  minSilenceSec: 0.6,
  removeRetakes: true,
  punchIns: true,
  punchInZoom: 1.12,
  brollEverySec: 8,
  brollLengthSec: 2.5,
  titleCard: true,
  ctaText: '',
  musicBed: false,
  musicVolume: 0.25,
  aspect: '9:16',
};

export const PACING_SHOT_SEC = { fast: 2.5, balanced: 4, slow: 7 };

export const DIRECTIONS = [
  { id: 'match', label: 'Match the reference pacing', needsReference: true },
  { id: 'punchier', label: 'Punchier than the reference', needsReference: true },
  { id: 'calmer', label: 'Calmer than the reference', needsReference: true },
  { id: 'dna', label: 'Use my Editing DNA only', needsReference: false },
];

const STOP = new Set('the and for with that this from your you are was were have has into over under about video clip shot make more less very just like what when then than them they our out its not but can will'.split(' '));

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9À-ɏ]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

export function rankFootage(assets, brief) {
  const want = new Set(tokens(brief));
  return assets
    .map((a) => {
      const have = tokens([a.title, a.filename, a.description, ...(a.tags || [])].join(' '));
      let score = 0;
      for (const w of have) if (want.has(w)) score += 1;
      return { asset: a, score };
    })
    .sort((x, y) => y.score - x.score || String(x.asset.createdAt).localeCompare(String(y.asset.createdAt)));
}

// Shot length the plan aims for, and a sentence saying where it came from.
export function targetShotLength(direction, dna, refMeasures) {
  const dnaShot = PACING_SHOT_SEC[dna.pacing] || PACING_SHOT_SEC.balanced;
  const ref = refMeasures && refMeasures.avgShotSec > 0 ? refMeasures.avgShotSec : null;
  let sec = dnaShot;
  let why = `your Editing DNA pacing (“${dna.pacing}”, about ${dnaShot}s per shot)`;
  if (ref && direction === 'match') {
    sec = ref;
    why = `the reference's measured average shot of ${ref.toFixed(1)}s`;
  } else if (ref && direction === 'punchier') {
    sec = ref * 0.75;
    why = `25% shorter than the reference's measured ${ref.toFixed(1)}s average shot`;
  } else if (ref && direction === 'calmer') {
    sec = ref * 1.4;
    why = `40% longer than the reference's measured ${ref.toFixed(1)}s average shot`;
  }
  sec = Math.min(12, Math.max(1.2, sec));
  return { sec, why };
}

// Speech regions = whole source minus silences, with a little padding kept around speech.
export function speechRegions(durationSec, silences, minSilenceSec, pad = 0.1) {
  const regions = [];
  let cursor = 0;
  const sorted = [...(silences || [])].filter(([a, b]) => b - a >= minSilenceSec).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of sorted) {
    const cutFrom = Math.max(cursor, a + pad);
    const cutTo = Math.min(durationSec, b - pad);
    if (cutTo - cutFrom <= 0) continue;
    if (cutFrom - cursor > 0.3) regions.push({ start: cursor, end: cutFrom, after: [a, b] });
    cursor = cutTo;
  }
  if (durationSec - cursor > 0.3) regions.push({ start: cursor, end: durationSec, after: null });
  return regions;
}

function subtract(regions, cut) {
  const out = [];
  for (const r of regions) {
    if (cut.end <= r.start || cut.start >= r.end) {
      out.push(r);
      continue;
    }
    if (cut.start - r.start > 0.3) out.push({ ...r, end: cut.start });
    if (r.end - cut.end > 0.3) out.push({ ...r, start: cut.end });
  }
  return out;
}

// The quietest moment near sec, from the measured audio level (dB every `step` seconds).
// Quiet wins, but each second of distance costs 20 dB, so a cut doesn't wander far.
export function quietestPoint(levels, step, sec, lo, hi, reach = 1) {
  if (!levels?.length || !step) return sec;
  const from = Math.max(lo, sec - reach);
  const to = Math.min(hi, sec + reach);
  if (to <= from) return sec;
  let best = sec;
  let bestCost = Infinity;
  for (let k = Math.ceil(from / step); k * step <= to; k++) {
    // Average three windows (150 ms) so a single quiet sample inside a word doesn't win.
    const at = (j) => levels[Math.max(0, Math.min(levels.length - 1, j))];
    const db = (at(k - 1) + at(k) + at(k + 1)) / 3;
    const cost = db + Math.abs(k * step - sec) * 20;
    if (cost < bestCost) {
      bestCost = cost;
      best = k * step;
    }
  }
  return best;
}

// A cut between two words: the gap nearest sec, then the quietest moment inside that gap
// (Whisper's word edges can be off by a couple of hundred milliseconds).
function cutBetweenWords(words, sec, lo, hi, m) {
  const at = nearestGap(words, sec, lo, hi);
  if (!m?.levels?.length) return at;
  const w = cleanWords(words);
  const k = w.findIndex((x) => x.s >= at - 1e-6);
  if (k <= 0) return at;
  const a = Math.max(lo, w[k - 1].e - 0.05);
  const b = Math.min(hi, w[k].s + 0.05);
  return b > a ? quietestPoint(m.levels, m.levelStepSec, at, a, b, b - a) : at;
}

// The nearest measured pause edge to sec in a direction, within `within` seconds.
function pauseEdge(silences, sec, dir, within) {
  let best = null;
  for (const [a, b] of silences || []) {
    const edge = dir < 0 ? b : a; // looking back: where a pause ends; forward: where one starts
    const d = (edge - sec) * dir;
    if (d >= -0.05 && d <= within && (best === null || Math.abs(edge - sec) < Math.abs(best - sec))) best = edge;
  }
  return best;
}

/**
 * input = {
 *   project: { rate, aspect },
 *   source: asset { id, durationSec, rate, title },
 *   sourceMeasures: { silences: [[a,b]], loudest: {start,end} | null, hasAudio } | null,
 *   refMeasures: { avgShotSec, cutsPerMin, ... } | null,
 *   dna, direction, brief,
 *   broll: asset[], music: asset[],
 * }
 * returns suggestion objects without ids/blueprintId.
 */
export function generateSuggestions(input) {
  const { project, source, sourceMeasures, refMeasures, direction, brief } = input;
  const dna = { ...DEFAULT_DNA, ...(input.dna || {}) };
  const pRate = project.rate;
  const aRate = source.rate;
  const D = source.durationSec;
  const out = [];
  const push = (s) => out.push({ status: 'pending', zoom: 1, volume: 1, text: '', evidence: [], ...s });

  const words = input.transcript?.length ? cleanWords(input.transcript) : null;

  // 1. Usable regions
  let regions;
  let silenceNote = '';
  if (dna.trimSilence && words) {
    const pauses = pausesFromWords(words, D, 0.3);
    regions = speechRegions(D, pauses, dna.minSilenceSec, 0.08);
    const removed = pauses.filter(([a, b]) => b - a >= dna.minSilenceSec);
    silenceNote = `${removed.length} pause${removed.length === 1 ? '' : 's'} of ${dna.minSilenceSec}s or longer removed, timed from the transcript`;
  } else if (dna.trimSilence && sourceMeasures?.hasAudio && sourceMeasures.silences?.length) {
    regions = speechRegions(D, sourceMeasures.silences, dna.minSilenceSec);
    const removed = sourceMeasures.silences.filter(([a, b]) => b - a >= dna.minSilenceSec);
    silenceNote = `${removed.length} pause${removed.length === 1 ? '' : 's'} of ${dna.minSilenceSec}s or longer removed`;
  } else {
    regions = [{ start: 0, end: D, after: null }];
  }
  if (!regions.length) regions = [{ start: 0, end: D, after: null }];
  // Only part of the recording (one of several shorts made from it).
  const range = input.range && input.range.end > input.range.start ? { start: Math.max(0, input.range.start), end: Math.min(D, input.range.end) } : null;
  if (range) {
    regions = regions.map((r) => ({ ...r, start: Math.max(r.start, range.start), end: Math.min(r.end, range.end) })).filter((r) => r.end - r.start > 0.3);
    if (!regions.length) regions = [{ start: range.start, end: range.end, after: null }];
  }
  const inRange = (x) => !range || (x.start >= range.start - 0.05 && x.end <= range.end + 0.05);
  const aiCuts = (input.aiCuts || []).filter((c) => c.end > c.start);
  for (const c of aiCuts) regions = subtract(regions, { start: Math.max(0, c.start - 0.05), end: Math.min(D, c.end + 0.05) });
  // Retakes and filler-only lines (from the transcript), unless Claude already cut them.
  const retakes = dna.removeRetakes && words
    ? findRetakes(words).filter((r) => !aiCuts.some((c) => c.start < r.end && c.end > r.start))
    : [];
  for (const c of retakes) regions = subtract(regions, { start: Math.max(0, c.start - 0.05), end: Math.min(D, c.end + 0.05) });
  // Words Claude trimmed inside kept sentences (stumbles, false starts).
  const aiTrims = (input.aiTrims || []).filter((t) => t.end > t.start);
  for (const t of aiTrims) regions = subtract(regions, { start: Math.max(0, t.start - 0.02), end: Math.min(D, t.end + 0.02) });
  const aiEmphasis = (input.aiEmphasis || []).filter((e) => e.end > e.start);

  // 2. Hook
  const hookSec = Math.min(dna.hookSeconds, D);
  let hook = null;
  const aiHook = input.aiHook && input.aiHook.end > input.aiHook.start ? input.aiHook : null;
  if (aiHook && aiHook.start > (range ? range.start + 0.5 : 0.5) && inRange(aiHook)) {
    hook = { start: Math.max(0, aiHook.start - 0.05), end: Math.min(D, aiHook.end + 0.1), text: aiHook.text, why: aiHook.why, ai: true };
  } else if (dna.hookStrategy === 'loudest' && !range && sourceMeasures?.loudest && sourceMeasures.loudest.start > hookSec) {
    const s = sourceMeasures.loudest.start;
    const line = words ? sentenceAt(words, s + 0.5) : null;
    if (line && line.start > 0.5 && line.end - line.start <= Math.max(hookSec * 2, 6)) {
      hook = { start: Math.max(0, line.start - 0.05), end: Math.min(D, line.end + 0.1), text: line.text };
    } else {
      // No transcript: start where a pause ends and stop where one starts, so the hook
      // doesn't begin or end mid-word. Failing that, at the quietest moment nearby.
      const m = sourceMeasures;
      const from = pauseEdge(m.silences, s, -1, 1.5) ?? quietestPoint(m.levels, m.levelStepSec, s, 0, D);
      const want = from + hookSec;
      const to = pauseEdge(m.silences, want, 1, 1.5) ?? quietestPoint(m.levels, m.levelStepSec, want, from + 1, D);
      hook = { start: Math.max(0, from), end: Math.min(D, Math.max(from + 1, to)), snapped: true };
    }
  }

  if (hook) regions = subtract(regions, hook);

  // 3. Fit to target length
  const span = range ? range.end - range.start : D;
  const target = Math.min(dna.targetLengthSec || span, span);
  const chosen = [];
  let total = 0;
  if (hook) {
    chosen.push({ ...hook, isHook: true });
    total += hook.end - hook.start;
  }
  for (const r of regions) {
    if (total >= target - 0.05) break;
    const len = r.end - r.start;
    const take = Math.min(len, target - total);
    if (take < 0.3) break;
    chosen.push({ ...r, end: r.start + take, trimmed: take < len - 0.01 });
    total += take;
  }

  // 4. Split into shots
  const shot = targetShotLength(direction, dna, refMeasures);
  let cursor = 0;
  let order = 0;
  const placed = []; // { a, b, start } source seconds -> timeline frame, for B-roll timing
  for (const seg of chosen) {
    const len = seg.end - seg.start;
    const pieces = seg.isHook || len < shot.sec * 1.5 ? 1 : Math.max(1, Math.round(len / shot.sec));
    // Cut points sit in the gap between words when there is a transcript.
    const bounds = [seg.start];
    for (let i = 1; i < pieces; i++) {
      const raw = seg.start + (len * i) / pieces;
      const lo = bounds[i - 1] + 0.5;
      const hi = seg.end - 0.5;
      // Between words when there's a transcript; otherwise at the quietest moment nearby.
      bounds.push(words ? cutBetweenWords(words, raw, lo, hi, sourceMeasures) : quietestPoint(sourceMeasures?.levels, sourceMeasures?.levelStepSec, raw, lo, hi));
    }
    bounds.push(seg.end);
    for (let i = 0; i < pieces; i++) {
      const a = bounds[i];
      const b = bounds[i + 1];
      const srcIn = secondsToFrames(a, aRate);
      const srcOut = Math.max(srcIn + 1, secondsToFrames(b, aRate));
      const duration = sourceDuration(srcIn, srcOut, aRate, pRate);
      // Punch in where Claude marked a key line; otherwise on alternate shots to hide jump cuts.
      const emph = dna.punchIns ? aiEmphasis.find((e) => a < e.end - 0.1 && b > e.start + 0.1) : null;
      const punch = emph ? !seg.isHook : !aiEmphasis.length && dna.punchIns && pieces > 1 && i % 2 === 1;
      const why = [];
      if (seg.isHook && seg.ai) {
        why.push(`Claude picked this line as the hook: “${seg.text}” (${formatSeconds(a)}–${formatSeconds(b)}). ${seg.why || ''}`.trim());
      } else if (seg.isHook && seg.text) {
        why.push(`Opens on the loudest sentence: “${seg.text}” (${formatSeconds(a)}–${formatSeconds(b)}). Check that it makes sense out of context.`);
      } else if (seg.isHook) {
        why.push(`Opens on the loudest stretch of the recording (${formatSeconds(a)}–${formatSeconds(b)}), which often carries the strongest line${seg.snapped ? ', starting and ending on pauses' : ''}. Check that it makes sense out of context.`);
      } else {
        if (pieces > 1) why.push(`Split into ${pieces} shots of about ${(len / pieces).toFixed(1)}s to follow ${shot.why}${words ? ', cutting between words' : sourceMeasures?.levels?.length ? ', cutting at the quietest moment nearby' : ''}.`);
        if (punch && emph) why.push(`Punch-in of ${Math.round((dna.punchInZoom - 1) * 100)}% for emphasis. Claude: ${emph.why}`);
        else if (punch) why.push(`Punch-in of ${Math.round((dna.punchInZoom - 1) * 100)}% hides the jump cut.`);
        for (const t of aiTrims.filter((x) => Math.abs(x.end + 0.02 - a) < 0.05)) why.push(`Starts right after “${t.text}”, which Claude trimmed: ${t.why}`);
        if (i === pieces - 1 && seg.after) why.push(`Ends before a pause at ${formatSeconds(seg.after[0])}–${formatSeconds(seg.after[1])}.`);
        if (seg.trimmed && i === pieces - 1) why.push(`Trimmed so the edit fits your ${dna.targetLengthSec}s target length.`);
      }
      if (!why.length) why.push('Kept as recorded.');
      push({
        order: order++,
        action: seg.isHook ? 'cut' : 'main_clip',
        track: 'main',
        title: seg.isHook ? 'Hook' : `Shot ${order}`,
        instruction: seg.isHook ? 'Open on this moment, then continue from the start of the recording.' : punch ? 'Punch in on this shot.' : '',
        rationale: why.join(' '),
        evidence: [{ label: 'Source in', sec: a }, { label: 'Source out', sec: b }],
        assetId: source.id,
        srcIn,
        srcOut,
        start: cursor,
        duration,
        zoom: punch ? dna.punchInZoom : 1,
      });
      placed.push({ a, b, start: cursor, isHook: !!seg.isHook });
      cursor += duration;
    }
  }
  const totalFrames = cursor;
  const totalSec = framesToSeconds(totalFrames, pRate);

  // 5. B-roll cutaways. With a transcript and indexed footage, cutaways go where the
  // speech describes something a clip shows (CLIP similarity); otherwise on a cadence.
  const toTimeline = (sec) => {
    const p = placed.find((x) => !x.isHook && sec >= x.a && sec < x.b);
    return p ? p.start + secondsToFrames(sec - p.a, pRate) : null;
  };
  const plan = dna.brollEverySec > 0 ? (input.brollPlan || []) : [];
  const brollAssets = new Map((input.broll || []).map((a) => [a.id, a]));
  let planned = 0;
  let lastEnd = -Infinity;
  for (const item of plan) {
    const a = brollAssets.get(item.assetId);
    const f = toTimeline(item.start + 0.15);
    if (!a || f === null || f < secondsToFrames(hookSec + 0.5, pRate)) continue;
    const lenSec = Math.min(dna.brollLengthSec, Math.max(1.2, item.end - item.start + 0.3), a.durationSec);
    const duration = Math.min(secondsToFrames(lenSec, pRate), totalFrames - f - 1);
    if (duration < secondsToFrames(1, pRate) || f < lastEnd + secondsToFrames(1.5, pRate)) continue;
    const from = Math.max(0, Math.min(a.durationSec - lenSec, item.sec - lenSec / 2));
    const srcIn = secondsToFrames(from, a.rate);
    const srcOut = Math.max(srcIn + 1, secondsToFrames(from + lenSec, a.rate));
    push({
      order: order++,
      action: 'broll',
      track: 'broll',
      title: `B-roll: ${a.title}`,
      instruction: 'Cover the speaker with footage that shows what they are describing.',
      rationale: `While you say “${item.text}”, show “${a.title}”. It is the closest visual match for that sentence among your indexed B-roll (similarity ${(item.score * 100).toFixed(0)}, best frame at ${formatSeconds(item.sec)}).`,
      evidence: [{ label: 'Said at', sec: item.start }, { label: 'Clip frame', sec: item.sec }],
      assetId: a.id,
      srcIn,
      srcOut,
      start: f,
      duration: Math.min(duration, sourceDuration(srcIn, srcOut, a.rate, pRate)),
    });
    lastEnd = f + duration;
    planned++;
  }
  if (dna.brollEverySec > 0 && !planned) {
    const ranked = rankFootage(input.broll || [], brief);
    const lenSec = dna.brollLengthSec;
    let k = 0;
    for (let t = Math.max(dna.brollEverySec, hookSec + 0.5); t + lenSec <= totalSec - 0.5; t += dna.brollEverySec) {
      const pick = ranked.length ? ranked[k % ranked.length] : null;
      const start = secondsToFrames(t, pRate);
      const duration = secondsToFrames(lenSec, pRate);
      let assetId = null;
      let srcIn = null;
      let srcOut = null;
      let rationale = `Cutaway every ${dna.brollEverySec}s, from your Editing DNA.`;
      if (pick) {
        const a = pick.asset;
        const ar = a.rate;
        const avail = Math.max(0, a.durationSec - lenSec);
        const use = Math.floor(k / ranked.length);
        const offset = avail > 0 ? (avail * ((use * 0.37) % 1)) : 0;
        const realLen = Math.min(lenSec, a.durationSec);
        srcIn = secondsToFrames(offset, ar);
        srcOut = Math.max(srcIn + 1, secondsToFrames(offset + realLen, ar));
        assetId = a.id;
        rationale += pick.score > 0 ? ` “${a.title}” shares ${pick.score} keyword${pick.score === 1 ? '' : 's'} with your brief.` : ` “${a.title}” is the next unused clip in your library; nothing matched the brief's keywords.`;
      } else {
        rationale += ' Your library has no B-roll yet, so pick footage before rendering.';
      }
      push({
        order: order++,
        action: 'broll',
        track: 'broll',
        title: pick ? `B-roll: ${pick.asset.title}` : 'B-roll placeholder',
        instruction: 'Cover the speaker with footage that shows what they are describing.',
        rationale,
        evidence: [{ label: 'Timeline', sec: t }],
        assetId,
        srcIn,
        srcOut,
        start,
        duration: pick ? Math.min(duration, sourceDuration(srcIn, srcOut, pick.asset.rate, pRate)) : duration,
      });
      k++;
    }
  }

  // 6. Captions and graphics
  const hookLine = input.aiTitle || String(brief || '').split('\n').map((s) => s.trim()).find(Boolean);
  if (dna.titleCard && hookLine) {
    push({
      order: order++,
      action: 'caption',
      track: 'captions',
      title: 'Title card',
      instruction: 'On-screen hook text over the opening.',
      rationale: input.aiTitle ? 'Title written by Claude for this hook. Your Editing DNA has title cards on.' : 'First line of your brief, shown for the hook. Your Editing DNA has title cards on.',
      start: 0,
      duration: Math.min(totalFrames, secondsToFrames(hookSec, pRate)),
      text: hookLine.slice(0, 80),
    });
  }
  if (dna.ctaText && totalSec > 4) {
    const dur = secondsToFrames(2, pRate);
    push({
      order: order++,
      action: 'graphic',
      track: 'captions',
      title: 'Call to action',
      instruction: 'End card text.',
      rationale: 'Call-to-action text from your Editing DNA, over the last 2 seconds.',
      start: Math.max(0, totalFrames - dur),
      duration: dur,
      text: dna.ctaText,
    });
  }
  if (retakes.length) {
    const n = retakes.filter((r) => r.kind === 'retake').length;
    const f = retakes.length - n;
    push({
      order: order++,
      action: 'note',
      track: null,
      title: [n ? `Removed ${n} retake${n === 1 ? '' : 's'}` : '', f ? `${f} filler line${f === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and '),
      instruction: retakes.map((c) => `“${c.text}” (${formatSeconds(c.start)}): ${c.why}`).join('\n'),
      rationale: 'Found in the transcript: lines you restarted or said twice keep only the last take. To keep one, add a shot for it on the timeline, or turn off Remove retakes in Editing DNA.',
      evidence: retakes.map((c) => ({ label: c.kind === 'retake' ? 'Retake' : 'Filler', sec: c.start })),
      start: 0,
      duration: 0,
    });
  }
  const visual = (input.aiVisualNotes || []);
  if (visual.length) {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: `Claude looked at the footage: ${visual.length} note${visual.length === 1 ? '' : 's'}`,
      instruction: visual.map((n) => `${formatSeconds(n.sec)}: ${n.note}`).join('\n'),
      rationale: 'From frames sampled across your recording. Check these moments before rendering.',
      evidence: visual.map((n) => ({ label: 'Frame', sec: n.sec })),
      start: 0,
      duration: 0,
    });
  }
  if (aiCuts.length) {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: `Claude cut ${aiCuts.length} sentence${aiCuts.length === 1 ? '' : 's'}`,
      instruction: aiCuts.map((c) => `“${c.text}” (${formatSeconds(c.start)}${c.reason ? `, ${c.reason}` : ''}): ${c.why}`).join('\n'),
      rationale: 'These lines are left out of the shots above. To keep one, add a shot for it on the timeline.',
      evidence: aiCuts.map((c) => ({ label: 'Cut', sec: c.start })),
      start: 0,
      duration: 0,
    });
  }
  if (words) {
    push({
      order: order++,
      action: 'captions',
      track: null,
      title: 'Captions from transcript',
      instruction: 'Word-timed captions, up to 4 words at a time, added when this blueprint goes to the timeline. They skip the title card and call to action.',
      rationale: `The recording is transcribed (${words.length} words), so captions follow the speech exactly. Edit any caption afterwards on the timeline.`,
      start: 0,
      duration: 0,
    });
  } else {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: 'Transcribe for captions',
      instruction: 'Transcribe the recording in the Footage Library, then make a new blueprint to get word-timed captions, cuts between words and a sentence-length hook.',
      rationale: 'Shown so missing captions are a known gap rather than a surprise.',
      start: 0,
      duration: 0,
    });
  }

  // 7. Music bed
  if (dna.musicBed) {
    const m = (input.music || [])[0];
    if (m) {
      const len = Math.min(totalFrames, sourceDuration(0, secondsToFrames(m.durationSec, m.rate, 'floor'), m.rate, pRate));
      push({
        order: order++,
        action: 'audio',
        track: 'audio',
        title: `Music: ${m.title}`,
        instruction: `Music bed at ${Math.round(dna.musicVolume * 100)}% volume under the voice.`,
        rationale: `Your Editing DNA asks for a music bed. “${m.title}” is the newest music file in your library.${len < totalFrames ? ' It is shorter than the edit, so it stops early.' : ''}`,
        assetId: m.id,
        srcIn: 0,
        srcOut: Math.max(1, secondsToFrames(framesToSeconds(len, pRate), m.rate)),
        start: 0,
        duration: len,
        volume: dna.musicVolume,
      });
    } else {
      push({
        order: order++,
        action: 'audio',
        track: 'audio',
        title: 'Music placeholder',
        instruction: 'Add a licensed music file to the Footage Library with the role “Music”.',
        rationale: 'Your Editing DNA asks for a music bed, and the library has no music yet.',
        assetId: null,
        start: 0,
        duration: totalFrames,
        volume: dna.musicVolume,
      });
    }
  }

  const summary = {
    shotSec: shot.sec,
    shotWhy: shot.why,
    totalSec,
    silenceNote,
    hook: hook ? { start: hook.start, end: hook.end, text: hook.text || null, ai: !!hook.ai } : null,
    aiCuts: aiCuts.length,
    retakes: retakes.length,
    aiTrims: aiTrims.length,
    aiEmphasis: aiEmphasis.length,
    transcribed: !!words,
    range,
  };
  return { suggestions: out, summary };
}

// Build a timeline from approved/modified suggestions. Rejected main shots leave gaps,
// which are closed while keeping overlays attached to the shot they covered.
export function suggestionsToTimeline(projectId, suggestions, existing = null, { replace = true, captions = null } = {}) {
  let tl = existing && !replace ? JSON.parse(JSON.stringify(existing)) : newTimeline(projectId);
  const take = suggestions
    .filter((s) => (s.status === 'approved' || s.status === 'modified') && s.track && s.duration > 0)
    .sort((a, b) => a.order - b.order);
  for (const s of take) {
    const t = getTrack(tl, s.track);
    if (!t) continue;
    t.clips.push({
      id: `c_${s.id}`,
      title: s.title,
      assetId: s.assetId || null,
      srcIn: s.srcIn ?? null,
      srcOut: s.srcOut ?? null,
      start: s.start,
      duration: s.duration,
      zoom: s.zoom || 1,
      text: s.text || '',
      volume: s.volume ?? 1,
      instruction: s.instruction || '',
      suggestionId: s.id,
    });
  }
  for (const t of tl.tracks) sortTrack(t);
  tl = rippleMain(tl);
  // captions = { projectRate, assets, transcripts } when an approved "Captions from transcript" exists.
  if (captions && suggestions.some((s) => s.action === 'captions' && (s.status === 'approved' || s.status === 'modified'))) {
    tl = applyAutoCaptions(tl, captions.projectRate, captions.assets, captions.transcripts).timeline;
  }
  tl.updatedAt = new Date().toISOString();
  return tl;
}
