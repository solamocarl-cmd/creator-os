// Canonical timeline model and structural QA. Pure functions: runs in the browser and in Node.
//
// clip = {
//   id, title, assetId|null,
//   srcIn, srcOut      // whole frames at the source asset's rate (video/audio clips)
//   start, duration    // whole frames at the project rate
//   zoom               // 1 = no punch-in, 1.12 = 12% punch-in
//   text               // caption/graphic text
//   addon, x, y, size, flip  // an add-on animation (Animations track, see addons.js)
//   volume             // 0..2 for audio-bearing clips
//   fadeIn, fadeOut    // seconds, audio clips (the mixer, see mix.js)
//   instruction, suggestionId
// }

import { convertFrames, framesToSeconds, secondsToFrames, formatTimecode } from './time.js';
import { cleanFlags } from './mix.js';

export const TRACKS = [
  { id: 'main', type: 'main', name: 'Main video', media: true },
  { id: 'broll', type: 'broll', name: 'B-roll', media: true },
  { id: 'captions', type: 'captions', name: 'Graphics & captions', media: false },
  { id: 'fx', type: 'fx', name: 'Animations', media: false },
  { id: 'audio', type: 'audio', name: 'Music & audio', media: true },
];

// A fingerprint of what a soundtrack follows (the main track, cutaways and graphics), so a
// soundtrack made for an earlier version of the edit can be spotted.
export function editSignature(tl) {
  const pick = (id) => (tl.tracks.find((t) => t.id === id)?.clips || []).map((c) => `${c.start}+${c.duration}`).join(',');
  const base = `${pick('main')}|${pick('broll')}|${(tl.tracks.find((t) => t.id === 'captions')?.clips || []).filter((c) => !c.auto).map((c) => c.start).join(',')}`;
  // Animations get a pop: added only when there are some, so older soundtracks still match.
  const fx = (tl.tracks.find((t) => t.id === 'fx')?.clips || []).map((c) => c.start).join(',');
  // Punch text gets a whoosh: added the same way, only when there is some.
  const big = (tl.tracks.find((t) => t.id === 'captions')?.clips || []).filter((c) => c.emph).map((c) => c.start).join(',');
  return `${base}${fx ? `|fx:${fx}` : ''}${big ? `|big:${big}` : ''}`;
}

export function trackInfo(trackId) {
  return TRACKS.find((t) => t.id === trackId) || TRACKS[0];
}

// Adds any track a timeline saved by an older version doesn't have yet (the Animations
// track), in the standard order. Changes the timeline in place and returns it.
export function withAllTracks(tl) {
  if (!tl?.tracks) return tl;
  const have = new Map(tl.tracks.map((t) => [t.id, t]));
  if (TRACKS.every((t) => have.has(t.id))) return tl;
  const extra = tl.tracks.filter((t) => !TRACKS.some((x) => x.id === t.id));
  tl.tracks = [...TRACKS.map((t) => have.get(t.id) || { id: t.id, type: t.type, name: t.name, clips: [] }), ...extra];
  return tl;
}

export function newTimeline(projectId) {
  return {
    projectId,
    tracks: TRACKS.map((t) => ({ id: t.id, type: t.type, name: t.name, clips: [] })),
    updatedAt: new Date().toISOString(),
  };
}

export function clipEnd(c) {
  return c.start + c.duration;
}

// Timeline length of a source range, converted from the source rate to the project rate.
export function sourceDuration(srcIn, srcOut, assetRate, projectRate) {
  return Math.max(1, convertFrames(srcOut - srcIn, assetRate, projectRate));
}

export function timelineDuration(timeline) {
  let end = 0;
  for (const t of timeline.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c));
  return end;
}

// How long the edit is, leaving out the soundtrack (which is made to fit the edit, so it
// must not hold the edit at its old length when a shot is cut).
export function editDuration(timeline) {
  let end = 0;
  for (const t of timeline.tracks) for (const c of t.clips) if (!c.soundtrack) end = Math.max(end, clipEnd(c));
  return end;
}

export function sortTrack(track) {
  track.clips.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return track;
}

export function getTrack(timeline, id) {
  return timeline.tracks.find((t) => t.id === id);
}

export function findClip(timeline, clipId) {
  for (const t of timeline.tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return { track: t, clip: c };
  }
  return null;
}

