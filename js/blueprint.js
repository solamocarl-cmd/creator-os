// Rule-based starter blueprint. No AI: every suggestion comes from measured audio/video
// facts, the user's Editing DNA, and the creative direction they picked. Pure functions.

import { secondsToFrames, framesToSeconds, formatSeconds } from './time.js';
import { sourceDuration, newTimeline, rippleMain, getTrack, sortTrack } from './timeline.js';

export const DEFAULT_DNA = {
  targetLengthSec: 45,
  pacing: 'balanced',
  hookStrategy: 'loudest',
  hookSeconds: 3,
  trimSilence: true,
  minSilenceSec: 0.6,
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

  // 1. Usable regions
  let regions;
  let silenceNote = '';
  if (dna.trimSilence && sourceMeasures?.hasAudio && sourceMeasures.silences?.length) {
    regions = speechRegions(D, sourceMeasures.silences, dna.minSilenceSec);
    const removed = sourceMeasures.silences.filter(([a, b]) => b - a >= dna.minSilenceSec);
    silenceNote = `${removed.length} pause${removed.length === 1 ? '' : 's'} of ${dna.minSilenceSec}s or longer removed`;
  } else {
    regions = [{ start: 0, end: D, after: null }];
  }
  if (!regions.length) regions = [{ start: 0, end: D, after: null }];

  // 2. Hook
  const hookSec = Math.min(dna.hookSeconds, D);
  let hook = null;
  if (dna.hookStrategy === 'loudest' && sourceMeasures?.loudest && sourceMeasures.loudest.start > hookSec) {
    const s = sourceMeasures.loudest.start;
    hook = { start: s, end: Math.min(D, s + hookSec) };
    regions = subtract(regions, hook);
  }

  // 3. Fit to target length
  const target = Math.min(dna.targetLengthSec || D, D);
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
  for (const seg of chosen) {
    const len = seg.end - seg.start;
    const pieces = seg.isHook || len < shot.sec * 1.5 ? 1 : Math.max(1, Math.round(len / shot.sec));
    for (let i = 0; i < pieces; i++) {
      const a = seg.start + (len * i) / pieces;
      const b = seg.start + (len * (i + 1)) / pieces;
      const srcIn = secondsToFrames(a, aRate);
      const srcOut = Math.max(srcIn + 1, secondsToFrames(b, aRate));
      const duration = sourceDuration(srcIn, srcOut, aRate, pRate);
      const punch = dna.punchIns && pieces > 1 && i % 2 === 1;
      const why = [];
      if (seg.isHook) {
        why.push(`Opens on the loudest ${hookSec}s of the recording (${formatSeconds(a)}–${formatSeconds(b)}), which often carries the strongest line. Check that it makes sense out of context.`);
      } else {
        if (pieces > 1) why.push(`Split into ${pieces} shots of about ${(len / pieces).toFixed(1)}s to follow ${shot.why}.`);
        if (punch) why.push(`Punch-in of ${Math.round((dna.punchInZoom - 1) * 100)}% hides the jump cut.`);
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
      cursor += duration;
    }
  }
  const totalFrames = cursor;
  const totalSec = framesToSeconds(totalFrames, pRate);

  // 5. B-roll cutaways
  if (dna.brollEverySec > 0) {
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
  const hookLine = String(brief || '').split('\n').map((s) => s.trim()).find(Boolean);
  if (dna.titleCard && hookLine) {
    push({
      order: order++,
      action: 'caption',
      track: 'captions',
      title: 'Title card',
      instruction: 'On-screen hook text over the opening.',
      rationale: 'First line of your brief, shown for the hook. Your Editing DNA has title cards on.',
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
  push({
    order: order++,
    action: 'note',
    track: null,
    title: 'Captions need a transcript',
    instruction: "Speech transcription isn't available in this build. Add caption clips by hand on the Graphics & captions track, or wait for the transcription worker.",
    rationale: 'Shown so missing captions are a known gap rather than a surprise.',
    start: 0,
    duration: 0,
  });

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
    hook: hook ? { start: hook.start, end: hook.end } : null,
  };
  return { suggestions: out, summary };
}

// Build a timeline from approved/modified suggestions. Rejected main shots leave gaps,
// which are closed while keeping overlays attached to the shot they covered.
export function suggestionsToTimeline(projectId, suggestions, existing = null, { replace = true } = {}) {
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
  tl.updatedAt = new Date().toISOString();
  return tl;
}
