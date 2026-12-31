// Videos the browser can't show. Phones record HEVC (H.265), and many browsers (Chrome on
// most Windows and Linux machines, Firefox) play its sound but show a black picture. This
// finds those files and converts them on this device, with ffmpeg compiled to WebAssembly,
// to H.264, which every browser plays. Frame timing and the sound are kept as they are.

let mb = null;
async function lib() {
  mb ||= await import('./vendor/mediabunny.js');
  return mb;
}

// Does a <video> element show pictures for this file? Loads it and plays it muted for up to
// timeoutMs, waiting for one decoded frame. Returns { plays, width, height, reason }.
export async function elementShowsPicture(blob, timeoutMs = 2500) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:-9999px;width:2px;height:2px;';
  document.body.append(v);
  const url = URL.createObjectURL(blob);
  try {
    const meta = await new Promise((resolve) => {
      const t = setTimeout(() => resolve('timeout'), timeoutMs * 2);
      v.addEventListener('loadedmetadata', () => { clearTimeout(t); resolve('ok'); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(t); resolve('error'); }, { once: true });
      v.src = url;
    });
    if (meta !== 'ok') return { plays: false, width: 0, height: 0, reason: meta === 'error' ? 'The browser refused the file.' : 'The browser never opened the file.' };
    // The sound plays but the picture isn't decoded: the size stays 0×0.
    if (!v.videoWidth || !v.videoHeight) return { plays: false, width: 0, height: 0, reason: 'The browser plays the sound but not the picture.' };
    if (!('requestVideoFrameCallback' in v)) return { plays: true, width: v.videoWidth, height: v.videoHeight };
    const frame = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      v.requestVideoFrameCallback(() => { clearTimeout(t); resolve(true); });
      v.play().catch(() => { clearTimeout(t); resolve(null); });
    });
    // null: autoplay was refused (can't tell); count it as playing rather than convert for nothing.
    return { plays: frame !== false, width: v.videoWidth, height: v.videoHeight, reason: frame === false ? 'No picture came out of the decoder.' : undefined };
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
    URL.revokeObjectURL(url);
  }
}

// Should this file be converted before use? Quick when WebCodecs can decode the video (then the
// element can too); otherwise it plays a moment of it to see. Returns { convert, codec, reason }.
export async function needsConversion(blob) {
  let codec = null;
  try {
    const { Input, BlobSource, ALL_FORMATS } = await lib();
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return { convert: false, codec: null };
      codec = await track.getCodec();
      if (await track.canDecode()) return { convert: false, codec };
    } finally {
      input.dispose?.();
    }
  } catch {
    // Not a container mediabunny reads: let the element decide.
  }
  const r = await elementShowsPicture(blob);
  return { convert: !r.plays, codec, reason: r.reason };
}

export function codecName(codec) {
  if (!codec) return 'this format';
  if (/^(hevc|hvc1|hev1|h265)/i.test(codec)) return 'HEVC/H.265';
  return codec.toUpperCase();
}

// The multi-thread converter (about three times faster) needs a cross-origin isolated page:
// the service worker sends those headers in Chromium browsers. Elsewhere, one thread.
export function fastConverter() {
  return typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
}
const threads = () => String(Math.max(2, Math.min(8, navigator.hardwareConcurrency || 4)));
let multi = false;
let noMulti = false; // set after the multi-thread engine ran out of memory once

// One ffmpeg per page, loaded on first use (the engine is about 31 MB, then cached).
let ffPromise = null;
async function ffmpeg() {
  ffPromise ||= (async () => {
    const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
    const base = new URL('./vendor/ffmpeg/', import.meta.url).href;
    if (fastConverter() && !noMulti) {
      const ff = new FFmpeg();
      try {
        await ff.load({ coreURL: `${base}mt/ffmpeg-core.js`, wasmURL: `${base}mt/ffmpeg-core.wasm`, workerURL: `${base}mt/ffmpeg-core.worker.js` });
        multi = true;
        return ff;
      } catch (e) {
        console.warn('Multi-thread converter unavailable, using one thread', e);
        ff.terminate();
      }
    }
    const ff = new FFmpeg();
    await ff.load({ coreURL: `${base}ffmpeg-core.js`, wasmURL: `${base}ffmpeg-core.wasm` });
    multi = false;
    return ff;
  })();
  try {
    return await ffPromise;
  } catch (e) {
    ffPromise = null;
    throw e;
  }
}

let queue = Promise.resolve();

const PIECE_FROM = 120; // seconds: longer videos are converted in pieces
const PIECE = 60; // seconds per piece
const STALL_MS = 120000; // a converter silent this long is stuck

