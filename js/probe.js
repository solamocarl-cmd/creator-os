// Read exact technical facts from the file container (MP4, MOV, WebM, MKV and more):
// frame rate as a fraction from packet timing, variable frame rate, codecs, rotation and
// duration. The rate math is pure so it runs in Node tests; probeFile needs mediabunny.

import { makeRate, snapRate, STANDARD_RATES, sameRate } from './time.js';

// deltas: frame durations in container ticks; timescale: ticks per second.
// Returns { rate, exact, variable } or null.
export function rateFromTicks(deltas, timescale) {
  const d = deltas.filter((x) => Number.isFinite(x) && x > 0).map((x) => Math.round(x));
  if (d.length < 2 || !(timescale > 0)) return null;
  const counts = new Map();
  for (const x of d) counts.set(x, (counts.get(x) || 0) + 1);
  let mode = d[0];
  for (const [x, n] of counts) if (n > counts.get(mode)) mode = x;
  const share = counts.get(mode) / d.length;
  const sorted = [...d].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)];
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  // Millisecond timescales (WebM/MKV) round 33.37 ms frames to 33 or 34 ticks, so a
  // one-tick wobble is rounding, not a variable rate.
  const tolerance = timescale <= 1000 ? 1 : 0;
  const variable = p90 - p10 > tolerance && p90 / p10 > 1.08;
  if (!variable && share >= 0.9 && timescale > 1000) {
    const rate = makeRate(timescale, mode);
    // 90000/3003 reduces to 30000/1001 already; keep odd but exact rates as they are.
    return { rate, exact: true, variable: false };
  }
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const measured = timescale / (variable ? p10 || mean : mean);
  const rate = snapRate(measured);
  const standard = STANDARD_RATES.some((r) => sameRate(r, rate));
  return { rate, exact: !variable && standard && timescale <= 1000, variable };
}

let mb = null;
async function lib() {
  mb ||= await import('./vendor/mediabunny.js');
  return mb;
}

// Probe a Blob/File. Returns null when the container can't be read here.
export async function probeFile(blob, { packets = 240 } = {}) {
  const { Input, BlobSource, ALL_FORMATS, EncodedPacketSink } = await lib();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const out = {
      container: (await input.getFormat()).name,
      durationSec: await input.computeDuration(),
      hasAudio: !!audio,
      audioCodec: audio ? await audio.getCodec() : null,
      video: null,
    };
    if (video) {
      const timescale = video.timeResolution;
      const sink = new EncodedPacketSink(video);
      const deltas = [];
      let n = 0;
      for await (const p of sink.packets(undefined, undefined, { metadataOnly: true })) {
        if (p.duration > 0) deltas.push(p.duration * timescale);
        if (++n >= packets) break;
      }
      out.video = {
        codec: await video.getCodec(),
        width: await video.getDisplayWidth(),
        height: await video.getDisplayHeight(),
        rotation: await video.getRotation(),
        timescale,
        rate: rateFromTicks(deltas, timescale),
        canDecode: await video.canDecode(),
      };
    }
    return out;
  } catch (e) {
    console.warn('Container probe failed', e);
    return null;
  } finally {
    input.dispose();
  }
}
