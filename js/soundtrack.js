// A soundtrack made for one edit: background music in the mood of the video, sound effects on
// the moments that carry the edit (the cut out of the hook, a cutaway, the title, the call to
// action), mixed with the music turned down while someone speaks. Everything is synthesized
// here, so there is nothing to license and it works offline. Pure (Node tests): numbers in,
// samples out. The app writes the result as a WAV file and puts it on the audio track.

export const SR = 44100;

// ---- Moods and themes ------------------------------------------------------------------

export const MOODS = [
  { id: 'chill', label: 'Chill', hint: 'Soft keys and a laid-back beat. Cozy, everyday, how-to.' },
  { id: 'upbeat', label: 'Upbeat', hint: 'A bright, steady pulse. Tips, fitness, energy.' },
  { id: 'cinematic', label: 'Cinematic', hint: 'Wide pads and a slow build. Stories, travel, big moments.' },
  { id: 'tension', label: 'Tension', hint: 'A driving minor pulse. Opinions, problems, the truth about…' },
  { id: 'playful', label: 'Playful', hint: 'Bouncy marimba and snaps. Funny and relatable.' },
  { id: 'bright', label: 'Bright', hint: 'Clean piano stabs. Products, offers, news.' },
  { id: 'gentle', label: 'Gentle', hint: 'A quiet plucked guitar-like pattern, no drums. Calm and personal.' },
];

const GOAL_MOOD = { teach: 'upbeat', story: 'cinematic', sell: 'bright', opinion: 'tension', update: 'bright', entertain: 'playful', tidy: 'gentle' };

const TOPIC_MOODS = [
  ['chill', /\b(coffee|tea|morning|cozy|cosy|relax\w*|calm|study|studying|home|routine|kitchen|cook\w*|recipe|bake|baking|plants?|book|reading|rain|sunday|slow)\b/gi],
  ['upbeat', /\b(gym|workout|train\w*|run|running|sport\w*|energy|fast|quick|hack\w*|productiv\w*|tips?|level up|grind|goal|motivat\w*|challenge)\b/gi],
  ['cinematic', /\b(travel\w*|trip|journey|city|night|sunset|sunrise|mountains?|ocean|sea|beach|skyline|adventure|explore\w*|story|remember|years? ago|life|dream)\b/gi],
  ['tension', /\b(truth|wrong|mistakes?|problem|scam|never|stop|danger\w*|warning|secret|nobody|lie|lies|myth|unpopular|honest\w*)\b/gi],
  ['playful', /\b(funny|lol|haha|prank|weird|cats?|dogs?|pets?|kids?|oops|fail|silly|pov|when you|me when|literally)\b/gi],
  ['bright', /\b(new|launch\w*|product|offer|sale|deal|discount|business|money|price|brand|announc\w*|update|available|shop|today only)\b/gi],
  ['gentle', /\b(grateful|thank\w*|love|family|healing|mental health|feel\w*|journal\w*|quiet|peace\w*|soft)\b/gi],
];

/**
 * The mood for a video, from what it is for and what is said in it.
 * Returns { mood, why, scores }.
 */
export function themeFor({ goal = null, text = '', brief = '' } = {}) {
  const scores = Object.fromEntries(MOODS.map((m) => [m.id, 0]));
  const why = [];
  const base = goal ? GOAL_MOOD[goal] : null;
  if (base) scores[base] += 2.5;
  const all = `${brief}\n${text}`;
  const hits = {};
  for (const [mood, re] of TOPIC_MOODS) {
    const m = all.match(re) || [];
    if (m.length) {
      scores[mood] += Math.min(3, m.length * 0.75);
      hits[mood] = [...new Set(m.map((x) => x.toLowerCase()))].slice(0, 3);
    }
  }
  const mood = Object.entries(scores).sort((a, b) => b[1] - a[1] || (a[0] === (base || 'chill') ? -1 : b[0] === (base || 'chill') ? 1 : 0))[0];
  const id = mood[1] > 0 ? mood[0] : 'chill';
  if (base === id) why.push(`it suits a video that is meant to ${goalVerb(goal)}`);
  if (hits[id]) why.push(`you talk about ${hits[id].map((w) => `“${w}”`).join(', ')}`);
  if (!why.length) why.push('it sits quietly under talking without pulling attention');
  return { mood: id, why: `${MOODS.find((m) => m.id === id).label} music, because ${why.join(' and ')}.`, scores };
}

function goalVerb(g) {
  return { teach: 'teach', story: 'tell a story', sell: 'sell or promote', opinion: 'share an opinion', update: 'share news', entertain: 'entertain', tidy: 'stay calm and personal' }[g] || 'inform';
}

// ---- Small DSP helpers -----------------------------------------------------------------

// A seeded random generator, so the same video gets the same music.
export function rng(seed) {
  let s = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function hashSeed(text) {
  let h = 2166136261;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const TAU = Math.PI * 2;

// Adds a mono voice into a stereo buffer at a position with equal-power panning.
function addVoice(L, R, at, voice, gain = 1, pan = 0) {
  const l = Math.cos(((pan + 1) * Math.PI) / 4) * gain;
  const r = Math.sin(((pan + 1) * Math.PI) / 4) * gain;
  const start = Math.round(at);
  const skip = Math.max(0, -start); // a voice that started before the music did
  const n = Math.min(voice.length, L.length - start);
  for (let i = skip; i < n; i++) {
    L[start + i] += voice[i] * l;
    R[start + i] += voice[i] * r;
  }
}

// Chamberlin state-variable filter over a buffer; cutoff may be a function of position (0..1).
function svf(buf, cutoff, q = 0.7, mode = 'band') {
  let low = 0;
  let band = 0;
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    const fc = typeof cutoff === 'function' ? cutoff(i / buf.length) : cutoff;
    const f = 2 * Math.sin((Math.PI * Math.min(fc, SR / 6)) / SR);
    low += f * band;
    const high = buf[i] - low - q * band;
    band += f * high;
    out[i] = mode === 'low' ? low : mode === 'high' ? high : band;
  }
  return out;
}

function noise(n, rand) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = rand() * 2 - 1;
  return b;
}

