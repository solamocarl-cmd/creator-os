import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letters, alignSegments, viterbi, timesFromLogits, mergeTimes, segmentInput, ALIGN_VOCAB } from '../js/align.js';

const V = 31;
// Fake aligner output: frame t "hears" token seq[t] (0 = silence), clearly.
const logitsFor = (seq) => {
  const l = new Float32Array(seq.length * V).fill(-8);
  seq.forEach((tok, t) => { l[t * V + tok] = 8; });
  return l;
};
const tok = (c) => ALIGN_VOCAB[c];

test('letters: accents dropped, numbers and punctuation have none', () => {
  assert.deepEqual(letters("Ñino's,"), [tok('n'), tok('i'), tok('n'), tok('o'), tok("'"), tok('s')]);
  assert.deepEqual(letters('2000'), []);
  assert.deepEqual(letters('“Go!”'), [tok('g'), tok('o')]);
});

test('viterbi follows the letters it hears, repeated letters included', () => {
  // "see": s e (blank) e
  const seq = [0, 0, tok('s'), tok('s'), tok('e'), 0, tok('e'), 0];
  const { path } = viterbi(logitsFor(seq), seq.length, V, [tok('s'), tok('e'), tok('e')]);
  assert.deepEqual([...path], [-1, -1, 0, 0, 1, -1, 2, -1]);
});

test('word times come from where the letters are heard, not from Whisper', () => {
  // 0.02 s frames: "go" heard at frames 10-13, "up" at 30-33; Whisper said 0.30-0.45 and 0.70-0.90.
  const seq = new Array(50).fill(0);
  [10, 11].forEach((t) => { seq[t] = tok('g'); });
  [12, 13].forEach((t) => { seq[t] = tok('o'); });
  [30, 31].forEach((t) => { seq[t] = tok('u'); });
  [32, 33].forEach((t) => { seq[t] = tok('p'); });
  const words = [{ w: 'Go', s: 0.3, e: 0.45 }, { w: 'up!', s: 0.7, e: 0.9 }];
  const t = timesFromLogits(words, { from: 0, to: 1 }, logitsFor(seq), 50, V);
  assert.deepEqual(t.map((x) => [x.s, x.e]), [[0.2, 0.28], [0.6, 0.68]]);
});

test('a word the sound does not back up is left to Whisper', () => {
  const seq = new Array(100).fill(0);
  seq[90] = tok('o');
  seq[91] = tok('k');
  // Whisper heard "ok" at 0.1 s, the letters are at 1.8 s: too far, so not moved.
  const t = timesFromLogits([{ w: 'ok', s: 0.1, e: 0.3 }], { from: 0, to: 2 }, logitsFor(seq), 100, V);
  assert.equal(t[0], null);
});

test('mergeTimes keeps order and fits untimed words (numbers) between their neighbours', () => {
  const words = [{ w: 'Run', s: 1.2, e: 1.5 }, { w: '5', s: 1.5, e: 1.9 }, { w: 'km', s: 1.9, e: 2.3 }];
  const out = mergeTimes(words, [{ s: 1.0, e: 1.2 }, null, { s: 1.8, e: 2.0 }]);
  assert.deepEqual(out.map((w) => w.w), ['Run', '5', 'km']);
  assert.equal(out[0].s, 1.0);
  assert.ok(out[1].s >= out[0].e && out[1].e <= out[2].s && out[1].e > out[1].s, JSON.stringify(out));
  for (let i = 1; i < out.length; i++) assert.ok(out[i].s >= out[i - 1].e);
  assert.equal(out.filter((w) => w.a).length, 2);
});

test('segments cut at pauses, cover every word once, and stay short', () => {
  const words = [];
  for (let i = 0; i < 120; i++) words.push({ w: 'w', s: i * 0.4 + (i >= 40 ? 1 : 0), e: i * 0.4 + 0.3 + (i >= 40 ? 1 : 0) });
  const total = 60;
  const segs = alignSegments(words, total);
  assert.equal(segs[0].first, 0);
  assert.equal(segs.at(-1).last, words.length - 1);
  for (let k = 1; k < segs.length; k++) assert.equal(segs[k].first, segs[k - 1].last + 1);
  for (const g of segs) {
    assert.ok(g.from <= words[g.first].s && g.to >= words[g.last].e, JSON.stringify(g));
    assert.ok(g.to - g.from < 20, JSON.stringify(g));
  }
  // The pause after word 39 is a cut.
  assert.ok(segs.some((g) => g.last === 39));
});

test('segment input is normalised', () => {
  const a = new Float32Array(16000).map((_, i) => 0.1 + 0.05 * Math.sin(i / 10));
  const x = segmentInput(a, { from: 0, to: 1 });
  const mean = x.reduce((s, v) => s + v, 0) / x.length;
  const sd = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / x.length);
  assert.ok(Math.abs(mean) < 1e-3 && Math.abs(sd - 1) < 1e-2);
});
