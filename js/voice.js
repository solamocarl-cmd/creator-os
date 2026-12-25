// Voice cleanup for the talking track (your recording's own sound, never the music): rumble
// cut, a gentle gate that lowers the room noise between words, a little less mud, a little
// more presence, and a compressor so every word comes through at the same level. Loudness is
// evened out afterwards as before (loudness.js). The same settings drive the browser render
// (Web Audio) and the FFmpeg worker (its own filters), so both sound alike.

export const VOICE = {
  highpassHz: 80,
  mud: { hz: 300, db: -2.5, q: 1 },
  presence: { hz: 3200, db: 2.5, q: 1 },
  comp: { thresholdDb: -24, kneeDb: 6, ratio: 3, attackSec: 0.005, releaseSec: 0.12 },
  gate: { windowSec: 0.01, aboveFloorDb: 8, rangeDb: -12, attackSec: 0.005, releaseSec: 0.08, holdSec: 0.03 },
};

/** Whether a timeline's voice is cleaned (on unless you turned it off). */
export function voiceClean(timeline) {
  return timeline?.voice?.clean !== false;
}

const db = (x) => 10 ** (x / 20);

/**
 * Gentle noise gate on one channel's samples, in place: finds the room's noise floor (the
 * quietest stretches) and lowers what stays near it by up to rangeDb, opening fast for words
 * and closing slowly so endings aren't clipped. Short clips (under half a second) are left.
 * Returns how far it lowered the quiet parts on average (dB, ≤ 0). Pure (no Web Audio).
 */
export function gateSamples(data, sampleRate, opts = VOICE.gate) {
  const win = Math.max(1, Math.round(opts.windowSec * sampleRate));
  const n = Math.floor(data.length / win);
  if (n < 50) return 0;
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * win; j < (i + 1) * win; j++) s += data[j] * data[j];
    rms[i] = Math.sqrt(s / win);
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.1)];
  const loud = sorted[Math.floor(n * 0.9)];
  // No real floor (silence, or speech all the way through): leave it.
  if (!(floor > 1e-5) || loud < floor * db(opts.aboveFloorDb + 6)) return 0;
  const open = floor * db(opts.aboveFloorDb);
  const hold = Math.max(1, Math.round(opts.holdSec / opts.windowSec));
  // Per window: open (1) when anything near it is above the threshold, else the range.
  const want = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let on = false;
    for (let k = Math.max(0, i - hold); k <= Math.min(n - 1, i + hold) && !on; k++) on = rms[k] >= open;
    want[i] = on ? 1 : db(opts.rangeDb);
  }
  const up = 1 - Math.exp(-opts.windowSec / opts.attackSec);
  const down = 1 - Math.exp(-opts.windowSec / opts.releaseSec);
  let g = want[0];
  let lowered = 0;
  let quiet = 0;
  let prev = g;
  for (let i = 0; i < n; i++) {
    g += (want[i] - g) * (want[i] > g ? up : down);
    // Ramp sample by sample from the last window's gain: no steps, no clicks.
    for (let j = 0; j < win; j++) data[i * win + j] *= prev + ((g - prev) * j) / win;
    prev = g;
    if (want[i] < 1) {
      lowered += 20 * Math.log10(Math.max(1e-4, g));
      quiet++;
    }
  }
  for (let j = n * win; j < data.length; j++) data[j] *= g;
  return quiet ? Math.round((lowered / quiet) * 10) / 10 : 0;
}

/** The Web Audio chain for the voice: input node → … → returned output node. */
export function voiceChain(ctx, input) {
  const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: VOICE.highpassHz, Q: 0.707 });
  const mud = new BiquadFilterNode(ctx, { type: 'peaking', frequency: VOICE.mud.hz, Q: VOICE.mud.q, gain: VOICE.mud.db });
  const pres = new BiquadFilterNode(ctx, { type: 'peaking', frequency: VOICE.presence.hz, Q: VOICE.presence.q, gain: VOICE.presence.db });
  const c = VOICE.comp;
  const comp = new DynamicsCompressorNode(ctx, { threshold: c.thresholdDb, knee: c.kneeDb, ratio: c.ratio, attack: c.attackSec, release: c.releaseSec });
  // Make up about half of what the compressor takes off loud words.
  const makeup = new GainNode(ctx, { gain: db(3) });
  input.connect(hp).connect(mud).connect(pres).connect(comp).connect(makeup);
  return makeup;
}

/** The same for FFmpeg (the worker): appended to a voice clip's audio filters. */
export function voiceFilters() {
  const c = VOICE.comp;
  return [
    `highpass=f=${VOICE.highpassHz}`,
    // FFT noise reduction for the room's hiss (stronger than the app's gate, same intent).
    'afftdn=nr=10:nf=-45:tn=1',
    `equalizer=f=${VOICE.mud.hz}:t=q:w=${VOICE.mud.q}:g=${VOICE.mud.db}`,
    `equalizer=f=${VOICE.presence.hz}:t=q:w=${VOICE.presence.q}:g=${VOICE.presence.db}`,
    `acompressor=threshold=${db(c.thresholdDb).toFixed(4)}:ratio=${c.ratio}:attack=${c.attackSec * 1000}:release=${c.releaseSec * 1000}:knee=${db(c.kneeDb).toFixed(3)}:makeup=${db(3).toFixed(3)}`,
  ].join(',');
}