// ---- Instruments (each returns a mono Float32Array) ------------------------------------

// One cycle of a waveform in a table, read with a phase accumulator (much faster than sin()).
const TABLE = 4096;
function table(harmonics) {
  const t = new Float32Array(TABLE + 1);
  for (let i = 0; i <= TABLE; i++) {
    let v = 0;
    for (const [h, a] of harmonics) v += a * Math.sin((TAU * h * i) / TABLE + h);
    t[i] = v;
  }
  return t;
}
const SINE = table([[1, 1]]);
const PAD_WAVE = table([1, 2, 3, 4, 5].map((h) => [h, 1 / (h * h)]));
const read = (tab, ph) => {
  const x = (ph - Math.floor(ph)) * TABLE;
  const i = x | 0;
  return tab[i] + (tab[i + 1] - tab[i]) * (x - i);
};

function epiano(f, dur, vel = 1) {
  const n = Math.round((dur + 1.2) * SR);
  const b = new Float32Array(n);
  const d1 = Math.exp(-0.9 / SR);
  const d2 = Math.exp(-3 / SR);
  const d3 = Math.exp(-6 / SR);
  const rel = Math.exp(-6 / SR);
  let e1 = 1;
  let e2 = 0.32;
  let e3 = 0.08;
  let r = 1;
  const inc = f / SR;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const ph = inc * i;
    if (t > dur) r *= rel;
    const att = t < 0.005 ? t / 0.005 : 1;
    const trem = 1 + 0.08 * read(SINE, 4.5 * t);
    b[i] = vel * att * r * trem * (e1 * read(SINE, ph) + e2 * read(SINE, 2 * ph) + e3 * read(SINE, 3 * ph));
    e1 *= d1;
    e2 *= d2;
    e3 *= d3;
  }
  return b;
}

function pad(f, dur, vel = 1) {
  const att = Math.min(1.2, dur * 0.4);
  const n = Math.round((dur + 1.5) * SR);
  const b = new Float32Array(n);
  const det = [0.997 * f / SR, f / SR, 1.004 * f / SR];
  const rel = Math.exp(-2.5 / SR);
  let r = 1;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (t > dur) r *= rel;
    const env = (t < att ? t / att : 1) * r;
    b[i] = (vel * env * (read(PAD_WAVE, det[0] * i) + read(PAD_WAVE, det[1] * i + 0.31) + read(PAD_WAVE, det[2] * i + 0.67))) / 3;
  }
  return b;
}

// Karplus-Strong plucked string: a noise burst through a damped delay line.
function pluck(f, dur, vel = 1, rand = Math.random, bright = 0.5) {
  const n = Math.round((dur + 0.8) * SR);
  const p = Math.max(2, Math.round(SR / f));
  const line = new Float32Array(p);
  for (let i = 0; i < p; i++) line[i] = rand() * 2 - 1;
  const b = new Float32Array(n);
  let k = 0;
  const damp = 0.996 - (1 - bright) * 0.004;
  for (let i = 0; i < n; i++) {
    const a = line[k];
    const c = line[(k + 1) % p];
    line[k] = damp * (bright * a + (1 - bright) * 0.5 * (a + c));
    b[i] = a * vel * (i / SR > dur ? Math.exp(-(i / SR - dur) * 8) : 1);
    k = (k + 1) % p;
  }
  return svf(b, 4200, 0.9, 'low');
}

function marimba(f, vel = 1) {
  const n = Math.round(0.6 * SR);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    b[i] = vel * Math.min(1, t / 0.002) * (Math.sin(TAU * f * t) * Math.exp(-t * 9) + 0.35 * Math.sin(TAU * 4 * f * t) * Math.exp(-t * 30));
  }
  return b;
}

function bass(f, dur, vel = 1) {
  const n = Math.round((dur + 0.15) * SR);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.008) * Math.exp(-t * 1.2) * (t > dur ? Math.exp(-(t - dur) * 30) : 1);
    b[i] = vel * env * (Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * 2 * f * t));
  }
  return b;
}

function kick(vel = 1) {
  const n = Math.round(0.35 * SR);
  const b = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 45 + 110 * Math.exp(-t * 28);
    ph += (TAU * f) / SR;
    b[i] = vel * Math.sin(ph) * Math.exp(-t * 9) * Math.min(1, t / 0.001);
  }
  return b;
}

function snare(vel = 1, rand = Math.random) {
  const n = Math.round(0.22 * SR);
  const nz = svf(noise(n, rand), 2600, 0.8, 'band');
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    b[i] = vel * (nz[i] * 1.6 * Math.exp(-t * 18) + 0.4 * Math.sin(TAU * 185 * t) * Math.exp(-t * 30));
  }
  return b;
}

