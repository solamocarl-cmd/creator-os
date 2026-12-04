import test from 'node:test';
import assert from 'node:assert/strict';
import { integratedLoudness, truePeak, limit, normalize, dbToGain } from '../js/loudness.js';

const sine = (sr, sec, hz, dbfs) => {
  const a = dbToGain(dbfs);
  return Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => a * Math.sin((2 * Math.PI * hz * i) / sr));
};

test('EBU Tech 3341: 1 kHz sine at -23 dBFS in both channels reads -23 LUFS', () => {
  for (const sr of [44100, 48000]) {
    const s = sine(sr, 5, 1000, -23);
    assert.ok(Math.abs(integratedLoudness([s, s.slice()], sr) + 23) < 0.1, `sr ${sr}`);
  }
});

test('silence is -Infinity and is gated out', () => {
  const sr = 48000;
  assert.equal(integratedLoudness([new Float32Array(sr * 2)], sr), -Infinity);
  const tone = sine(sr, 3, 1000, -23);
  const withGap = new Float32Array(sr * 6);
  withGap.set(tone, 0);
  assert.ok(Math.abs(integratedLoudness([withGap, withGap.slice()], sr) + 23) < 0.3);
});

test('true peak finds inter-sample peaks above the sample peak', () => {
  // fs/4 sine with a 45° phase: samples land at ±0.707 of the real peak.
  const sr = 48000;
  const s = Float32Array.from({ length: 4800 }, (_, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4));
  let sp = 0;
  for (const v of s) sp = Math.max(sp, Math.abs(v));
  const tp = truePeak([s]);
  assert.ok(tp > 20 * Math.log10(sp) + 2.5, `true peak ${tp} vs sample ${20 * Math.log10(sp)}`);
  assert.ok(Math.abs(tp - 20 * Math.log10(0.5)) < 0.3);
});

test('limiter never exceeds the ceiling', () => {
  const sr = 48000;
  const s = sine(sr, 1, 200, -20);
  for (let i = 20000; i < 20100; i++) s[i] = 0.99 * Math.sign(s[i] || 1);
  const ceiling = dbToGain(-2);
  const reduced = limit([s], sr, ceiling);
  let peak = 0;
  for (const v of s) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak <= ceiling + 1e-6, `peak ${peak}`);
  assert.ok(reduced > 1.8 && reduced < 2.1, `reduced ${reduced}`);
});

test('normalize reaches the target with the peak under the ceiling', () => {
  const sr = 48000;
  const s = sine(sr, 4, 440, -30);
  const r = normalize([s, s.slice()], sr, { target: -14, peakDb: -1.5 });
  assert.ok(Math.abs(r.after + 14) < 0.3, `after ${r.after}`);
  assert.ok(r.truePeak <= -1.5, `tp ${r.truePeak}`);
});
