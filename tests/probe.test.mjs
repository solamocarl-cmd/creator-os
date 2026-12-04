import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { rateFromTicks, probeFile } from '../js/probe.js';

test('exact rates from MP4 timescales', () => {
  assert.deepEqual(rateFromTicks(Array(60).fill(1001), 30000), { rate: { num: 30000, den: 1001 }, exact: true, variable: false });
  assert.deepEqual(rateFromTicks(Array(60).fill(3003), 90000).rate, { num: 30000, den: 1001 });
  assert.deepEqual(rateFromTicks(Array(60).fill(512), 12800).rate, { num: 25, den: 1 });
  assert.deepEqual(rateFromTicks(Array(60).fill(600), 36000).rate, { num: 60, den: 1 });
});

test('millisecond timescales snap to the standard rate', () => {
  // Frame i starts at round(i * 1001 / 30) ms, so durations are 33 or 34 ms.
  const d = Array.from({ length: 90 }, (_, i) => Math.round(((i + 1) * 1001) / 30) - Math.round((i * 1001) / 30));
  const r = rateFromTicks(d, 1000);
  assert.deepEqual(r.rate, { num: 30000, den: 1001 });
  assert.equal(r.variable, false);
  assert.deepEqual(rateFromTicks(Array(50).fill(40), 1000).rate, { num: 25, den: 1 });
});

test('variable frame rate is detected', () => {
  // Phone footage: mostly 30 fps with long gaps when the scene is dark.
  const d = Array.from({ length: 120 }, (_, i) => (i % 5 === 0 ? 1800 : i % 7 === 0 ? 1200 : 600));
  const r = rateFromTicks(d, 18000);
  assert.equal(r.variable, true);
  assert.equal(r.exact, false);
  assert.deepEqual(r.rate, { num: 30, den: 1 });
});

test('too little data returns null', () => {
  assert.equal(rateFromTicks([1001], 30000), null);
  assert.equal(rateFromTicks([], 30000), null);
});

const fx = new URL('./e2e/fixtures/talk2.mp4', import.meta.url);
test('probe reads a real file', { skip: !existsSync(fx) && 'run npm run fixtures first' }, async () => {
  const r = await probeFile(new Blob([readFileSync(fx)]));
  assert.equal(r.container, 'MP4');
  assert.equal(r.hasAudio, true);
  assert.deepEqual(r.video.rate.rate, { num: 30000, den: 1001 });
  assert.equal(r.video.width, 1280);
});