function hat(vel = 1, rand = Math.random, len = 0.05) {
  const n = Math.round(len * SR);
  const nz = svf(noise(n, rand), 8000, 0.6, 'high');
  for (let i = 0; i < n; i++) nz[i] *= vel * Math.exp(-(i / SR) * (3 / len));
  return nz;
}

function clap(vel = 1, rand = Math.random) {
  const n = Math.round(0.2 * SR);
  const nz = svf(noise(n, rand), 1500, 0.9, 'band');
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const bursts = [0, 0.011, 0.022].reduce((a, o) => a + (t >= o ? Math.exp(-(t - o) * 70) : 0), 0) + Math.exp(-t * 14) * 0.6;
    b[i] = vel * nz[i] * 2 * bursts;
  }
  return b;
}

// ---- Music -----------------------------------------------------------------------------

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PROGS = {
  major: [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4], [3, 0, 4, 5], [0, 3, 5, 4]],
  minor: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 5, 3, 4]],
};

// Chord tones (MIDI) for a degree of the scale: root, third, fifth and, for warm moods, the seventh.
function chord(rootMidi, scale, degree, seventh) {
  const tone = (k) => rootMidi + scale[(degree + k) % 7] + 12 * Math.floor((degree + k) / 7);
  const notes = [tone(0), tone(2), tone(4)];
  if (seventh) notes.push(tone(6));
  return notes;
}

// pump: how much the music ducks under each kick (the "sidechain" pulse of produced tracks).
// lead: the instrument of the tune played where nobody talks.
const STYLE = {
  chill: { bpm: 78, scale: 'major', swing: 0.14, seventh: true, pump: 0.18, lead: 'epiano' },
  upbeat: { bpm: 116, scale: 'major', swing: 0, seventh: false, pump: 0.38, lead: 'pluck' },
  cinematic: { bpm: 72, scale: 'minor', swing: 0, seventh: false, pump: 0, lead: null },
  tension: { bpm: 92, scale: 'minor', swing: 0, seventh: false, pump: 0.3, lead: null },
  playful: { bpm: 120, scale: 'major', swing: 0.1, seventh: false, pump: 0.22, lead: 'marimba' },
  bright: { bpm: 104, scale: 'major', swing: 0, seventh: true, pump: 0.28, lead: 'epiano' },
  gentle: { bpm: 88, scale: 'major', swing: 0, seventh: true, pump: 0, lead: 'pluck' },
};

// A crash cymbal: bright noise with a long tail and a few metallic partials.
function crash(vel = 1, rand = Math.random) {
  const n = Math.round(1.6 * SR);
  const nz = svf(noise(n, rand), 6500, 0.5, 'high');
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const metal = 0.15 * (Math.sin(TAU * 3180 * t) + Math.sin(TAU * 4630 * t) + Math.sin(TAU * 5910 * t));
    b[i] = vel * (nz[i] * 0.9 + metal * Math.exp(-t * 3)) * Math.exp(-t * 2.2) * Math.min(1, t / 0.002);
  }
  return b;
}

// A noise sweep that rises into a moment (the bar before the beat drops).
function riser(dur, vel = 1, rand = Math.random) {
  const n = Math.max(1, Math.round(dur * SR));
  const sw = svf(noise(n, rand), (x) => 300 + 7500 * x * x, 1.2, 'band');
  for (let i = 0; i < n; i++) sw[i] *= vel * (i / n) ** 2 * 1.4;
  return sw;
}

// A short tune over two bars, on steps of sixteenths, built from the chords: { step, k (chord
// tone index), oct } repeated with a variation on the second half.
function motif(rand) {
  const rhythms = [[0, 3, 6, 8, 10], [0, 2, 4, 7, 10, 12], [0, 4, 6, 8, 12, 14], [2, 4, 8, 11, 14]];
  const r = rhythms[Math.floor(rand() * rhythms.length)];
  const a = r.map((s) => ({ step: s, k: Math.floor(rand() * 3), oct: rand() < 0.25 ? 1 : 0 }));
  const b = a.map((x, i) => (i === a.length - 1 ? { ...x, k: 0 } : { ...x, k: (x.k + 1) % 3 }));
  return [a, b];
}

/**
 * Music in a mood, exactly durationSec long, arranged around the edit.
 * opts.drop: the moment the video really starts (the cut out of the opening line), in
 *   seconds. The beat lines up so a bar starts exactly there: before it the music is quiet
 *   (harmony only), a riser and a drum fill lead in, and the full beat drops on the cut.
 * opts.speech: [[a, b]] seconds of talking. The tune only plays where nobody talks.
 * It ends on the home chord, on a beat about 1.4 s before the end, and rings out.
 * Returns { L, R, bpm, bars, key, progression, origin, dropAt, endAt }.
 */
