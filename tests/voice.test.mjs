import test from 'node:test';
import assert from 'node:assert/strict';
import { gateSamples, voiceFilters, voiceClean, VOICE } from '../js/voice.js';
import { buildPlan } from '../worker/plan.mjs';

// Room hiss with words in it: 0.4 s of speech-level tone every second, hiss between.
function take(sec = 4, sr = 16000) {
  const d = new Float32Array(sec * sr);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const talking = t % 1 < 0.4;
    d[i] = rnd() * 0.004 + (talking ? 0.3 * Math.sin(2 * Math.PI * 220 * t) : 0);
  }
  return d;
}
const rmsOf = (d, a, b) => Math.sqrt(d.subarray(a, b).reduce((s, x) => s + x * x, 0) / (b - a));

test('the gate lowers the room noise between words and leaves the words', () => {
  const sr = 16000;
  const d = take(4, sr);
  const before = { word: rmsOf(d, 0.1 * sr, 0.3 * sr), gap: rmsOf(d, 0.65 * sr, 0.9 * sr) };
  const lowered = gateSamples(d, sr);
  const after = { word: rmsOf(d, 0.1 * sr, 0.3 * sr), gap: rmsOf(d, 0.65 * sr, 0.9 * sr) };
  assert.ok(lowered < -6, `lowered ${lowered} dB`);
  assert.ok(after.gap < before.gap * 0.4, `gap ${before.gap} → ${after.gap}`);
  assert.ok(after.word > before.word * 0.97, `word ${before.word} → ${after.word}`);
  // No jumps (clicks): neighbouring samples never differ by more than the signal allows.
  let worst = 0;
  for (let i = 1; i < d.length; i++) worst = Math.max(worst, Math.abs(d[i] - d[i - 1]));
  assert.ok(worst < 0.1, `worst step ${worst}`);
});

test('the gate leaves speech with no quiet in it, silence, and short clips alone', () => {
  const sr = 16000;
  const tone = Float32Array.from({ length: sr * 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr));
  const copy = tone.slice();
  assert.equal(gateSamples(tone, sr), 0);
  assert.deepEqual(tone, copy);
  assert.equal(gateSamples(new Float32Array(sr), sr), 0);
  assert.equal(gateSamples(take(1, sr).subarray(0, sr * 0.3), sr), 0);
});

test('voice cleanup is on unless turned off, and the worker cleans only your voice', () => {
  assert.equal(voiceClean({}), true);
  assert.equal(voiceClean({ voice: { clean: false } }), false);
  const f = voiceFilters();
  assert.match(f, new RegExp(`^highpass=f=${VOICE.highpassHz},afftdn=`));
  assert.match(f, /acompressor=threshold=0\.06\d+:ratio=3/);
});
