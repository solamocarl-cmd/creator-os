// Full-quality MP4 rendering on this device with WebCodecs (no computer needed).
// It decodes only the source ranges the edit uses, composites each frame exactly like the
// preview, mixes audio offline, sets loudness to the target, encodes H.264 (or the best
// codec the device has) into MP4, then reopens the file to verify it. It runs faster than
// real time on most devices and never modifies the source files.

import { get, uid, now, put } from './db.js';
import { aspectSize, framesToSeconds, fps, rateLabel, visiblePart, splitHeight } from './time.js';
import { timelineDuration, activeClipsAt, sourceSecondsAt, checkTimeline } from './timeline.js';
import { drawComposite, clipFraming, framingAt, splitIn } from './preview.js';
import { voiceClean, voiceChain, gateSamples } from './voice.js';
import { overlaysAt, lookFor, loadLookFonts } from './look.js';
import { preloadAddons } from './addons.js';
import { normalize } from './loudness.js';
import { clipGain, fadesOf } from './mix.js';
import { openVideo, closeVideo, seek } from './media.js';

const SR = 48000;
let mb = null;
const lib = async () => (mb ||= await import('./vendor/mediabunny.js'));

export async function browserRenderSupport() {
  if (typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return { ok: false, reason: 'This browser has no WebCodecs video encoder. Use Chrome, Edge or a recent Safari, or the render worker.' };
  const { getFirstEncodableVideoCodec, getFirstEncodableAudioCodec } = await lib();
  const video = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: 1080, height: 1920 });
  if (!video) return { ok: false, reason: 'This device cannot encode video at 1080×1920. Use the render worker.' };
  const audio = await getFirstEncodableAudioCodec(['aac', 'opus']);
  return { ok: true, video, audio };
}