export function makeMusic(mood, durationSec, { seed = 1, drop = null, speech = [] } = {}) {
  const st = STYLE[mood] || STYLE.chill;
  const rand = rng(seed);
  const scale = st.scale === 'minor' ? MINOR : MAJOR;
  const progs = PROGS[st.scale];
  const prog = progs[Math.floor(rand() * progs.length)];
  const key = 55 + Math.floor(rand() * 8); // G3..D4
  const n = Math.max(1, Math.round(durationSec * SR));
  const beat = 60 / st.bpm;
  const bar = beat * 4;
  const step = beat / 4;
  // The grid: a bar line on the drop (the music starts mid-bar if it has to), else at 0.
  const useDrop = drop != null && drop >= bar * 0.5 && drop <= durationSec - bar;
  const origin = useDrop ? drop - Math.ceil(drop / bar) * bar : 0;
  const dropBar = useDrop ? Math.round((drop - origin) / bar) : (durationSec > bar * 3 ? 1 : 0);
  // The last hit: the home chord on a beat, leaving about 1.4 s to ring out.
  const endAt = Math.max(bar, origin + Math.floor((durationSec - Math.min(1.4, durationSec / 4) - origin) / beat) * beat);
  const bars = Math.ceil((endAt - origin) / bar);
  const tOf = (b, s) => origin + b * bar + s * step + (s % 2 === 1 ? st.swing * step : 0);
  const at = (b, s) => tOf(b, s) * SR;

  // Buses: drums, music (pumped by the kick), and a reverb send.
  const bus = { dL: new Float32Array(n), dR: new Float32Array(n), mL: new Float32Array(n), mR: new Float32Array(n), rL: new Float32Array(n), rR: new Float32Array(n) };
  const kicks = [];
  const play = (v, t, g, p, amount = 0, drums = false) => {
    if (t / SR >= endAt - 0.01) return; // nothing new after the last hit
    if (drums) addVoice(bus.dL, bus.dR, t, v, g, p);
    else addVoice(bus.mL, bus.mR, t, v, g, p);
    if (amount) addVoice(bus.rL, bus.rR, t, v, g * amount, p);
  };
  const drum = (v, t, g, p, amount = 0) => play(v, t, g, p, amount, true);
  const kickAt = (t, vel) => {
    if (t / SR >= endAt - 0.01) return;
    drum(kick(vel), t, 1, 0);
    kicks.push(t / SR);
  };
  // Is someone talking during [a, b] seconds (more than a third of it)?
  const talking = (a, b) => speech.reduce((s, [x, y]) => s + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0) > (b - a) / 3;
  const [motA, motB] = motif(rand);

  for (let b = 0; b < bars; b++) {
    const deg = prog[(b - dropBar + prog.length * 64) % prog.length];
    const ch = chord(key, scale, deg, st.seventh);
    const root = ch[0] - 24;
    const intro = b < dropBar; // before the drop: harmony only, quieter
    const leadIn = useDrop && b === dropBar - 1; // the bar into the drop
    const inSection = b - dropBar; // bars since the drop
    const phraseEnd = !intro && inSection % 4 === 3 && b < bars - 1; // a fill into the next phrase
    const drums = !intro;
    const t0 = at(b, 0);
    const soft = intro ? 0.6 : 1;

    if (mood === 'chill') {
      for (const m of ch) play(epiano(hz(m), bar * 0.45, 0.3 * soft), t0 + rand() * 300, 1, (m % 5) / 5 - 0.4, 0.35);
      for (const m of ch) play(epiano(hz(m), bar * 0.45, 0.2 * soft), at(b, 8) + rand() * 300, 1, (m % 5) / 5 - 0.4, 0.35);
      if (drums) {
        for (const s of [0, 7, 10]) kickAt(at(b, s), 0.5);
        for (const s of [4, 12]) drum(snare(0.35, rand), at(b, s), 1, 0.1, 0.2);
        for (let s = 0; s < 16; s += 2) drum(hat(0.12 + rand() * 0.05, rand), at(b, s), 1, 0.3);
        play(bass(hz(root), beat * 1.8, 0.38), at(b, 0), 1, 0);
        play(bass(hz(root + 7), beat * 1.5, 0.3), at(b, 10), 1, 0);
      }
    } else if (mood === 'upbeat') {
      play(pad(hz(ch[0]), bar, 0.12), t0, 1, -0.3, 0.4);
      play(pad(hz(ch[2]), bar, 0.1), t0, 1, 0.3, 0.4);
      const arp = [...ch, ch[1] + 12];
      for (let s = 0; s < 16; s += 2) play(pluck(hz(arp[(s / 2) % arp.length] + 12), step * 1.5, 0.35 * soft, rand, 0.6), at(b, s), 1, (s % 4 ? 0.35 : -0.35), 0.3);
      if (drums) {
        for (const s of [0, 4, 8, 12]) kickAt(at(b, s), 0.55);
        for (const s of [4, 12]) drum(clap(0.4, rand), at(b, s), 1, 0, 0.3);
        for (const s of [2, 6, 10, 14]) drum(hat(0.22, rand, 0.07), at(b, s), 1, 0.25);
        for (const s of [2, 6, 10, 14]) play(bass(hz(root), step * 1.6, 0.4), at(b, s), 1, 0);
      }
    } else if (mood === 'cinematic') {
      for (const m of ch) play(pad(hz(m), bar, 0.15 * (intro ? 0.8 : 1)), t0, 1, (m % 3) / 2 - 0.5, 0.6);
      play(bass(hz(root), bar * 0.95, 0.45 * soft), t0, 1, 0);
      if (!intro) for (const s of [0, 6, 8, 14]) if (rand() < 0.8) play(pluck(hz(ch[Math.floor(rand() * ch.length)] + 12), step * 3, 0.25, rand, 0.4), at(b, s), 1, rand() - 0.5, 0.6);
      if (drums && (b % 2 === 1 || inSection === 0)) kickAt(at(b, 0), 0.32);
      if (drums && inSection >= 4) for (const s of [0, 3, 8, 11]) drum(snare(0.12, rand), at(b, s), 1, 0, 0.5); // the build
    } else if (mood === 'tension') {
      for (const m of ch.slice(0, 3)) play(pad(hz(m), bar, 0.06), t0, 1, (m % 3) / 2 - 0.5, 0.5);
      for (let s = 0; s < 16; s += 2) play(bass(hz(root + (s === 14 ? 1 : 0)), step * 1.4, 0.36 * soft), at(b, s), 1, 0);
      if (drums) {
        for (const s of [0, 10]) kickAt(at(b, s), 0.52);
        drum(snare(0.3, rand), at(b, 8), 1, 0, 0.4);
        for (let s = 0; s < 16; s++) drum(hat(s % 4 === 2 ? 0.2 : 0.08, rand, 0.03), at(b, s), 1, 0.35);
      }
    } else if (mood === 'playful') {
      for (const s of [0, 3, 6, 8, 11, 14]) play(marimba(hz(ch[Math.floor(rand() * ch.length)] + 12), 0.35 * soft), at(b, s), 1, rand() - 0.5, 0.2);
      if (drums) {
        for (const s of [0, 6, 8, 14]) play(bass(hz(s >= 8 ? root + 7 : root), step * 1.2, 0.36), at(b, s), 1, 0);
        for (const s of [0, 8]) kickAt(at(b, s), 0.44);
        for (const s of [4, 12]) drum(clap(0.3, rand), at(b, s), 1, 0.2);
      } else for (const m of ch) play(marimba(hz(m), 0.25), t0, 1, 0);
    } else if (mood === 'bright') {
      for (const s of [0, 3, 6, 8, 11, 14]) for (const m of ch) play(epiano(hz(m + 12), step * 1.2, 0.1 * soft), at(b, s), 1, (m % 4) / 3 - 0.5, 0.25);
      play(pad(hz(ch[0]), bar, 0.05), t0, 1, 0, 0.4);
      if (drums) {
        for (const s of [0, 8]) kickAt(at(b, s), 0.52);
        for (const s of [4, 12]) drum(clap(0.32, rand), at(b, s), 1, 0, 0.25);
        for (let s = 0; s < 16; s += 2) drum(hat(0.14, rand), at(b, s), 1, 0.3);
        for (const s of [0, 6, 8]) play(bass(hz(root), step * 2.5, 0.36), at(b, s), 1, 0);
      }
    } else {
      // gentle
      const arp = [ch[0], ch[2], ch[1] + 12, ch[2], ch[3] ?? ch[0] + 12, ch[2]];
      for (let s = 0; s < 16; s += 2) play(pluck(hz(arp[(s / 2) % arp.length]), step * 4, 0.3 * soft, rand, 0.35), at(b, s), 1, (s % 4 ? 0.3 : -0.3), 0.5);
      play(pad(hz(ch[0] - 12), bar, 0.05), t0, 1, 0, 0.5);
      if (drums) for (let s = 2; s < 16; s += 4) drum(hat(0.05, rand, 0.09), at(b, s), 1, 0.4);
    }

    // The tune, only where nobody talks (before you start, in long pauses, after you finish).
    if (st.lead && !intro && !talking(tOf(b, 0), tOf(b, 16))) {
      const mot = inSection % 2 === 0 ? motA : motB;
      for (const x of mot) {
        const m = ch[x.k] + 12 + 12 * x.oct;
        const v = st.lead === 'marimba' ? marimba(hz(m), 0.3) : st.lead === 'epiano' ? epiano(hz(m), step * 2, 0.22) : pluck(hz(m), step * 2, 0.3, rand, 0.7);
        play(v, at(b, x.step), 1, 0.15, 0.35);
      }
    }
    // A riser and a drum roll into the drop; a fill at the end of each 4-bar phrase.
    if (leadIn && mood !== 'gentle') {
      play(riser(bar, 0.16, rand), t0, 1, 0, 0.4);
      for (let s = 8; s < 16; s++) drum(snare(0.06 + 0.02 * (s - 8), rand), at(b, s), 1, 0.05, 0.3);
    } else if (phraseEnd && drums && mood !== 'gentle' && mood !== 'cinematic') {
      for (const s of [12, 13, 14, 15]) drum(snare(0.12 + 0.03 * (s - 12), rand), at(b, s), 1, 0.05, 0.2);
    }
    // A crash where the beat drops and at the start of each 8-bar section.
    if (!intro && inSection % 8 === 0 && mood !== 'gentle' && (useDrop || inSection > 0)) drum(crash(inSection === 0 ? 0.22 : 0.14, rand), t0, 1, -0.2, 0.3);
  }

  // The ending: the home chord on the last hit, ringing out.
  const home = chord(key, scale, 0, st.seventh);
  const endT = endAt * SR;
  const ring = Math.max(0.5, durationSec - endAt);
  for (const m of home) addVoice(bus.mL, bus.mR, endT, mood === 'playful' ? marimba(hz(m), 0.3) : mood === 'gentle' ? pluck(hz(m), ring, 0.3, rand, 0.35) : epiano(hz(m), ring, 0.25), 1, (m % 5) / 5 - 0.4);
  for (const m of home) addVoice(bus.rL, bus.rR, endT, pad(hz(m), ring * 0.6, 0.08), 1, (m % 3) / 2 - 0.5);
  addVoice(bus.mL, bus.mR, endT, bass(hz(home[0] - 24), ring * 0.8, 0.35), 1, 0);
  if (mood !== 'gentle') {
    addVoice(bus.dL, bus.dR, endT, kick(0.45), 1, 0);
    addVoice(bus.dL, bus.dR, endT, crash(0.16, rand), 1, 0.2);
  }

  // The pump: the music dips under each kick and swells back, like a produced track.
  if (st.pump && kicks.length) {
    const env = new Float32Array(n).fill(1);
    for (const k of kicks) {
      const i0 = Math.max(0, Math.round(k * SR));
      const len = Math.min(n - i0, Math.round(beat * 0.9 * SR));
      for (let i = 0; i < len; i++) env[i0 + i] = Math.min(env[i0 + i], 1 - st.pump * Math.exp(-(i / SR) / (beat * 0.22)));
    }
    for (let i = 0; i < n; i++) {
      bus.mL[i] *= env[i];
      bus.mR[i] *= env[i];
    }
  }
  // Width: a little more side signal on the music, none on the drums (they stay centred).
  for (let i = 0; i < n; i++) {
    const mid = (bus.mL[i] + bus.mR[i]) / 2;
    const side = (bus.mL[i] - bus.mR[i]) / 2;
    bus.mL[i] = mid + side * 1.35;
    bus.mR[i] = mid - side * 1.35;
  }
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const wet = reverb(bus.rL, bus.rR);
  for (let i = 0; i < n; i++) {
    L[i] = bus.mL[i] + bus.dL[i] + wet.L[i] * 0.5;
    R[i] = bus.mR[i] + bus.dR[i] + wet.R[i] * 0.5;
  }
  master([L, R]);
  // Fade in over 0.4 s (or 0.05 s when the music starts mid-bar), out at the very end.
  const fadeIn = Math.round((origin < 0 ? 0.05 : 0.4) * SR);
  const fadeOut = Math.round(Math.min(0.6, durationSec / 8) * SR);
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fadeIn) g *= i / fadeIn;
    if (i > n - fadeOut) g *= Math.max(0, (n - i) / fadeOut) ** 1.5;
    L[i] *= g;
    R[i] *= g;
  }
  normalize([L, R], 0.89);
  return { L, R, bpm: st.bpm, bars, key, progression: prog, origin, dropAt: useDrop ? drop : null, endAt };
}

