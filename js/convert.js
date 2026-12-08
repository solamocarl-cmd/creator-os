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
  const onLog = ({ message }) => {
    log.push(message);
    if (log.length > 60) log.shift();
    const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(message);
    if (m && durationSec > 0) {
      const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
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
    onProgress(0.03, `Converting ${name} so the picture plays`);
    const args = (audio) => [
      '-hide_banner', '-nostdin', '-y',
      '-i', input,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale='min(iw,1920)':'min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '21', '-pix_fmt', 'yuv420p',
      ...(multi ? ['-threads', threads()] : []),
      '-fps_mode', 'passthrough',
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