// Open each source once.
async function openSources(timeline, assets) {
  const { Input, BlobSource, ALL_FORMATS } = await lib();
  const ids = new Set(timeline.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
  const map = new Map();
  for (const id of ids) {
    const a = assets.get(id);
    const rec = a?.blobId ? await get('blobs', a.blobId) : null;
    if (!rec) throw new Error(`The file for “${a?.title || id}” isn't stored in this browser. Re-import it.`);
    const input = new Input({ source: new BlobSource(rec.blob), formats: ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    // Some browsers can play a file (HEVC from phones, often) in a <video> element but not
    // decode it with WebCodecs. Then frames are read from the element instead: slower, same result.
    let element = null;
    if (video && !(await video.canDecode())) {
      const codec = await video.getCodec();
      element = await openVideo(rec.blob, `“${a.title}”`).catch(() => null);
      if (!element?.videoWidth) {
        if (element) closeVideo(element);
        input.dispose();
        // Remember it, so the Footage Library and this queue offer to convert it.
        if (!a.previewUnsupported) await put('assets', { ...a, previewUnsupported: true, codec, updatedAt: now() }).catch(() => {});
        for (const src of map.values()) closeSource(src);
        throw new Error(cantPlayMessage(a.title, codec));
      }
    }
    map.set(id, { asset: a, input, video: element ? null : video, element, audio: audio && (await audio.canDecode()) ? audio : null, base: await sourceBase(input, video) });
  }
  return map;
}

// Where source time 0 is. Video frames are timed from the video track's first frame (as a
// <video> element and the cut detector see them). Not from the earliest packet in the file:
// AAC audio usually starts a few hundredths of a second early (encoder priming), which would
// shift every frame and pick the one before.
export async function sourceBase(input, video) {
  return video ? await video.getFirstTimestamp() : await input.getFirstTimestamp();
}

function closeSource(src) {
  src.input.dispose();
  if (src.element) closeVideo(src.element);
}

const CODEC_NAMES = { hevc: 'HEVC/H.265, the iPhone “High Efficiency” format', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', avc: 'H.264' };
export function cantPlayMessage(title, codec) {
  const name = CODEC_NAMES[codec] || codec || 'an unknown format';
  return `This browser can't play the video in “${title}” (${name}). Press “Convert so it plays” in the Footage Library or the Render Queue to make an H.264 copy on this device, or render it with the render worker on a computer.${codec === 'hevc' ? ' Safari on a Mac or iPhone can usually play it. To record H.264 on an iPhone: Settings → Camera → Formats → Most Compatible.' : ''}`;
}

// Frames from a <video> element, cover-fitted to w×h like CanvasSink. One seek per new time.
// Frames from a video element: the crop region, scaled to w×h (the size it is drawn at).
async function* elementFrames(v, times, w, h, crop) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  let last = null;
  for (const t of times) {
    // A hair past the frame's start, so rounding never lands on the frame before.
    if (t !== last) {
      await seek(v, t + 0.0005);
      ctx.drawImage(v, crop.left, crop.top, crop.width, crop.height, 0, 0, w, h);
      last = t;
    }
    yield { canvas };
  }
}

// Decode [start, end) seconds of a source's audio into one AudioBuffer.
async function decodeRange(src, start, end) {
  const { AudioBufferSink } = await lib();
  const sink = new AudioBufferSink(src.audio);
  let out = null;
  let sr = 0;
  for await (const w of sink.buffers(src.base + start, src.base + end)) {
    const b = w.buffer;
    if (!out) {
      sr = b.sampleRate;
      out = new AudioBuffer({ length: Math.max(1, Math.ceil((end - start) * sr)), sampleRate: sr, numberOfChannels: Math.min(2, b.numberOfChannels) });
    }
    const at = Math.round((w.timestamp - src.base - start) * sr);
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const data = b.getChannelData(Math.min(ch, b.numberOfChannels - 1));
      const from = Math.max(0, -at);
      const to = Math.min(data.length, out.length - at);
      if (to > from) out.getChannelData(ch).set(data.subarray(from, to), at + from);
    }
  }
  return out;
}

// The last render's finished sound (one, kept for this session): a render again with the same
// sound skips decoding and mixing. The key is everything the mix depends on.
let lastMix = null;
export function audioKey(timeline, rate, total, settings = {}) {
  const pick = (id) => (timeline.tracks.find((t) => t.id === id)?.clips || [])
    .filter((c) => c.assetId)
    .map((c) => [c.assetId, c.srcIn, c.start, c.duration, c.volume ?? 1, c.fadeIn || 0, c.fadeOut || 0]);
  return JSON.stringify([rate.num, rate.den, total, pick('main'), pick('audio'), timeline.mixFlags || null, timeline.voice || null, settings.loudnessTarget, settings.truePeak]);
}

// Offline mix: main clips' own sound plus the audio track. B-roll is silent, as in the worker.
async function mixAudio(timeline, rate, totalSec, sources, onStep) {
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.max(1, Math.ceil(totalSec * SR)), sampleRate: SR });
  // Your voice (the main clips' own sound) goes through the cleanup; music and effects don't.
  const clean = voiceClean(timeline);
  const voiceBus = clean ? new GainNode(ctx, { gain: 1 }) : null;
  if (voiceBus) voiceChain(ctx, voiceBus).connect(ctx.destination);
  const mainIds = new Set((timeline.tracks.find((t) => t.id === 'main')?.clips || []).map((c) => c.id));
  const clips = [
    ...(timeline.tracks.find((t) => t.id === 'main')?.clips || []),
    ...(timeline.tracks.find((t) => t.id === 'audio')?.clips || []),
  ].filter((c) => c.assetId && sources.get(c.assetId)?.audio && clipGain(timeline, mainIds.has(c.id) ? 'main' : 'audio', c) > 0);
  let i = 0;
  for (const c of clips) {
    onStep(i++ / Math.max(1, clips.length));
    const src = sources.get(c.assetId);
    const start = framesToSeconds(c.srcIn, src.asset.rate);
    const dur = framesToSeconds(c.duration, rate);
    const buf = await decodeRange(src, start, start + dur);
    if (!buf) continue;
    const isVoice = voiceBus && mainIds.has(c.id);
    if (isVoice) for (let ch = 0; ch < buf.numberOfChannels; ch++) gateSamples(buf.getChannelData(ch), buf.sampleRate);
    const node = new AudioBufferSourceNode(ctx, { buffer: buf });
    const gain = new GainNode(ctx, { gain: 0 });
    const t0 = framesToSeconds(c.start, rate);
    const v = clipGain(timeline, mainIds.has(c.id) ? 'main' : 'audio', c);
    // 4 ms fades at each cut avoid clicks; the clip's own fades (the mixer) are longer.
    const { fadeIn, fadeOut } = fadesOf(c, dur);
    const fi = Math.max(0.004, fadeIn);
    const fo = Math.max(0.004, fadeOut);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(v, t0 + fi);
    gain.gain.setValueAtTime(v, Math.max(t0 + fi, t0 + dur - fo));
    gain.gain.linearRampToValueAtTime(0, t0 + dur);
    node.connect(gain).connect(isVoice ? voiceBus : ctx.destination);
    node.start(t0, 0, dur);
  }
  return ctx.startRendering();
}