// Mastering: a low cut at 30 Hz, a gentle glue compressor (2:1 above -16 dB, 10 ms attack,
// 150 ms release) and a soft clip, so the music is dense and even like a finished track.
function master(chans) {
  normalize(chans, 0.89);
  const [L, R] = chans;
  const n = L.length;
  const hp = Math.exp((-TAU * 30) / SR);
  let xl = 0;
  let yl = 0;
  let xr = 0;
  let yr = 0;
  const atk = Math.exp(-1 / (0.01 * SR));
  const rel = Math.exp(-1 / (0.15 * SR));
  const thr = 10 ** (-16 / 20);
  let env = 0;
  for (let i = 0; i < n; i++) {
    // One-pole high-pass.
    const l = hp * (yl + L[i] - xl);
    xl = L[i];
    yl = l;
    const r = hp * (yr + R[i] - xr);
    xr = R[i];
    yr = r;
    const lvl = Math.max(Math.abs(l), Math.abs(r));
    env = lvl > env ? atk * env + (1 - atk) * lvl : rel * env + (1 - rel) * lvl;
    const g = env > thr ? (thr * (env / thr) ** 0.5) / env : 1;
    L[i] = Math.tanh(l * g * 1.6) / 1.6;
    R[i] = Math.tanh(r * g * 1.6) / 1.6;
  }
}