const pictureArgs = () => [
  '-vf', "scale='min(iw,1920)':'min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2",
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '21', '-pix_fmt', 'yuv420p',
  // Capped at 12 Mbps (plenty for 1080p): a 20-minute video stays under 2 GB to store.
  '-maxrate', '12M', '-bufsize', '24M',
  ...(multi ? ['-threads', threads()] : []),
  '-fps_mode', 'passthrough',
];

/**
 * Converts a long video a minute at a time, so the converter never holds more than one minute
 * of it. Each piece's picture is converted by ffmpeg (from its exact start: every frame whose time
 * falls in the piece, so none is lost or doubled at a seam), read out and deleted; its frames are
 * then written into one MP4 at their original times. The sound is copied from the original
 * untouched when it is AAC (phones), else converted to AAC once (sound alone is small). The MP4
 * is written as it goes (fragmented MP4, which every browser plays), into a file the browser keeps
 * on disk rather than in memory. Returns a Blob (video/mp4).
 */
async function inPieces(ff, file, input, { durationSec, name, onProgress, log, clock }) {
  const { Input, BlobSource, ALL_FORMATS, EncodedPacketSink, Output, Mp4OutputFormat, AppendOnlyStreamTarget, EncodedVideoPacketSource, EncodedAudioPacketSource } = await lib();
  const src = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const parts = [];
  let pending = [];
  let pendingBytes = 0;
  const flush = () => {
    if (!pending.length) return;
    parts.push(new Blob(pending));
    pending = [];
    pendingBytes = 0;
  };
  const target = new AppendOnlyStreamTarget(new WritableStream({
    write(chunk) {
      pending.push(chunk.slice());
      pendingBytes += chunk.byteLength;
      if (pendingBytes > 16e6) flush();
    },
  }));
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 2 }), target });
  const fail = (why) => new Error(`Couldn't convert “${name}”${why ? `: ${why}` : ''}.`);
  let audioFile = null;
  try {
    const vTrack = await src.getPrimaryVideoTrack();
    const aTrack = await src.getPrimaryAudioTrack();
    // Times are kept relative to the start of the file, as ffmpeg's piece starts are.
    const zero = await src.getFirstTimestamp().catch(() => 0);
    // The picture's start against the file's (AAC sound starts a few ms early, its padding):
    // kept, so the sound stays in sync to the sample.
    const videoAt = Math.max(0, ((await vTrack?.getFirstTimestamp().catch(() => zero)) ?? zero) - zero);
    const video = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(video);
    let audio = null;
    let audioPackets = null;
    let audioConfig = null;
    let audioZero = zero;
    if (aTrack) {
      const codec = await aTrack.getCodec();
      if (codec === 'aac') {
        audioConfig = await aTrack.getDecoderConfig();
        audioPackets = new EncodedPacketSink(aTrack).packets();
      } else {
        // Not AAC: the sound alone is converted once (a few MB a minute) and copied from that.
        onProgress(0.02, `Converting the sound of ${name}`);
        clock.quiet = true;
        const code = await ff.exec(['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '192k', 'sound.m4a']);
        clock.quiet = false;
        if (code !== 0) throw fail(log.filter((l) => /error|invalid/i.test(l)).slice(-1)[0]);
        audioFile = new Input({ source: new BlobSource(new Blob([await ff.readFile('sound.m4a')])), formats: ALL_FORMATS });
        await ff.deleteFile('sound.m4a').catch(() => {});
        const t = await audioFile.getPrimaryAudioTrack();
        audioConfig = await t.getDecoderConfig();
        audioPackets = new EncodedPacketSink(t).packets();
        audioZero = 0;
      }
      if (audioConfig) {
        audio = new EncodedAudioPacketSource('aac');
        output.addAudioTrack(audio);
      }
    }
    await output.start();
    let videoConfig = null;
    let audioFirst = true;
    let nextAudio = null;
    // The sound up to `until` (seconds), in step with the picture.
    const soundUntil = async (until) => {
      if (!audio) return;
      for (;;) {
        if (!nextAudio) {
          const r = await audioPackets.next();
          if (r.done) return;
          nextAudio = r.value;
        }
        const t = nextAudio.timestamp - audioZero;
        if (t >= until) return;
        if (t >= 0) {
          await audio.add(nextAudio.clone({ timestamp: t }), audioFirst ? { decoderConfig: audioConfig } : undefined);
          audioFirst = false;
        }
        nextAudio = null;
      }
    };
    const pieces = Math.max(1, Math.ceil(durationSec / PIECE));
    let frames = 0;
    for (let k = 0; k < pieces; k++) {
      const start = k * PIECE;
      const last = k === pieces - 1;
      const pieceName = `piece${k}.mp4`;
      clock.from = start;
      onProgress(0.03 + (0.96 * start) / durationSec, `Converting ${name} so the picture plays: ${Math.round((100 * start) / durationSec)}%`);
      const code = await ff.exec([
        '-hide_banner', '-nostdin', '-y',
        '-ss', String(start), ...(last ? [] : ['-t', String(PIECE)]),
        '-i', input, '-map', '0:v:0', '-an',
        ...pictureArgs(),
        pieceName,
      ]);
      if (code !== 0) throw fail(log.filter((l) => /error|invalid|not supported|unknown/i.test(l)).slice(-2).join(' '));
      const data = await ff.readFile(pieceName);
      await ff.deleteFile(pieceName).catch(() => {});
      const piece = new Input({ source: new BlobSource(new Blob([data])), formats: ALL_FORMATS });
      try {
        const t = await piece.getPrimaryVideoTrack();
        if (!t) throw fail(`no picture in part ${k + 1}`);
        const cfg = await t.getDecoderConfig();
        // Every piece comes from the same encoder settings, so one decoder setup fits all.
        if (videoConfig && cfg?.codec !== videoConfig.codec) throw fail('the parts came out different');
        for await (const p of new EncodedPacketSink(t).packets()) {
          const at = start + p.timestamp + videoAt;
          await soundUntil(at + 0.5);
          await video.add(p.clone({ timestamp: at }), videoConfig ? undefined : { decoderConfig: cfg });
          videoConfig ||= cfg;
          frames++;
        }
      } finally {
        piece.dispose?.();
      }
    }
    await soundUntil(Infinity);
    if (!frames) throw fail('no picture came out');
    await output.finalize();
    flush();
    onProgress(1, 'Converted');
    return new Blob(parts, { type: 'video/mp4' });
  } catch (e) {
    await output.cancel?.().catch(() => {});
    throw e;
  } finally {
    src.dispose?.();
    audioFile?.dispose?.();
  }
}

/**
 * Converts a video file to H.264/AAC MP4 that every browser plays.
 * - Same frames at the same times (no frames dropped or added), so cuts, transcripts and
 *   measurements made on the original still line up.
 * - The sound is copied unchanged when MP4 can hold it, otherwise re-encoded as AAC.
 * - Pictures larger than 1920 on the long side are scaled down to 1920 (the largest size the
 *   app renders), which keeps the conversion and the file size reasonable for 4K phone clips.
 * onProgress(0..1, message). Returns a Blob (video/mp4).
 */
export function convertToH264(blob, { durationSec = 0, name = 'video', onProgress = () => {} } = {}) {
  const run = queue.then(() => convert(blob, { durationSec, name, onProgress }));
  queue = run.catch(() => {});
  return run;
}

async function convert(blob, { durationSec, name, onProgress }) {
  onProgress(0.01, 'Loading the converter (first time only)');
  const ff = await ffmpeg();
  const log = [];
  // Where ffmpeg's clock starts (a piece of a long video starts part-way), or quiet.
  const clock = { from: 0, quiet: false };
  // A converter that has gone silent (out of memory inside, or stuck) is stopped, with a clear
  // message, rather than leaving the import hanging and the video lost.
  let heard = Date.now();
  let stalled = false;
  const dog = setInterval(() => {
    if (Date.now() - heard < STALL_MS) return;
    stalled = true;
    clearInterval(dog);
    ffPromise = null;
    try { ff.terminate(); } catch { /* already gone */ }
  }, 5000);
  const onLog = ({ message }) => {
    heard = Date.now();
    log.push(message);
    if (log.length > 60) log.shift();
    const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(message);
    if (m && durationSec > 0 && !clock.quiet) {
      const t = clock.from + +m[1] * 3600 + +m[2] * 60 + +m[3];
      onProgress(Math.min(0.99, 0.03 + (0.96 * t) / durationSec), `Converting ${name} so the picture plays: ${Math.round(Math.min(100, (100 * t) / durationSec))}%`);
    }
  };
  ff.on('log', onLog);
  const dir = `/in${Date.now()}`;
  const file = blob instanceof File ? blob : new File([blob], 'input.mp4', { type: blob.type || 'video/mp4' });
  let mounted = false;
  try {
    // WORKERFS reads the file where it is, in slices, instead of copying it into memory.
    await ff.createDir(dir);
    try {
      await ff.mount('WORKERFS', { files: [file] }, dir);
      mounted = true;
    } catch {
      await ff.writeFile(`${dir}/${file.name}`, new Uint8Array(await file.arrayBuffer()));
    }
    const input = `${dir}/${file.name}`;
    // A long video in one go would be held whole in the converter's memory, then copied out of
    // it: a 10–20 minute phone video runs the tab out of memory part-way and is lost. Over two
    // minutes, it is converted a minute at a time and put back together (see inPieces).
    if (durationSec > PIECE_FROM) return await inPieces(ff, file, input, { durationSec, name, onProgress, log, clock });
    onProgress(0.03, `Converting ${name} so the picture plays`);
    const args = (audio) => [
      '-hide_banner', '-nostdin', '-y',
      '-i', input,
      '-map', '0:v:0', '-map', '0:a:0?',
      ...pictureArgs(),
      ...audio,
      '-movflags', '+faststart',
      'out.mp4',
    ];
    let code = await ff.exec(args(['-c:a', 'copy']));
    if (code !== 0) {
      onProgress(0.03, `Converting ${name} again, with the sound re-encoded`);
      code = await ff.exec(args(['-c:a', 'aac', '-b:a', '192k']));
    }
    if (code !== 0) {
      const why = log.filter((l) => /error|invalid|not supported|unknown/i.test(l)).slice(-2).join(' ');
      throw new Error(`Couldn't convert “${name}”${why ? `: ${why}` : ''}.`);
    }
    const data = await ff.readFile('out.mp4');
    await ff.deleteFile('out.mp4').catch(() => {});
    if (!data?.byteLength) throw new Error(`Converting “${name}” made an empty file.`);
    onProgress(1, 'Converted');
    return new Blob([data], { type: 'video/mp4' });
  } catch (e) {
    if (stalled) throw new Error(`Converting “${name}” stopped responding (the browser may have run short of memory). Close other tabs and try again, or export it from your phone or editor as H.264 (on iPhone: Settings › Camera › Formats › Most Compatible) and import that.`);
    if (/memory|OOM|abort/i.test(e.message || '')) {
      ffPromise = null; // the engine may be broken now; load a fresh one next time
      try { ff.terminate(); } catch { /* already gone */ }
      if (multi) {
        // Threads each need memory: try again with the one-thread engine.
        noMulti = true;
        return convert(blob, { durationSec, name, onProgress });
      }
      throw new Error(`“${name}” is too big to convert in this browser. Export it from your phone or editor as H.264 (on iPhone: Settings › Camera › Formats › Most Compatible), then import that.`);
    }
    throw e;
  } finally {
    clearInterval(dog);
    ff.off('log', onLog);
    if (mounted) await ff.unmount(dir).catch(() => {});
    else await ff.deleteFile(`${dir}/${file.name}`).catch(() => {});
    await ff.deleteDir(dir).catch(() => {});
  }
}

/**
 * Re-encodes only the sound of an MP4 to AAC; the picture is copied untouched. Browsers without
 * an AAC encoder (desktop Chrome) render with Opus sound, which some apps (Instagram uploads,
 * older Apple apps) refuse. Returns a Blob.
 */
export function soundToAac(blob, { onProgress = () => {} } = {}) {
  const run = queue.then(async () => {
    onProgress(0.05, 'Loading the converter (first time only)');
    const ff = await ffmpeg();
    const name = `render${Date.now()}.mp4`;
    await ff.writeFile(name, new Uint8Array(await blob.arrayBuffer()));
    try {
      onProgress(0.4, 'Making the sound AAC, for Instagram and iPhone');
      const code = await ff.exec(['-hide_banner', '-nostdin', '-y', '-i', name, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', 'aac.mp4']);
      if (code !== 0) throw new Error('The sound could not be converted to AAC.');
      const data = await ff.readFile('aac.mp4');
      onProgress(1, 'Sound converted');
      return new Blob([data], { type: 'video/mp4' });
    } finally {
      await ff.deleteFile(name).catch(() => {});
      await ff.deleteFile('aac.mp4').catch(() => {});
    }
  });
  queue = run.catch(() => {});
  return run;
}

/**
 * A recording made in the browser (MediaRecorder) as a file the rest of the app can edit.
 * WebM recordings have no length or seek index; ffmpeg rewrites the same streams with both
 * (nothing is re-encoded). MP4 recordings are used as they are.
 */
export function finishRecording(blob, name = 'recording') {
  if (!/webm/i.test(blob.type)) return Promise.resolve(new File([blob], `${name}.mp4`, { type: 'video/mp4' }));
  const run = queue.then(async () => {
    const ff = await ffmpeg();
    const inName = `rec${Date.now()}.webm`;
    await ff.writeFile(inName, new Uint8Array(await blob.arrayBuffer()));
    try {
      const code = await ff.exec(['-hide_banner', '-nostdin', '-y', '-i', inName, '-c', 'copy', 'fixed.webm']);
      if (code !== 0) return new File([blob], `${name}.webm`, { type: 'video/webm' });
      return new File([await ff.readFile('fixed.webm')], `${name}.webm`, { type: 'video/webm' });
    } finally {
      await ff.deleteFile(inName).catch(() => {});
      await ff.deleteFile('fixed.webm').catch(() => {});
    }
  });
  queue = run.catch(() => {});
  return run;
}