export function activeClipsAt(timeline, frame) {
  const out = {};
  for (const t of timeline.tracks) {
    out[t.id] = t.clips.filter((c) => frame >= c.start && frame < clipEnd(c));
  }
  return out;
}

// Source time (seconds) for a timeline frame inside a clip.
export function sourceSecondsAt(clip, frame, projectRate, assetRate) {
  const offsetSec = framesToSeconds(frame - clip.start, projectRate);
  return framesToSeconds(clip.srcIn, assetRate) + offsetSec;
}

// Change the project rate. Timeline positions convert; source frames stay in their own rate.
export function convertTimelineRate(timeline, from, to) {
  const next = structuredCloneSafe(timeline);
  for (const t of next.tracks) {
    for (const c of t.clips) {
      const start = convertFrames(c.start, from, to);
      const end = convertFrames(c.start + c.duration, from, to);
      c.start = start;
      c.duration = Math.max(1, end - start);
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

// Close gaps on the main track and carry every other clip along with the main clip it sat on.
export function rippleMain(timeline) {
  const next = structuredCloneSafe(timeline);
  const main = sortTrack(getTrack(next, 'main'));
  let cursor = 0;
  const shifts = [];
  for (const c of main.clips) {
    shifts.push({ from: c.start, to: clipEnd(c), delta: cursor - c.start });
    c.start = cursor;
    cursor += c.duration;
  }
  for (const t of next.tracks) {
    if (t.id === 'main') continue;
    for (const c of t.clips) {
      const s = shifts.find((x) => c.start >= x.from && c.start < x.to);
      if (s) c.start = Math.max(0, c.start + s.delta);
    }
    sortTrack(t);
  }
  return next;
}

/**
 * Removes a shot from the main track with no hole left behind: its captions and cutaways go
 * with it, and everything after it moves up by its length (a "magnetic" main track). Other
 * audio that starts inside it moves to where it was. The soundtrack is left alone: it's made
 * again for the new cut. Returns a new timeline.
 */
export function removeMainClip(timeline, clipId) {
  const next = structuredCloneSafe(timeline);
  const main = getTrack(next, 'main');
  const gone = main.clips.find((c) => c.id === clipId);
  if (!gone) return next;
  const from = gone.start;
  const to = clipEnd(gone);
  const len = gone.duration;
  main.clips = main.clips.filter((c) => c !== gone);
  for (const t of next.tracks) {
    if (t.id !== 'main' && t.id !== 'audio') t.clips = t.clips.filter((c) => !(c.start >= from && c.start < to));
    for (const c of t.clips) {
      if (c.soundtrack) continue;
      if (c.start >= to) c.start -= len;
      else if (c.start >= from) c.start = from;
      else if (!c.assetId && t.id !== 'audio' && clipEnd(c) > from) {
        // Text or a graphic that runs into the removed shot loses that part (an icon that
        // started just before it would otherwise hang past the end of the video).
        const end = clipEnd(c) <= to ? from : clipEnd(c) - len;
        c.duration = Math.max(1, end - c.start);
      }
    }
    sortTrack(t);
  }
  return next;
}

function structuredCloneSafe(v) {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

// Stable JSON (sorted keys) so the same timeline always hashes the same way.
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// Snapshot of exactly what a render needs, without volatile fields.
export function renderableSnapshot(timeline, project) {
  return {
    projectId: project.id,
    rate: project.rate,
    aspect: project.aspect,
    // Left out when it is the default, so versions saved before it existed still match.
    fit: project.fit && project.fit !== 'fill' ? project.fit : undefined,
    // How captions and cards look (left out until you change it, for the same reason).
    look: project.look && Object.keys(project.look).length ? { ...project.look } : undefined,
    // The mixer's mute and solo, left out while none is on (levels are in each clip's volume).
    mixFlags: cleanFlags(timeline.mixFlags),
    // An empty Animations track is left out, so versions saved before it existed still match.
    tracks: timeline.tracks.filter((t) => t.id !== 'fx' || t.clips.length).map((t) => ({
      id: t.id,
      clips: [...t.clips]
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
        .map((c) => ({
          id: c.id,
          title: c.title || '',
          assetId: c.assetId || null,
          srcIn: c.srcIn ?? null,
          srcOut: c.srcOut ?? null,
          start: c.start,
          duration: c.duration,
          zoom: c.zoom || 1,
          panX: c.panX ? c.panX : undefined,
          panY: c.panY ? c.panY : undefined,
          text: c.text || '',
          volume: c.volume ?? 1,
          fadeIn: c.fadeIn > 0 ? c.fadeIn : undefined,
          fadeOut: c.fadeOut > 0 ? c.fadeOut : undefined,
          role: c.role || undefined,
          words: c.words?.length ? c.words : undefined,
          auto: c.auto || undefined,
          emph: c.emph && t.id === 'captions' ? true : undefined,
          kw: c.kw && t.id === 'captions' ? 1 : undefined,
          chip: c.role === 'chapter' && c.chip ? c.chip : undefined,
          icon: c.role === 'icon' && c.icon ? c.icon : undefined,
          // A full-screen page (scenes.js): its kind, list items and bars.
          scene: c.role === 'scene' && c.scene ? c.scene : undefined,
          items: c.role === 'scene' && c.items?.length ? [...c.items] : undefined,
          bars: c.role === 'scene' && c.bars?.length ? [...c.bars] : undefined,
          head: c.role === 'scene' && c.head ? c.head : undefined,
          // A caption styled on its own (look.js cleanCaptionStyle).
          cs: t.id === 'captions' && c.cs && Object.keys(c.cs).length ? { ...c.cs } : undefined,
          addon: c.addon || undefined,
          x: c.addon && Number.isFinite(c.x) ? c.x : undefined,
          y: c.addon && Number.isFinite(c.y) ? c.y : undefined,
          size: c.addon && Number.isFinite(c.size) ? c.size : undefined,
          flip: c.addon && c.flip ? true : undefined,
        })),
    })),
  };
}

// Structural QA. Returns [{ severity: 'error'|'warning'|'info', code, message, trackId?, clipId?, frame? }].
// assets: Map(assetId -> asset). An asset needs { durationSec, rate, blobId, role, title }.
// ctx (optional): { transcripts: Map(assetId → words), analyses: Map(assetId → analysis) }
// adds edit checks: shots that start or end mid-word, very short shots, unhidden jump cuts.
export function checkTimeline(timeline, project, assets, ctx = {}) {
  const issues = [];
  const r = project.rate;
  const add = (severity, code, message, extra = {}) => issues.push({ severity, code, message, ...extra });
  const tc = (f) => formatTimecode(f, r);

  const all = timeline.tracks.flatMap((t) => t.clips);
  if (!all.length) {
    add('error', 'empty', 'The timeline has no clips. Apply a blueprint or add a clip to the main track.');
    return issues;
  }
  const main = getTrack(timeline, 'main');
  if (!main || !main.clips.length) add('error', 'no-main', 'The main track is empty, so there is no base video to render.');

  const flaggedFps = new Set();
  for (const t of timeline.tracks) {
    const info = trackInfo(t.id);
    const clips = [...t.clips].sort((a, b) => a.start - b.start);
    for (const c of clips) {
      const where = { trackId: t.id, clipId: c.id, frame: c.start };
      const name = c.title || 'Untitled clip';
      if (!Number.isInteger(c.start) || !Number.isInteger(c.duration)) {
        add('error', 'non-integer', `“${name}” has a position that isn't a whole frame.`, where);
      }
      if (c.start < 0) add('error', 'negative-start', `“${name}” starts before the beginning of the timeline.`, where);
      if (!(c.duration > 0)) add('error', 'zero-length', `“${name}” has no length.`, where);

      if (info.media) {
        if (!c.assetId) {
          if (t.id === 'broll') add('warning', 'broll-placeholder', `B-roll “${name}” at ${tc(c.start)} has no footage picked yet. Choose a clip from the library or remove it.`, where);
          else if (t.id === 'audio') add('warning', 'audio-placeholder', `Audio “${name}” at ${tc(c.start)} has no file picked yet.`, where);
          else add('error', 'missing-asset', `“${name}” on ${info.name} has no source media.`, where);
          continue;
        }
        const a = assets.get(c.assetId);
        if (!a) {
          add('error', 'missing-asset', `“${name}” points to media that is no longer in the library.`, where);
          continue;
        }
        if (!a.blobId) add('error', 'missing-media', a.mediaId ? `The file for “${a.title}” is in your cloud library but not on this device. Sync with media downloads on (Settings).` : `The file for “${a.title}” isn't stored in this browser. Re-import it in the Footage Library.`, where);
        if (a.role === 'reference') add('warning', 'reference-on-timeline', `“${name}” uses reference footage. Reference videos are for analysis only; don't publish someone else's footage.`, where);
        if (!Number.isInteger(c.srcIn) || !Number.isInteger(c.srcOut) || c.srcOut <= c.srcIn) {
          add('error', 'invalid-range', `“${name}” has a source out point at or before its in point.`, where);
          continue;
        }
        const aRate = a.rate;
        const srcLen = aRate && a.durationSec ? secondsToFrames(a.durationSec, aRate, 'floor') : null;
        if (srcLen !== null && (c.srcIn < 0 || c.srcOut > srcLen + 1)) {
          add('error', 'out-of-range', `“${name}” uses ${formatTimecode(c.srcIn, aRate)}–${formatTimecode(c.srcOut, aRate)}, but “${a.title}” is only ${formatTimecode(srcLen, aRate)} long.`, where);
        }
        if (aRate) {
          const expected = sourceDuration(c.srcIn, c.srcOut, aRate, r);
          if (Math.abs(expected - c.duration) > 1) {
            add('warning', 'length-mismatch', `“${name}” is ${c.duration} frames on the timeline but its source range is ${expected} frames. The render uses the timeline length.`, where);
          }
        }
        if ((a.rateEstimated || a.variableRate || a.previewUnsupported) && !flaggedFps.has(a.id)) {
          flaggedFps.add(a.id);
          if (a.variableRate) add('info', 'variable-rate', `“${a.title}” has a variable frame rate (common on phones). Both renderers conform it to the project rate.`, { ...where });
          else if (a.rateEstimated) add('info', 'estimated-rate', `The frame rate of “${a.title}” was estimated from playback because its container doesn't say. The render worker measures it again.`, { ...where });
          if (a.previewUnsupported) add('warning', 'no-browser-decode', `This browser shows a black picture for “${a.title}” (${a.codec || 'unknown codec'}), so it can't preview or render it here. Press “Convert so it plays” in the Footage Library to make an H.264 copy on this device.`, { ...where });
        }
      } else if (t.id === 'fx') {
        if (!c.addon && !c.transition) add('warning', 'no-animation', `“${name}” on Animations at ${tc(c.start)} has no animation picked.`, where);
      } else if (!String(c.text || '').trim()) {
        add('warning', 'empty-caption', `Caption “${name}” at ${tc(c.start)} has no text.`, where);
      }
    }

    // A soundtrack made for an earlier version of the edit.
    if (t.id === 'audio') {
      for (const c of clips) {
        if (c.soundtrack && c.madeFor && c.madeFor !== editSignature(timeline)) {
          add('info', 'soundtrack-stale', 'The edit changed after its soundtrack was made. It is made again to fit the new cut on its own (in a moment on the timeline, and always before a render or export).', { trackId: t.id, clipId: c.id, frame: c.start });
        }
      }
    }

    // Overlaps (animations may sit on top of each other; on the captions track, icons, big
    // words, chapter cards, pages and the title sit on top of the captions by design).
    const LAYERED = new Set(['icon', 'big', 'chapter', 'title', 'scene']);
    const flat = t.id === 'captions' ? clips.filter((c) => !LAYERED.has(c.role)) : clips;
    for (let i = 1; i < flat.length && t.id !== 'fx'; i++) {
      const prev = flat[i - 1];
      const cur = flat[i];
      if (cur.start < clipEnd(prev)) {
        const sev = t.id === 'main' ? 'error' : 'warning';
        add(sev, 'overlap', `On ${info.name}, “${cur.title || 'clip'}” starts at ${tc(cur.start)} before “${prev.title || 'clip'}” ends at ${tc(clipEnd(prev))}.`, { trackId: t.id, clipId: cur.id, frame: cur.start });
      }
    }
  }

  // Gaps on main
  if (main && main.clips.length) {
    const clips = [...main.clips].sort((a, b) => a.start - b.start);
    if (clips[0].start > 0) add('warning', 'gap', `The main track starts with ${clips[0].start} frames of black before ${tc(clips[0].start)}.`, { trackId: 'main', frame: 0 });
    for (let i = 1; i < clips.length; i++) {
      const gap = clips[i].start - clipEnd(clips[i - 1]);
      if (gap > 0) add('warning', 'gap', `Gap of ${gap} frames on the main track at ${tc(clipEnd(clips[i - 1]))}. It will render as black.`, { trackId: 'main', clipId: clips[i].id, frame: clipEnd(clips[i - 1]) });
    }
    const mainEnd = clipEnd(clips[clips.length - 1]);
    for (const t of timeline.tracks) {
      if (t.id === 'main') continue;
      for (const c of t.clips) {
        if (clipEnd(c) > mainEnd) add('warning', 'past-end', `“${c.title || 'clip'}” on ${trackInfo(t.id).name} runs past the end of the main video at ${tc(mainEnd)}.`, { trackId: t.id, clipId: c.id, frame: mainEnd });
      }
    }
  }
  if (main?.clips.length) editChecks(main, timeline, r, assets, ctx, add, tc);
  const order = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.frame ?? 0) - (b.frame ?? 0));
}

// ---- Edit checks ---------------------------------------------------------------------------
// Things an editor would catch watching it back: a cut in the middle of a word, a shot too
// short to read, the same framing on both sides of a jump cut, a cut while you're talking.
function editChecks(main, timeline, r, assets, ctx, add, tc) {
  const clips = [...main.clips].sort((a, b) => a.start - b.start);
  const broll = getTrack(timeline, 'broll')?.clips || [];
  const covered = (f) => broll.some((b) => b.assetId && f >= b.start && f < b.start + b.duration);
  const shortest = Math.round(0.4 * (r.num / r.den));
  const toSec = (frames, rate) => (frames * rate.den) / rate.num;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const a = c.assetId ? assets.get(c.assetId) : null;
    const where = { trackId: 'main', clipId: c.id, frame: c.start };
    const name = c.title || 'Untitled clip';
    if (c.duration > 0 && c.duration < shortest) add('warning', 'short-shot', `“${name}” at ${tc(c.start)} is only ${c.duration} frames long. Shots under 0.4 s look like a glitch.`, where);
    if (!a?.rate || !Number.isInteger(c.srcIn) || !Number.isInteger(c.srcOut)) continue;
    const words = ctx.transcripts?.get(a.id);
    const inSec = toSec(c.srcIn, a.rate);
    const outSec = toSec(c.srcOut, a.rate);
    if (words?.length) {
      for (const [sec, edge, frame] of [[inSec, 'starts', c.start], [outSec, 'ends', c.start + c.duration]]) {
        const w = words.find((x) => sec > x.s + 0.06 && sec < x.e - 0.06);
        if (w) add('warning', 'mid-word', `“${name}” ${edge} in the middle of the word “${w.w}” (source ${w.s.toFixed(2)}–${w.e.toFixed(2)} s). Move the ${edge === 'starts' ? 'in' : 'out'} point to the gap ${edge === 'starts' ? 'before' : 'after'} it.`, { ...where, frame });
      }
    } else {
      const an = ctx.analyses?.get(a.id);
      const lv = an?.levels;
      if (lv?.length) {
        const step = an.levelStepSec || 0.05;
        const sorted = [...lv].sort((x, y) => x - y);
        const speech = sorted[Math.floor(sorted.length * 0.6)];
        const loudAt = (sec) => {
          const k = Math.round(sec / step);
          return Math.min(lv[Math.max(0, k - 1)] ?? -100, lv[k] ?? -100, lv[Math.min(lv.length - 1, k + 1)] ?? -100) > speech - 3;
        };
        const prev = clips[i - 1];
        const continues = prev && prev.assetId === c.assetId && prev.srcOut === c.srcIn;
        if (i > 0 && !continues && loudAt(inSec)) add('info', 'cut-on-speech', `“${name}” starts at a loud moment (${inSec.toFixed(2)} s in the source), probably mid-word. Transcribe the recording for cuts between words.`, where);
      }
    }
    const prev = clips[i - 1];
    if (prev && prev.assetId === c.assetId && prev.srcOut !== c.srcIn && (prev.zoom || 1) === (c.zoom || 1) && !covered(c.start)) {
      add('info', 'jump-cut', `Jump cut at ${tc(c.start)} with the same framing on both sides. A punch-in on one shot, or B-roll over the cut, hides it.`, where);
    }
  }
}
