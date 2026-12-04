// Canonical timeline model and structural QA. Pure functions: runs in the browser and in Node.
//
// clip = {
//   id, title, assetId|null,
//   srcIn, srcOut      // whole frames at the source asset's rate (video/audio clips)
//   start, duration    // whole frames at the project rate
//   zoom               // 1 = no punch-in, 1.12 = 12% punch-in
//   text               // caption/graphic text
//   volume             // 0..2 for audio-bearing clips
//   instruction, suggestionId
// }

import { convertFrames, framesToSeconds, secondsToFrames, formatTimecode } from './time.js';

export const TRACKS = [
  { id: 'main', type: 'main', name: 'Main video', media: true },
  { id: 'broll', type: 'broll', name: 'B-roll', media: true },
  { id: 'captions', type: 'captions', name: 'Graphics & captions', media: false },
  { id: 'audio', type: 'audio', name: 'Music & audio', media: true },
];

export function trackInfo(trackId) {
  return TRACKS.find((t) => t.id === trackId) || TRACKS[0];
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
    tracks: timeline.tracks.map((t) => ({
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
          text: c.text || '',
          volume: c.volume ?? 1,
        })),
    })),
  };
}

// Structural QA. Returns [{ severity: 'error'|'warning'|'info', code, message, trackId?, clipId?, frame? }].
// assets: Map(assetId -> asset). An asset needs { durationSec, rate, blobId, role, title }.
export function checkTimeline(timeline, project, assets) {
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
          if (a.previewUnsupported) add('warning', 'no-browser-decode', `This browser can't play “${a.title}” (${a.codec || 'unknown codec'}), so it can't preview or render it here. Use the render worker, or convert the file to H.264.`, { ...where });
        }
      } else if (!String(c.text || '').trim()) {
        add('warning', 'empty-caption', `Caption “${name}” at ${tc(c.start)} has no text.`, where);
      }
    }

    // Overlaps
    for (let i = 1; i < clips.length; i++) {
      const prev = clips[i - 1];
      const cur = clips[i];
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
  const order = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.frame ?? 0) - (b.frame ?? 0));
}