// Schroeder reverb: four combs and two all-passes per side.
function reverb(inL, inR) {
  const side = (inp, off) => {
    const out = new Float32Array(inp.length);
    for (const d of [1116, 1188, 1277, 1356].map((x) => x + off)) {
      const buf = new Float32Array(d);
      let k = 0;
      let lp = 0;
      for (let i = 0; i < inp.length; i++) {
        const y = buf[k];
        lp = y * 0.8 + lp * 0.2;
        buf[k] = inp[i] + lp * 0.8;
        out[i] += y * 0.25;
        k = (k + 1) % d;
      }
    }
    for (const d of [556 + off, 441 + off]) {
      const buf = new Float32Array(d);
      let k = 0;
      for (let i = 0; i < out.length; i++) {
        const y = buf[k];
        const x = out[i];
        buf[k] = x + y * 0.5;
        out[i] = y - x * 0.5;
        k = (k + 1) % d;
      }
    }
    return out;
  };
  return { L: side(inL, 0), R: side(inR, 23) };
}

// Loudness of a signal while it plays (RMS in dBFS over the parts that aren't near silence).
export function rmsDb(chans) {
  let p = 0;
  let k = 0;
  const block = 2048;
  for (let i = 0; i + block <= chans[0].length; i += block) {
    let e = 0;
    for (const c of chans) for (let j = i; j < i + block; j++) e += c[j] * c[j];
    e /= block * chans.length;
    if (e > 1e-6) {
      p += e;
      k++;
    }
  }
  return k ? 10 * Math.log10(p / k) : -Infinity;
}

/**
 * How loud the music is, from how loud the voice is: `under` dB below the voice while
 * someone talks (8 dB louder in the pauses). musicVolume 0..1 (Editing DNA): 0.25 puts the
 * music about 14 dB under the voice, 0.5 about 8 dB, 1 slightly over it.
 */
