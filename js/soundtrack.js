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
  const i0 = Math.max(0, Math.round(at));
  const n = Math.min(voice.length, L.length - i0);
  for (let i = 0; i < n; i++) {
    L[i0 + i] += voice[i] * l;
    R[i0 + i] += voice[i] * r;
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

const STYLE = {
  chill: { bpm: 78, scale: 'major', swing: 0.14, seventh: true },
  upbeat: { bpm: 116, scale: 'major', swing: 0, seventh: false },
  cinematic: { bpm: 72, scale: 'minor', swing: 0, seventh: false },
  tension: { bpm: 92, scale: 'minor', swing: 0, seventh: false },
  playful: { bpm: 120, scale: 'major', swing: 0.1, seventh: false },
  bright: { bpm: 104, scale: 'major', swing: 0, seventh: true },
  gentle: { bpm: 88, scale: 'major', swing: 0, seventh: true },
};

/**
 * Music in a mood, exactly durationSec long, ending on the chord with a fade.
 * Returns { L, R, bpm, bars, key, progression }.
 */
export function makeMusic(mood, durationSec, { seed = 1 } = {}) {
  const st = STYLE[mood] || STYLE.chill;
  const rand = rng(seed);
  const scale = st.scale === 'minor' ? MINOR : MAJOR;
  const progs = PROGS[st.scale];
  const prog = progs[Math.floor(rand() * progs.length)];
  const key = 55 + Math.floor(rand() * 8); // G3..D4
  const n = Math.max(1, Math.round(durationSec * SR));
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const beat = 60 / st.bpm;
  const bar = beat * 4;
  const step = beat / 4;
  const bars = Math.ceil(durationSec / bar) + 1;
  const at = (barIdx, s) => (barIdx * bar + s * step + (s % 2 === 1 ? st.swing * step : 0)) * SR;
  const lastBar = Math.floor(durationSec / bar);
  const rev = { L: new Float32Array(n), R: new Float32Array(n) };
  const send = (v, t, g, p, amount) => {
    addVoice(L, R, t, v, g, p);
    if (amount) addVoice(rev.L, rev.R, t, v, g * amount, p);
  };

  for (let b = 0; b < bars; b++) {
    const deg = prog[b % prog.length];
    const ch = chord(key, scale, deg, st.seventh);
    const root = ch[0] - 24;
    const intro = b === 0 && bars > 3; // the first bar: harmony only
    const tail = b >= lastBar; // the ending: harmony rings out
    const drums = !intro && !tail;
    const t0 = at(b, 0);
    if (mood === 'chill') {
      for (const m of ch) send(epiano(hz(m), bar * 0.45, 0.3), t0 + rand() * 300, 1, (m % 5) / 5 - 0.4, 0.35);
      for (const m of ch) send(epiano(hz(m), bar * 0.45, 0.2), at(b, 8) + rand() * 300, 1, (m % 5) / 5 - 0.4, 0.35);
      if (drums) {
        for (const s of [0, 7, 10]) send(kick(0.5), at(b, s), 1, 0);
        for (const s of [4, 12]) send(snare(0.35, rand), at(b, s), 1, 0.1, 0.2);
        for (let s = 0; s < 16; s += 2) send(hat(0.12 + rand() * 0.05, rand), at(b, s), 1, 0.3);
        send(bass(hz(root), beat * 1.8, 0.38), at(b, 0), 1, 0);
        send(bass(hz(root + 7), beat * 1.5, 0.3), at(b, 10), 1, 0);
      }
    } else if (mood === 'upbeat') {
      send(pad(hz(ch[0]), bar, 0.12), t0, 1, -0.3, 0.4);
      send(pad(hz(ch[2]), bar, 0.1), t0, 1, 0.3, 0.4);
      const arp = [...ch, ch[1] + 12];
      for (let s = 0; s < 16; s += 2) send(pluck(hz(arp[(s / 2) % arp.length] + 12), step * 1.5, 0.35, rand, 0.6), at(b, s), 1, (s % 4 ? 0.35 : -0.35), 0.3);
      if (drums) {
        for (const s of [0, 4, 8, 12]) send(kick(0.55), at(b, s), 1, 0);
        for (const s of [4, 12]) send(clap(0.4, rand), at(b, s), 1, 0, 0.3);
        for (const s of [2, 6, 10, 14]) send(hat(0.22, rand, 0.07), at(b, s), 1, 0.25);
        for (const s of [2, 6, 10, 14]) send(bass(hz(root), step * 1.6, 0.4), at(b, s), 1, 0);
      }
    } else if (mood === 'cinematic') {
      for (const m of ch) send(pad(hz(m), bar, 0.15), t0, 1, (m % 3) / 2 - 0.5, 0.6);
      send(bass(hz(root), bar * 0.95, 0.45), t0, 1, 0);
      if (!intro) for (const s of [0, 6, 8, 14]) if (rand() < 0.8) send(pluck(hz(ch[Math.floor(rand() * ch.length)] + 12), step * 3, 0.25, rand, 0.4), at(b, s), 1, rand() - 0.5, 0.6);
      if (drums && b % 2 === 1) send(kick(0.3), at(b, 0), 1, 0, 0.5);
    } else if (mood === 'tension') {
      for (const m of ch.slice(0, 3)) send(pad(hz(m), bar, 0.06), t0, 1, (m % 3) / 2 - 0.5, 0.5);
      for (let s = 0; s < 16; s += 2) send(bass(hz(root + (s === 14 ? 1 : 0)), step * 1.4, 0.36), at(b, s), 1, 0);
      if (drums) {
        for (const s of [0, 10]) send(kick(0.52), at(b, s), 1, 0);
        send(snare(0.3, rand), at(b, 8), 1, 0, 0.4);
        for (let s = 0; s < 16; s++) send(hat(s % 4 === 2 ? 0.2 : 0.08, rand, 0.03), at(b, s), 1, 0.35);
      }
    } else if (mood === 'playful') {
      for (const s of [0, 3, 6, 8, 11, 14]) send(marimba(hz(ch[Math.floor(rand() * ch.length)] + 12), 0.35), at(b, s), 1, rand() - 0.5, 0.2);
      if (drums) {
        for (const s of [0, 6, 8, 14]) send(bass(hz(s >= 8 ? root + 7 : root), step * 1.2, 0.36), at(b, s), 1, 0);
        for (const s of [0, 8]) send(kick(0.44), at(b, s), 1, 0);
        for (const s of [4, 12]) send(clap(0.3, rand), at(b, s), 1, 0.2);
      } else for (const m of ch) send(marimba(hz(m), 0.25), t0, 1, 0);
    } else if (mood === 'bright') {
      for (const s of [0, 3, 6, 8, 11, 14]) for (const m of ch) send(epiano(hz(m + 12), step * 1.2, 0.1), at(b, s), 1, (m % 4) / 3 - 0.5, 0.25);
      send(pad(hz(ch[0]), bar, 0.05), t0, 1, 0, 0.4);
      if (drums) {
        for (const s of [0, 8]) send(kick(0.52), at(b, s), 1, 0);
        for (const s of [4, 12]) send(clap(0.32, rand), at(b, s), 1, 0, 0.25);
        for (let s = 0; s < 16; s += 2) send(hat(0.14, rand), at(b, s), 1, 0.3);
        for (const s of [0, 6, 8]) send(bass(hz(root), step * 2.5, 0.36), at(b, s), 1, 0);
      }
    } else {
      // gentle
      const arp = [ch[0], ch[2], ch[1] + 12, ch[2], ch[3] ?? ch[0] + 12, ch[2]];
      for (let s = 0; s < 16; s += 2) send(pluck(hz(arp[(s / 2) % arp.length]), step * 4, 0.3, rand, 0.35), at(b, s), 1, (s % 4 ? 0.3 : -0.3), 0.5);
      send(pad(hz(ch[0] - 12), bar, 0.05), t0, 1, 0, 0.5);
      if (drums) for (let s = 2; s < 16; s += 4) send(hat(0.05, rand, 0.09), at(b, s), 1, 0.4);
    }
  }
  // A small room around the music.
  const wet = reverb(rev.L, rev.R);
  for (let i = 0; i < n; i++) {
    L[i] += wet.L[i] * 0.5;
    R[i] += wet.R[i] * 0.5;
  }
  // Fade in over 0.4 s, out over the last 1.5 s, then peak at -1 dBFS.
  const fadeIn = Math.round(0.4 * SR);
  const fadeOut = Math.round(Math.min(1.5, durationSec / 4) * SR);
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fadeIn) g *= i / fadeIn;
    if (i > n - fadeOut) g *= Math.max(0, (n - i) / fadeOut) ** 1.5;
    L[i] *= g;
    R[i] *= g;
  }
  normalize([L, R], 0.89);
  return { L, R, bpm: st.bpm, bars, key, progression: prog };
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
  if (sfx) {
    const want = [];
    if (edit.titleAt != null) want.push({ kind: 'pop', at: edit.titleAt, prio: 3, why: 'The title card appears.' });
    const main = edit.main || [];
    const hookEnd = main.find((c, i) => c.isHook && main[i + 1] && !main[i + 1].isHook);
    if (hookEnd) want.push({ kind: 'whoosh', at: hookEnd.end, prio: 4, why: 'The cut out of the opening line into the video.' });
    for (const b of edit.broll || []) want.push({ kind: 'swish', at: b.start, prio: 2, why: 'A cutaway comes in.' });
    if (edit.ctaAt != null) want.push({ kind: 'chime', at: edit.ctaAt, prio: 3, why: 'The call to action appears.' });
    else if (edit.ctaSpokenAt != null) want.push({ kind: 'chime', at: edit.ctaSpokenAt, prio: 2, why: 'You ask viewers to act.' });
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
  return { speech: merged, sfx: out };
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
