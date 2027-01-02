import test from 'node:test';
import assert from 'node:assert/strict';
import { brollPlan } from '../js/semantic.js';
import { autoMood } from '../js/soundtrack-build.js';

// Unit vectors in 3-d: each clip shows one thing; each sentence is about one thing.
const v = (x, y, z) => { const n = Math.hypot(x, y, z); return [x / n, y / n, z / n]; };
const emb = new Map([
  ['run', [{ vector: v(1, 0, 0), sec: 2 }, { vector: v(0.9, 0.1, 0), sec: 4.5 }]],
  ['bed', [{ vector: v(0, 1, 0), sec: 1 }]],
  ['food', [{ vector: v(0, 0, 1), sec: 3 }]],
]);
const said = (start, text, vector) => ({ start, end: start + 2, text, vector });

test('each cutaway is the clip that fits what is said, with the others ranked best first', () => {
  const plan = brollPlan([said(2, 'cardio burns fat', v(1, 0, 0.1)), said(10, 'rest and sleep', v(0.1, 1, 0.2))], emb);
  assert.deepEqual(plan.map((p) => p.assetId), ['run', 'bed']);
  const first = plan[0];
  assert.equal(first.alts[0].assetId, 'run');
  assert.equal(first.alts.length, 3);
  assert.ok(first.alts.every((x, i, a) => !i || a[i - 1].score >= x.score), 'alternatives are best first');
  assert.equal(first.alts[0].sec, 2, 'the best moment of the clip');
  assert.equal(first.varied, undefined);
});

test('the same clip twice in a row: the next best only when it fits nearly as well', () => {
  // Two cardio lines: the second would repeat “run”; “food” fits far worse, so “run” stays.
  const far = brollPlan([said(2, 'cardio', v(1, 0, 0.1)), said(10, 'more cardio', v(1, 0, 0.3))], emb);
  assert.deepEqual(far.map((p) => p.assetId), ['run', 'run']);
  // Here “bed” fits almost as well as “run” for the second line, so it is used, and it says why.
  const close = brollPlan([said(2, 'cardio', v(1, 0, 0)), said(10, 'tired legs', v(0.9, 1, 0))], emb);
  assert.deepEqual(close.map((p) => p.assetId), ['run', 'bed']);
  assert.equal(close[1].varied, 'run');
  assert.equal(close[1].alts[0].assetId, 'run', 'the best match is still listed first');
});

test('the music mood: the brand look, else the given mood, else what the video is about', () => {
  assert.equal(autoMood({ look: { captionStyle: 'fitness' } }, { said: 'leg day' }).mood, 'upbeat');
  const kept = autoMood({}, { said: 'anything', mood: 'tension', why: 'Kept.' });
  assert.equal(kept.mood, 'tension');
  const guessed = autoMood({ goal: { id: 'story' } }, { said: 'It started with one decision' });
  assert.ok(['cinematic', 'gentle', 'chill', 'upbeat', 'tension', 'playful', 'bright'].includes(guessed.mood) && guessed.why);
});