export function musicGain(musicDbRms, { voiceDb = -20, musicVolume = 0.25, duckDb = -8 } = {}) {
  if (!Number.isFinite(musicDbRms) || musicVolume <= 0) return 0;
  const under = 20 - 24 * musicVolume;
  return 10 ** ((voiceDb - under - duckDb - musicDbRms) / 20);
}

export function normalize(chans, peak = 0.89) {
  let m = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]));
  if (m < 1e-9) return 0;
  const g = peak / m;
  for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g;
  return g;
}

// ---- Sound effects -----------------------------------------------------------------------

export const SFX = {
  whoosh: { label: 'Whoosh', lead: 0.28 },
  swish: { label: 'Swish', lead: 0.12 },
  pop: { label: 'Pop', lead: 0 },
  chime: { label: 'Chime', lead: 0 },
  impact: { label: 'Impact', lead: 0.02 },
  tick: { label: 'Tick', lead: 0 },
};

// One sound effect: { L, R } at full scale. `lead`: how far before its moment it starts, so
// the peak lands on the cut.
export function makeSfx(kind, seed = 7) {
  const rand = rng(seed);
  if (kind === 'whoosh' || kind === 'swish') {
    const dur = kind === 'whoosh' ? 0.55 : 0.28;
    const n = Math.round(dur * SR);
    const peak = SFX[kind].lead / dur;
    const nz = noise(n, rand);
    const swept = svf(nz, (x) => (kind === 'whoosh' ? 350 : 900) + (x < peak ? x / peak : Math.max(0, 1 - (x - peak) / (1 - peak))) * (kind === 'whoosh' ? 3200 : 5200), 0.5, 'band');
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const env = x < peak ? (x / peak) ** 2 : Math.exp(-((x - peak) / (1 - peak)) * 4);
      const pan = x * 2 - 1; // left to right
      L[i] = swept[i] * env * Math.cos(((pan + 1) * Math.PI) / 4);
      R[i] = swept[i] * env * Math.sin(((pan + 1) * Math.PI) / 4);
    }
    normalize([L, R], 0.9);
    return { L, R };
  }
  if (kind === 'pop') {
    const n = Math.round(0.12 * SR);
    const b = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += (TAU * (320 + 700 * Math.exp(-t * 60))) / SR;
      b[i] = Math.sin(ph) * Math.exp(-t * 35) * Math.min(1, t / 0.0015);
    }
    normalize([b], 0.9);
    return { L: b, R: b.slice() };
  }
  if (kind === 'chime') {
    const n = Math.round(1.4 * SR);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const notes = [[1318.5, 0, -0.3], [1760, 0.09, 0.3]];
    for (const [f, delay, pan] of notes) {
      const v = new Float32Array(n);
      for (let i = Math.round(delay * SR); i < n; i++) {
        const t = i / SR - delay;
        v[i] = Math.min(1, t / 0.002) * (Math.sin(TAU * f * t) * Math.exp(-t * 3) + 0.3 * Math.sin(TAU * 2.76 * f * t) * Math.exp(-t * 7) + 0.12 * Math.sin(TAU * 5.4 * f * t) * Math.exp(-t * 12));
      }
      addVoice(L, R, 0, v, 0.5, pan);
    }
    normalize([L, R], 0.85);
    return { L, R };
  }
  if (kind === 'impact') {
    const n = Math.round(1.6 * SR);
    const nz = svf(noise(n, rand), 400, 0.9, 'low');
    const b = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += (TAU * (38 + 60 * Math.exp(-t * 10))) / SR;
      b[i] = Math.sin(ph) * Math.exp(-t * 2.5) + nz[i] * 2 * Math.exp(-t * 6);
    }
    const wet = reverb(b, b);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      L[i] = b[i] + wet.L[i] * 0.4;
      R[i] = b[i] + wet.R[i] * 0.4;
    }
    normalize([L, R], 0.9);
    return { L, R };
  }
  // tick
  const n = Math.round(0.03 * SR);
  const b = svf(noise(n, rand), 3500, 0.7, 'band');
  for (let i = 0; i < n; i++) b[i] *= Math.exp(-(i / SR) * 200);
  normalize([b], 0.8);
  return { L: b, R: b.slice() };
}

// ---- Where things go -----------------------------------------------------------------

/**
 * Speech on the timeline and the moments for sound effects, from the edit itself.
 * edit = {
 *   totalSec,
 *   main: [{ start, end (timeline s), zoom, isHook, speech: [[a, b]] (timeline s) | null }],
 *   broll: [{ start, end }], titleAt: s | null, ctaAt: s | null, ctaSpokenAt: s | null,
 *   addons: [{ at, id, label }], punches: [{ at, text }] (punch text landing),
 * }
 * Returns { speech: [[a,b]], sfx: [{ kind, at, gain, why }] }.
 */
