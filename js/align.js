// Exact word timing. Whisper's own word times come from where it "looked" while writing each
// word, and run late: measured against a forced aligner, a word's start or end was typically
// 150 ms off and up to 1.5 s, so the caption lit up after the word was said. Here the words
// Whisper wrote are lined up with the sound itself, letter by letter, with Meta's MMS forced
// aligner (a speech model that hears letters, every 20 ms, in English, Tagalog and 1,100 other
// languages): on the test clips, 98% of word starts and ends within 50 ms of the full-size
// aligner, and a word is never moved more than a second from where Whisper heard it.
//
// Pure functions (the model runs in the AI worker): segments to align, letters of a word, the
// alignment itself, and the word times it gives.

export const ALIGN_MODEL = 'onnx-community/mms-300m-1130-forced-aligner-ONNX';
// The model's letters (its vocab.json): blank is 0.
export const ALIGN_VOCAB = { "'": 28, a: 4, b: 20, c: 23, d: 16, e: 6, f: 27, g: 17, h: 18, i: 5, j: 25, k: 14, l: 15, m: 13, n: 7, o: 8, p: 21, q: 29, r: 12, s: 11, t: 10, u: 9, v: 24, w: 22, x: 30, y: 19, z: 26 };
const SR = 16000;

/** The letters of a word the aligner can hear (accents dropped: “ñ” is n). Numbers have none. */
export function letters(word, vocab = ALIGN_VOCAB) {
  const w = String(word || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'");
  const out = [];
  for (const c of w) if (vocab[c] != null && (c === "'" ? out.length : true)) out.push(vocab[c]);
  return out;
}

/**
 * Pieces of the audio to align, each a run of words between pauses (at most about 18 s, so a
 * mistake stays local and the model's memory small): [{ from, to, first, last }] in seconds and
 * word indexes. Cut in the middle of pauses, a little early (Whisper's times run late).
 */
export function alignSegments(words, total, { maxSec = 18, minSec = 4, gapSec = 0.35 } = {}) {
  const segs = [];
  let first = 0;
  for (let i = 1; i <= words.length; i++) {
    const end = i === words.length;
    const gap = end ? Infinity : words[i].s - words[i - 1].e;
    const len = (end ? words[i - 1].e : words[i].s) - words[first].s;
    const tooLong = !end && words[i].e - words[first].s > maxSec;
    if (end || (gap >= gapSec && len >= minSec) || tooLong) {
      segs.push({ first, last: i - 1 });
      first = i;
    }
  }
  return segs.map((g, k) => {
    const prev = segs[k - 1];
    const next = segs[k + 1];
    const a = words[g.first];
    const b = words[g.last];
    // The first and last pieces: up to a second of lead-in and tail, not the whole silence.
    const from = prev ? Math.max(words[prev.last].s, (words[prev.last].e + a.s) / 2 - 0.25) : a.s - 1;
    const to = next ? Math.min(words[next.first].e, (b.e + words[next.first].s) / 2 + 0.1) : b.e + 1;
    return { ...g, from: Math.max(0, Math.min(from, a.s - 0.05)), to: Math.min(total, Math.max(to, b.e + 0.05)) };
  });
}

/**
 * CTC forced alignment (Viterbi): logits [T × V] (raw scores, row by row) and the letter tokens
 * in order; returns for each frame the index of the token it belongs to, or -1 (blank).
 */
export function viterbi(logits, T, V, tokens) {
  const L = tokens.length;
  const S = 2 * L + 1;
  const NEG = -1e30;
  // Log-probabilities, frame by frame.
  const lp = new Float32Array(T * V);
  for (let t = 0; t < T; t++) {
    let max = -Infinity;
    for (let v = 0; v < V; v++) max = Math.max(max, logits[t * V + v]);
    let sum = 0;
    for (let v = 0; v < V; v++) sum += Math.exp(logits[t * V + v] - max);
    const z = max + Math.log(sum);
    for (let v = 0; v < V; v++) lp[t * V + v] = logits[t * V + v] - z;
  }
  const tok = (s) => (s % 2 ? tokens[(s - 1) / 2] : 0);
  let dp = new Float64Array(S).fill(NEG);
  let nx = new Float64Array(S);
  const back = new Uint8Array(T * S);
  dp[0] = lp[0];
  if (S > 1) dp[1] = lp[tok(1)];
  for (let t = 1; t < T; t++) {
    for (let s = 0; s < S; s++) {
      let best = dp[s];
      let k = 0;
      if (s > 0 && dp[s - 1] > best) { best = dp[s - 1]; k = 1; }
      if (s > 1 && s % 2 && tok(s) !== tok(s - 2) && dp[s - 2] > best) { best = dp[s - 2]; k = 2; }
      nx[s] = best + lp[t * V + tok(s)];
      back[t * S + s] = k;
    }
    [dp, nx] = [nx, dp];
  }
  let s = S > 1 && dp[S - 2] > dp[S - 1] ? S - 2 : S - 1;
  const score = dp[s] / T;
  const path = new Int32Array(T);
  for (let t = T - 1; t >= 0; t--) {
    path[t] = s % 2 ? (s - 1) / 2 : -1;
    s -= back[t * S + s];
  }
  return { path, score };
}

/**
 * The words of one segment, timed from its alignment. words: Whisper's ({ w, s, e }, seconds).
 * logits: the aligner's output for the segment's audio [T × V]. Returns new { s, e } per word
 * (absolute seconds), null where the aligner can't help (no letters, or too far from Whisper).
 */
export function timesFromLogits(words, seg, logits, T, V, { maxShift = 1.0, gapSec = 0.6, longSec = 1.2 } = {}) {
  const tokens = [];
  const owner = [];
  words.forEach((w, i) => {
    for (const t of letters(w.w)) {
      tokens.push(t);
      owner.push(i);
    }
  });
  const out = words.map(() => null);
  if (!tokens.length || T < 2 || tokens.length > T) return out;
  const { path, score } = viterbi(logits, T, V, tokens);
  const fr = (seg.to - seg.from) / T;
  const frames = words.map(() => []);
  for (let t = 0; t < T; t++) if (path[t] >= 0) frames[owner[path[t]]].push(t);
  const gap = Math.round(gapSec / fr);
  words.forEach((w, i) => {
    const f = frames[i];
    if (!f.length) return;
    // A word's letters in bursts far apart, over a pause (it doesn't match the sound there, so
    // the aligner spread it out): the burst nearest where Whisper heard it. A word said slowly
    // (“loooose”) is kept whole.
    const bursts = [[f[0], f[0]]];
    for (const t of f.slice(1)) {
      if (t - bursts.at(-1)[1] > gap) bursts.push([t, t]);
      else bursts.at(-1)[1] = t;
    }
    const mid = ((w.s + w.e) / 2 - seg.from) / fr;
    const [a, b] = (f.at(-1) - f[0] + 1) * fr <= longSec ? [f[0], f.at(-1)] : bursts.reduce((best, x) => (Math.abs((x[0] + x[1]) / 2 - mid) < Math.abs((best[0] + best[1]) / 2 - mid) ? x : best));
    const s = seg.from + a * fr;
    const e = seg.from + (b + 1) * fr;
    if (Math.abs(s - w.s) > maxShift || Math.abs(e - w.e) > maxShift + 0.5) return;
    out[i] = { s: +s.toFixed(3), e: +e.toFixed(3) };
  });
  out.score = score;
  return out;
}

/**
 * Whisper's words with the aligned times put in: in order, never overlapping, words the aligner
 * couldn't time (numbers like “2000”) fitted between their neighbours. Marks each word it timed
 * (a: 1) so the app knows the times are exact.
 */
export function mergeTimes(words, times) {
  const out = words.map((w, i) => (times[i] ? { ...w, s: times[i].s, e: times[i].e, a: 1 } : { ...w }));
  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    if (w.a) continue;
    // Between the aligned neighbours, where Whisper heard it.
    const prev = out[i - 1];
    let j = i + 1;
    while (j < out.length && !out[j].a) j++;
    const next = out[j];
    const lo = prev ? prev.e : 0;
    const hi = next ? next.s : Infinity;
    const dur = Math.max(0.08, w.e - w.s);
    let s = Math.min(Math.max(w.s, lo), hi - 0.04);
    let e = Math.min(Math.max(s + 0.04, s + dur), hi);
    if (!(e > s)) { s = lo; e = Math.max(lo + 0.04, Math.min(hi, lo + dur)); }
    w.s = +s.toFixed(3);
    w.e = +e.toFixed(3);
  }
  for (let i = 1; i < out.length; i++) {
    if (out[i].s < out[i - 1].e) {
      // Touching words share the boundary.
      const m = Math.max(out[i - 1].s + 0.02, Math.min(out[i - 1].e, out[i].s));
      out[i - 1].e = +m.toFixed(3);
      out[i].s = Math.max(out[i].s, out[i - 1].e);
    }
    if (out[i].e < out[i].s + 0.02) out[i].e = +(out[i].s + 0.02).toFixed(3);
  }
  return out;
}