// Which picture is on top for each frame, grouped into runs that share a clip. split(clip) says
// whether a B-roll clip is a split screen: then the main clip under it (you) is in the run too.
export function videoSegments(timeline, total, split = () => false) {
  const runs = [];
  for (let f = 0; f < total; f++) {
    const a = activeClipsAt(timeline, f);
    const vis = [...(a.main || []), ...(a.broll || [])].filter((c) => c.assetId);
    const top = vis[vis.length - 1] || null;
    const under = top && split(top) ? [...(a.main || [])].reverse().find((c) => c.assetId) || null : null;
    const last = runs[runs.length - 1];
    if (last && last.clip === top && last.under === under) last.end = f + 1;
    else runs.push({ clip: top, under, start: f, end: f + 1 });
  }
  return runs;
}

export async function renderInBrowser({ project, timeline, assets, settings = {}, onProgress = () => {}, signal }) {
  const started = new Date();
  const t0 = performance.now();
  const s = { loudnessTarget: -14, truePeak: -1.5, keyframeSec: 2, ...settings };
  const issues = checkTimeline(timeline, project, assets);
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length) throw new Error(`Fix ${errors.length} timeline problem${errors.length === 1 ? '' : 's'} first: ${errors[0].message}`);
  const support = await browserRenderSupport();
  if (!support.ok) throw new Error(support.reason);
  const M = await lib();
  const rate = timeline.rate || project.rate;
  const total = timelineDuration(timeline);
  const totalSec = framesToSeconds(total, rate);
  const { width: W, height: H } = aspectSize(project.aspect, 1080);
  const sources = await openSources(timeline, assets);
  const check = () => {
    if (signal?.aborted) throw new DOMException('Render cancelled', 'AbortError');
  };

  // 1. Audio first: it is small, and loudness must be measured on the whole mix. A render
  // again where only pictures, captions or graphics changed reuses the last mix.
  const aKey = audioKey(timeline, rate, total, s);
  let chans;
  let loud;
  if (lastMix?.key === aKey) {
    onProgress(0.1, 'The sound is unchanged since the last render: reusing its mix');
    chans = lastMix.chans.map((c) => c.slice());
    loud = lastMix.loud;
  } else {
    onProgress(0.01, 'Mixing audio');
    let mix;
    try {
      mix = await mixAudio(timeline, rate, totalSec, sources, (f) => onProgress(0.01 + f * 0.09, 'Mixing audio'));
      check();
    } catch (e) {
      for (const src of sources.values()) closeSource(src);
      throw e;
    }
    chans = [mix.getChannelData(0), mix.getChannelData(1)];
    loud = normalize(chans, SR, { target: s.loudnessTarget, peakDb: s.truePeak });
    lastMix = { key: aKey, chans: chans.map((c) => c.slice()), loud };
  }
  onProgress(0.12, 'Encoding video');

  // 2. Encoder and muxer.
  const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha: false });
  const videoSource = new M.CanvasSource(canvas, { codec: support.video, bitrate: M.QUALITY_HIGH, keyFrameInterval: s.keyframeSec, latencyMode: 'quality' });
  output.addVideoTrack(videoSource, { frameRate: fps(rate) });
  const audioSource = support.audio && loud.before !== -Infinity ? new M.AudioBufferSource({ codec: support.audio, bitrate: 192000 }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  await output.start();

  let audioSent = 0;
  const sendAudioUntil = async (sec) => {
    if (!audioSource) return;
    const end = Math.min(chans[0].length, Math.round(sec * SR));
    while (audioSent < end) {
      const n = Math.min(SR, end - audioSent);
      const b = new AudioBuffer({ length: n, sampleRate: SR, numberOfChannels: 2 });
      b.copyToChannel(chans[0].subarray(audioSent, audioSent + n), 0);
      b.copyToChannel(chans[1].subarray(audioSent, audioSent + n), 1);
      await audioSource.add(b);
      audioSent += n;
    }
  };

  // 3. Video, one run of frames at a time. Each run decodes its source sequentially.
  // Every animation's picture sheet first, so no frame is drawn without its animation.
  await preloadAddons(timeline);
  await loadLookFonts();
  const captionsAt = (f) => overlaysAt(timeline, f, rate);
  const look = lookFor(project, timeline, timeline.look || project.look);
  const frameDur = 1 / fps(rate);
  let done = 0;
  // Where the time goes (ms), kept in the report: reading frames, drawing them, encoding.
  const timing = { setupMs: Math.round(performance.now() - t0), decodeMs: 0, drawMs: 0, encodeMs: 0, audioMs: 0, finishMs: 0 };
  let tick = performance.now();
  const lap = (k) => {
    const n = performance.now();
    timing[k] += n - tick;
    tick = n;
  };
  try {
    const isSplitClip = (c) => splitIn(project, c);
    // One clip's frames for a run, decoded straight to the size they are drawn at (only the
    // part that shows). AW×AH: the area it fills (the whole frame, or the top half of a split).
    const openFrames = (c, run, AW, AH) => {
      const src = c ? sources.get(c.assetId) : null;
      const framing = clipFraming(project, c, src?.asset || assets.get(c?.assetId));
      let part = null;
      let frames = null;
      if (src?.video) {
        part = visiblePart(src.video.displayWidth || src.asset.width || AW, src.video.displayHeight || src.asset.height || AH, AW, AH, framing);
        // Decoded a little larger when it pushes in, so the closest frame stays sharp.
        const grow = framing.push ? 1 + framing.push : 1;
        const size = { width: Math.min(part.crop.width, Math.round(part.size.width * grow)), height: Math.min(part.crop.height, Math.round(part.size.height * grow)) };
        const sink = new M.CanvasSink(src.video, { width: Math.max(part.size.width, size.width), height: Math.max(part.size.height, size.height), crop: part.crop, fit: 'fill', poolSize: 3 });
        const times = [];
        for (let f = run.start; f < run.end; f++) times.push(src.base + sourceSecondsAt(c, f, rate, src.asset.rate));
        frames = sink.canvasesAtTimestamps(times);
      } else if (src?.element) {
        part = visiblePart(src.element.videoWidth || AW, src.element.videoHeight || AH, AW, AH, framing);
        const times = [];
        for (let f = run.start; f < run.end; f++) times.push(sourceSecondsAt(c, f, rate, src.asset.rate));
        frames = elementFrames(src.element, times, part.size.width, part.size.height, part.crop);
      }
      let last = null;
      // One frame ahead: the next frame decodes (on the decoder's own thread) while this one
      // is drawn and encoded. The sink keeps 3 canvases, so the one being drawn is never
      // written over.
      let ahead = frames ? frames.next() : null;
      return {
        src, framing,
        async next() {
          if (ahead) {
            const n = await ahead;
            ahead = n.done ? null : frames.next();
            if (n.value) last = n.value;
          }
          return last ? { image: last.canvas, width: last.canvas.width, height: last.canvas.height, rect: part.rect } : null;
        },
        close: async () => {
          await ahead?.catch?.(() => {});
          ahead = null;
          return frames?.return?.();
        },
      };
    };
    for (const run of videoSegments(timeline, total, isSplitClip)) {
      check();
      const c = run.clip;
      const top = openFrames(c, run, W, run.under ? splitHeight(H) : H);
      const under = run.under ? openFrames(run.under, run, W, H) : null;
      const { src, framing } = top;
      for (let f = run.start; f < run.end; f++) {
        tick = performance.now();
        const img = await top.next();
        if (img && under) img.split = { src: await under.next(), f: framingAt(under.framing, run.under, f) };
        lap('decodeMs');
        // Placed with the same framing as the preview (fill/fit/blur, punch-in, pan, split).
        drawComposite(ctx, W, H, img, c ? framingAt(framing, c, f) : framing, captionsAt(f), { ...look, progress: f / total });
        lap('drawMs');
        const t = framesToSeconds(f, rate);
        await videoSource.add(t, frameDur);
        lap('encodeMs');
        await sendAudioUntil(t + 1);
        lap('audioMs');
        done++;
        if (done % 15 === 0) onProgress(0.12 + (done / total) * 0.83, `Encoding frame ${done} of ${total}${src?.element ? ` (reading “${src.asset.title}” the slower way: this browser can't decode it directly)` : ''}`);
      }
      await top.close();
      await under?.close();
    }
    await sendAudioUntil(totalSec + 1);
    onProgress(0.96, 'Finishing the file');
    tick = performance.now();
    await output.finalize();
    lap('finishMs');
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const src of sources.values()) closeSource(src);
  }

  let blob = new Blob([output.target.buffer], { type: 'video/mp4' });
  onProgress(0.98, 'Checking the result');
  const want = { W, H, totalSec, total, rate, hasAudio: !!audioSource };
  let verify = await verifyOutput(blob, want);
  // No AAC encoder here (desktop Chrome): the sound came out as Opus. Re-encode just the sound
  // to AAC so every app takes the file; keep the Opus file if anything about it goes wrong.
  let aacNote = null;
  if (verify.audioCodec === 'opus' && s.aac !== false) {
    try {
      const { soundToAac } = await import('./convert.js');
      const aac = await soundToAac(blob, { onProgress: (f, m) => onProgress(0.98 + f * 0.015, m) });
      const v2 = await verifyOutput(aac, want);
      if (v2.audioCodec === 'aac' && v2.checks.every((c) => c.ok)) {
        blob = aac;
        verify = v2;
      } else aacNote = 'The sound stayed Opus: the AAC version failed its checks.';
    } catch (e) {
      aacNote = `The sound stayed Opus (${e.message}). It plays in browsers, Android, YouTube and TikTok; for Instagram, render with the worker.`;
    }
  }
  const report = {
    format: 'creator-os-render-report',
    formatVersion: 1,
    renderer: 'browser',
    key: `browser_${uid('r').slice(2)}`,
    verified: verify.checks.every((c) => c.ok),
    projectId: project.id,
    projectTitle: project.title,
    timelineVersionId: settings.timelineVersion?.id ?? null,
    timelineVersion: settings.timelineVersion?.version ?? null,
    timelineHash: settings.timelineVersion?.hash ?? null,
    settings: { loudnessTarget: s.loudnessTarget, truePeak: s.truePeak, videoCodec: support.video, audioCodec: verify.audioCodec || support.audio, quality: 'high' },
    output: { file: settings.filename || 'render.mp4', size: blob.size, durationSec: verify.durationSec, width: verify.width, height: verify.height, rate, videoCodec: verify.videoCodec, audioCodec: verify.audioCodec },
    checks: verify.checks,
    qa: {
      loudness: { integrated: round1(loud.after), truePeak: round1(loud.truePeak) },
      loudnessCorrection: { gainDb: round1(loud.gainDb), limitedDb: round1(loud.limitedDb), before: round1(loud.before) },
      warnings: [...qaWarnings(chans, loud, s, issues), ...(aacNote ? [{ severity: 'info', code: 'opus-audio', message: aacNote }] : [])],
    },
    timing: { ...Object.fromEntries(Object.entries(timing).map(([k, v]) => [k, Math.round(v)])), totalMs: Math.round(performance.now() - t0), frames: total },
    sources: [...sources.values()].map((x) => ({ assetId: x.asset.id, title: x.asset.title, file: x.asset.filename, unchanged: true, variableRate: !!x.asset.variableRate })),
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
  };
  onProgress(1, 'Done');
  return { blob, report, codec: support.video, ext: 'mp4' };
}

const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

// Silence and clipping checks on the final mix, plus timeline QA carried over.
function qaWarnings(chans, loud, s, issues) {
  const w = [];
  const win = Math.round(SR * 0.5);
  let silentRun = 0;
  let longest = 0;
  for (let i = 0; i + win <= chans[0].length; i += win) {
    let e = 0;
    for (let j = i; j < i + win; j++) e += chans[0][j] * chans[0][j] + chans[1][j] * chans[1][j];
    const db = 10 * Math.log10(e / (2 * win) + 1e-12);
    silentRun = db < -50 ? silentRun + 0.5 : 0;
    longest = Math.max(longest, silentRun);
  }
  if (!Number.isFinite(loud.before)) w.push({ severity: 'warning', code: 'no-audio', message: 'The render has no sound.' });
  else if (longest >= 2) w.push({ severity: 'warning', code: 'silence', message: `There is ${longest.toFixed(1)} s of silence in the render.` });
  if (Number.isFinite(loud.after) && Math.abs(loud.after - s.loudnessTarget) > 1) w.push({ severity: 'warning', code: 'loudness', message: `Loudness is ${loud.after.toFixed(1)} LUFS (target ${s.loudnessTarget}). The limiter had to hold peaks down by ${loud.limitedDb.toFixed(1)} dB.` });
  if (loud.truePeak > s.truePeak + 0.3) w.push({ severity: 'warning', code: 'true-peak', message: `True peak is ${loud.truePeak.toFixed(1)} dBFS, above ${s.truePeak}.` });
  if (loud.limitedDb > 3) w.push({ severity: 'info', code: 'limited', message: `Peaks were reduced by up to ${loud.limitedDb.toFixed(1)} dB to reach the loudness target.` });
  for (const i of issues.filter((x) => x.severity === 'warning')) w.push({ severity: 'warning', code: i.code, message: i.message });
  return w;
}

async function verifyOutput(blob, { W, H, totalSec, total, rate, hasAudio }) {
  const { Input, BlobSource, ALL_FORMATS } = await lib();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const durationSec = await input.computeDuration();
    const stats = v ? await v.computePacketStats() : { packetCount: 0 };
    const width = v ? await v.getDisplayWidth() : 0;
    const height = v ? await v.getDisplayHeight() : 0;
    const checks = [
      { id: 'opens', ok: !!v, message: v ? 'The MP4 opens and has a video track.' : 'The file has no video track.' },
      { id: 'size', ok: width === W && height === H, message: `Picture is ${width}×${height} (expected ${W}×${H}).` },
      { id: 'frames', ok: Math.abs(stats.packetCount - total) <= 1, message: `${stats.packetCount} frames (expected ${total} at ${rateLabel(rate)}).` },
      { id: 'duration', ok: Math.abs(durationSec - totalSec) < 0.1, message: `Duration ${durationSec.toFixed(3)} s (expected ${totalSec.toFixed(3)} s).` },
    ];
    if (hasAudio) checks.push({ id: 'audio', ok: !!a, message: a ? 'The MP4 has a sound track.' : 'The sound track is missing.' });
    return { checks, durationSec, width, height, videoCodec: v ? await v.getCodec() : null, audioCodec: a ? await a.getCodec() : null };
  } finally {
    input.dispose();
  }
}

// Save a browser render report like an imported worker report.
export async function saveBrowserRender(project, report) {
  const rec = { id: `render_${report.key.slice(0, 24)}`, projectId: project.id, timelineVersionId: report.timelineVersionId, timelineVersion: report.timelineVersion, report, importedAt: now() };
  await put('renders', rec);
  return rec;
}