export function planSoundtrack(edit, { sfx = true, mood = 'chill' } = {}) {
  const speech = [];
  for (const c of edit.main || []) {
    if (c.speech) speech.push(...c.speech.map(([a, b]) => [Math.max(c.start, a), Math.min(c.end, b)]).filter(([a, b]) => b > a));
    else if (c.hasAudio !== false) speech.push([c.start, c.end]);
  }
  speech.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const s of speech) {
    const last = merged[merged.length - 1];
    if (last && s[0] - last[1] < 0.35) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  const out = [];
  const main = edit.main || [];
  const hookEnd = main.find((c, i) => c.isHook && main[i + 1] && !main[i + 1].isHook);
  if (sfx) {
    const want = [];
    if (edit.titleAt != null) want.push({ kind: 'pop', at: edit.titleAt, prio: 3, why: 'The title card appears.' });
    if (hookEnd) want.push({ kind: 'whoosh', at: hookEnd.end, prio: 4, why: 'The cut out of the opening line into the video.' });
    for (const b of edit.broll || []) want.push({ kind: 'swish', at: b.start, prio: 2, why: 'A cutaway comes in.' });
    if (edit.ctaAt != null) want.push({ kind: 'chime', at: edit.ctaAt, prio: 3, why: 'The call to action appears.' });
    else if (edit.ctaSpokenAt != null) want.push({ kind: 'chime', at: edit.ctaSpokenAt, prio: 2, why: 'You ask viewers to act.' });
    // Animations land with a sound: a pop, a swish for the ones that draw themselves, a chime for confetti.
    for (const x of edit.addons || []) {
      const kind = x.id === 'confetti' ? 'chime' : x.id === 'arrow' || x.id === 'circle' ? 'swish' : 'pop';
      want.push({ kind, at: x.at, prio: 2, why: `The ${x.label} animation appears.` });
    }
    // Punch text lands with a whoosh.
    for (const x of edit.punches || []) want.push({ kind: 'whoosh', at: Math.max(0, x.at - 0.12), prio: 2, why: `“${x.text}” slams in as big text.` });
    if (mood === 'cinematic' && edit.totalSec > 8) want.push({ kind: 'impact', at: Math.max(0, edit.totalSec - 1.6), prio: 1, why: 'A low hit under the ending.' });
    // Not too many: at least 1.2 s apart, about one every 3 s at most, the most important first.
    const cap = Math.max(2, Math.round((edit.totalSec || 0) / 3));
    for (const w of want.sort((a, b) => b.prio - a.prio)) {
      if (w.at < 0 || w.at > (edit.totalSec || Infinity) - 0.05) continue;
      if (out.length >= cap || out.some((o) => Math.abs(o.at - w.at) < 1.2)) continue;
      const talking = merged.some(([a, b]) => w.at >= a && w.at <= b);
      out.push({ kind: w.kind, at: w.at, gain: (talking ? 0.32 : 0.5) * (w.kind === 'tick' ? 0.6 : 1), why: w.why });
    }
    out.sort((a, b) => a.at - b.at);
  }
  // The music's beat drops on the cut out of the opening line.
  return { speech: merged, sfx: out, drop: hookEnd ? hookEnd.end : null };
}

// Gain of the music over time: full in gaps, down by duckDb while someone talks, easing in
// 0.12 s before speech and back up over 0.45 s after it.
export function duckEnvelope(n, speech, { duckDb = -8, attack = 0.12, release = 0.45 } = {}) {
  const low = 10 ** (duckDb / 20);
  const env = new Float32Array(n).fill(1);
  for (const [a, b] of speech) {
    const i0 = Math.max(0, Math.floor((a - attack) * SR));
    const i1 = Math.min(n, Math.ceil((b + release) * SR));
    for (let i = i0; i < i1; i++) {
      const t = i / SR;
      let g;
      if (t < a) g = 1 - (1 - low) * ((t - (a - attack)) / attack);
      else if (t <= b) g = low;
      else g = low + (1 - low) * ((t - b) / release);
      if (g < env[i]) env[i] = g;
    }
  }
  return env;
}

/**
 * The finished soundtrack: music (or none) at musicLevel, ducked under speech, with the
 * sound effects on top. music: { L, R } or null (an existing track, already the right
 * length or longer; it loops if shorter). Returns { L, R, peak }.
 */
export function mixSoundtrack({ totalSec, music = null, musicLevel = 0.25, speech = [], sfx = [], sfxLevel = 1, duckDb = -8 }) {
  const n = Math.max(1, Math.round(totalSec * SR));
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  if (music && musicLevel > 0) {
    const env = duckEnvelope(n, speech, { duckDb });
    const m = music.L.length;
    const fade = Math.round(Math.min(1.5, totalSec / 4) * SR);
    for (let i = 0; i < n; i++) {
      const k = i % m;
      const g = musicLevel * env[i] * (i > n - fade ? ((n - i) / fade) : 1) * (i < 2205 ? i / 2205 : 1);
      L[i] += music.L[k] * g;
      R[i] += (music.R || music.L)[k] * g;
    }
  }
  const cache = new Map();
  for (const e of sfx) {
    if (!cache.has(e.kind)) cache.set(e.kind, makeSfx(e.kind));
    const s = cache.get(e.kind);
    const i0 = Math.round((e.at - (SFX[e.kind]?.lead || 0)) * SR);
    const g = e.gain * sfxLevel;
    for (let i = Math.max(0, -i0); i < s.L.length && i0 + i < n; i++) {
      L[i0 + i] += s.L[i] * g;
      R[i0 + i] += s.R[i] * g;
    }
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  // Never clip: a soft limit above -1 dBFS.
  if (peak > 0.89) {
    const g = 0.89 / peak;
    for (let i = 0; i < n; i++) {
      L[i] *= g;
      R[i] *= g;
    }
    peak = 0.89;
  }
  return { L, R, peak };
}

// 16-bit PCM WAV.
export function encodeWav(chans, sampleRate = SR) {
  const ch = chans.length;
  const n = chans[0].length;
  const data = n * ch * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}