/** The samples of a segment, normalised the way the aligner expects (zero mean, unit variance). */
export function segmentInput(audio, seg) {
  const a = audio.subarray(Math.floor(seg.from * SR), Math.min(audio.length, Math.ceil(seg.to * SR)));
  let mean = 0;
  for (const v of a) mean += v;
  mean /= a.length || 1;
  let vr = 0;
  for (const v of a) vr += (v - mean) ** 2;
  const sd = Math.sqrt(vr / (a.length || 1) + 1e-7);
  const x = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) x[i] = (a[i] - mean) / sd;
  return x;
}

/**
 * At pauses, the edges of words where the voice really stops and starts: the aligner marks a
 * word's end where its last letter is most likely, which is often before the sound has died
 * away (a held “s”), and cuts at pauses keep only a little room. 10 ms loudness; a frame counts
 * as voice when it's within `db` of the recording's loud level. Ends move later by up to
 * 0.35 s, starts earlier by up to 0.15 s, never into the next or previous word.
 */
export function soundEdges(words, audio, { db = 25, gapSec = 0.15, maxEnd = 0.35, maxStart = 0.15 } = {}) {
  const n = 160;
  const F = Math.floor(audio.length / n);
  if (!F || !words.length) return words.map((w) => ({ ...w }));
  const lvl = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    let e = 0;
    for (let i = f * n; i < f * n + n; i++) e += audio[i] * audio[i];
    lvl[f] = 10 * Math.log10(e / n + 1e-12);
  }
  const sorted = Float32Array.from(lvl).sort();
  const floor = sorted[Math.floor(F * 0.95)] - db;
  const on = (t) => {
    const f = Math.floor(t * 100);
    return f >= 0 && f < F && lvl[f] > floor;
  };
  const out = words.map((w) => ({ ...w }));
  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    const next = out[i + 1];
    const prev = out[i - 1];
    if (!next || next.s - w.e >= gapSec) {
      const lim = Math.min(next ? next.s - 0.03 : audio.length / SR, w.e + maxEnd);
      let e = w.e;
      while (e + 0.01 <= lim && on(e)) e += 0.01;
      w.e = +e.toFixed(3);
    }
    if (!prev || w.s - prev.e >= gapSec) {
      const lim = Math.max(prev ? prev.e + 0.03 : 0, w.s - maxStart);
      let s = w.s;
      while (s - 0.01 >= lim && on(s - 0.01)) s -= 0.01;
      w.s = +s.toFixed(3);
    }
  }
  return out;
}
