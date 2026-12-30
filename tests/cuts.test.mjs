import test from 'node:test';
import assert from 'node:assert/strict';
import { frameFeatures, frameDistance, detectCuts, refineCut } from '../js/cuts.js';

const W = 48;
const H = 27;
const FPS = 30;

// A synthetic "scene": a coloured, textured picture that can drift sideways (camera motion).
function scene(seed, shift = 0, bright = 1) {
  const d = new Uint8ClampedArray(W * H * 4);
  const [r0, g0, b0] = [(seed * 97) % 200, (seed * 57 + 80) % 200, (seed * 131 + 40) % 200];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      const tex = 40 * Math.sin((x + shift) * (0.3 + seed * 0.07)) + 30 * Math.cos(y * (0.25 + seed * 0.05));
      d[k] = (r0 + tex) * bright;
      d[k + 1] = (g0 + tex * 0.7 + y * 2) * bright;
      d[k + 2] = (b0 - tex * 0.5 + x) * bright;
      d[k + 3] = 255;
    }
  }
  return d;
}
const blend = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
const solid = (v) => new Uint8ClampedArray(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : v));

function run(frames) {
  const feats = frames.map((f) => frameFeatures(f, W, H));
  const times = frames.map((_, i) => i / FPS);
  return detectCuts(feats, times, { step: 1 / FPS }).cuts;
}

// Shots as [seed, frames]; every shot drifts a little, like a handheld camera.
function shots(list, drift = 0.6) {
  const out = [];
  for (const [seed, n] of list) for (let i = 0; i < n; i++) out.push(scene(seed, i * drift));
  return out;
}

test('distance: same picture is 0, a different scene is far, a small drift is near', () => {
  const a = frameFeatures(scene(1), W, H);
  assert.equal(frameDistance(a, a), 0);
  const drift = frameDistance(a, frameFeatures(scene(1, 0.6), W, H));
  const cut = frameDistance(a, frameFeatures(scene(4), W, H));
  assert.ok(cut > 0.1, `cut distance ${cut}`);
  assert.ok(drift < cut / 4, `drift ${drift} vs cut ${cut}`);
});

test('hard cuts are found on the exact frame', () => {
  const cuts = run(shots([[1, 45], [2, 20], [3, 7], [4, 60], [5, 30]]));
  assert.deepEqual(cuts.map((c) => Math.round(c.t * FPS)), [45, 65, 72, 132]);
  assert.ok(cuts.every((c) => c.kind === 'cut'));
});

test('fast camera motion inside a shot is not a cut', () => {
  const cuts = run(shots([[1, 60], [6, 60]], 3));
  assert.deepEqual(cuts.map((c) => Math.round(c.t * FPS)), [60]);
});

test('a camera pan across the room is not a dissolve', () => {
  const frames = [];
  for (let i = 0; i < 120; i++) frames.push(scene(3, i * 1.5));
  assert.deepEqual(run(frames), []);
});

test('a flash (two white frames) is not a cut', () => {
  const f = shots([[1, 40]]);
  f.push(solid(255), solid(255));
  f.push(...shots([[1, 40]]).map((_, i) => scene(1, (42 + i) * 0.6)));
  assert.deepEqual(run(f), []);
});

test('a flash on a cut (a flash transition) is still a cut', () => {
  const f = shots([[1, 40]]);
  f.push(solid(255), solid(255), solid(255));
  f.push(...shots([[4, 40]]));
  const cuts = run(f);
  assert.equal(cuts.length, 1, JSON.stringify(cuts));
  assert.ok(Math.abs(cuts[0].index - 41) <= 3, `at the flash (${cuts[0].index})`);
});

test('a dissolve is found near its middle', () => {
  const a = scene(1);
  const b = scene(5);
  const f = [];
  for (let i = 0; i < 40; i++) f.push(a);
  for (let i = 0; i < 20; i++) f.push(blend(a, b, (i + 1) / 21));
  for (let i = 0; i < 40; i++) f.push(b);
  const cuts = run(f);
  assert.equal(cuts.length, 1, JSON.stringify(cuts));
  assert.equal(cuts[0].kind, 'dissolve');
  assert.ok(Math.abs(cuts[0].t * FPS - 50) <= 4, `at frame ${cuts[0].t * FPS}`);
});

test('a fade through black cuts at the darkest frame', () => {
  const a = scene(2);
  const b = scene(6);
  const f = [];
  for (let i = 0; i < 40; i++) f.push(a);
  for (let i = 0; i < 12; i++) f.push(scene(2, 0, 1 - (i + 1) / 12));
  for (let i = 0; i < 12; i++) f.push(scene(6, 0, (i + 1) / 13));
  for (let i = 0; i < 40; i++) f.push(b);
  const cuts = run(f);
  assert.equal(cuts.length, 1, JSON.stringify(cuts));
  assert.equal(cuts[0].kind, 'fade');
  assert.ok(Math.abs(cuts[0].t * FPS - 51) <= 1, `at frame ${cuts[0].t * FPS}`);
});

test('a talking head with tiny changes and one cut to a similar framing', () => {
  // Same colours, slightly different layout: the kind of cut between two takes of one person.
  const f = [];
  for (let i = 0; i < 50; i++) f.push(scene(1, Math.sin(i / 5) * 0.3));
  for (let i = 0; i < 50; i++) f.push(scene(1, 6 + Math.sin(i / 5) * 0.3));
  const cuts = run(f);
  assert.deepEqual(cuts.map((c) => Math.round(c.t * FPS)), [50]);
});

test('sampled every 6 frames, refineCut finds the exact frame', async () => {
  const frames = shots([[1, 47], [3, 50]]);
  const fd = 1 / FPS;
  const featAt = (sec) => frameFeatures(frames[Math.min(frames.length - 1, Math.floor(sec / fd))], W, H);
  const step = 6 * fd;
  const idx = [];
  for (let i = 0; i < frames.length; i += 6) idx.push(i);
  const feats = idx.map((i) => frameFeatures(frames[i], W, H));
  const times = idx.map((i) => i * fd);
  const { cuts } = detectCuts(feats, times, { step });
  assert.equal(cuts.length, 1);
  const k = cuts[0].index;
  const t = await refineCut(async (s) => featAt(s), times[k - 1], times[k], feats[k - 1], feats[k], fd);
  assert.equal(Math.round(t / fd), 47);
});
