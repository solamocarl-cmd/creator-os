import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCaptionStyle, captionLook, frameKey, captionPlace, DEFAULT_LOOK, overlaysAt } from '../js/look.js';
import { renderableSnapshot } from '../js/timeline.js';

test('one caption styled on its own: only real choices are kept', () => {
  assert.equal(cleanCaptionStyle({}), undefined);
  assert.equal(cleanCaptionStyle({ size: 1, x: 0, y: 0, style: '', font: 'nope' }), undefined);
  assert.deepEqual(cleanCaptionStyle({ style: 'word', font: 'serif', ink: '#ffd21f', outline: 'thick', size: 3, x: 0.9, y: -0.1 }),
    { style: 'word', font: 'serif', ink: '#FFD21F', outline: 'thick', size: 1.8, x: 0.45, y: -0.1 });
  assert.equal(cleanCaptionStyle({ style: 'brand' }), undefined, 'the brand style picks per video, not per caption');
});

test('its look sits on top of the video look', () => {
  const L = { ...DEFAULT_LOOK, captionStyle: 'bold', accent: '#FFD21F' };
  const own = captionLook(L, { style: 'fitness', ink: '#111111', accent: '#2EE6C8', font: 'serif', outline: 'none' });
  assert.equal(own.captionStyle, 'fitness');
  assert.equal(own.ink, '#111111');
  assert.equal(own.accent, '#2EE6C8');
  assert.match(own.face, /Georgia/);
  assert.equal(own.outline, 'none');
  assert.equal(captionLook(L, undefined), L);
});

test('a styled caption draws differently (renders and baked pictures follow)', () => {
  const it = { role: 'caption', text: 'protein first', t: 0.5, dur: 2 };
  const plain = frameKey([it], DEFAULT_LOOK);
  assert.notEqual(frameKey([{ ...it, cs: { ink: '#FFD21F' } }], DEFAULT_LOOK), plain);
  assert.notEqual(frameKey([{ ...it, cs: { x: 0.1 } }], DEFAULT_LOOK), plain);
  assert.notEqual(frameKey([{ ...it, cs: { style: 'word' } }], DEFAULT_LOOK), plain);
  assert.notEqual(frameKey([it], { ...DEFAULT_LOOK, captionX: 0.1 }), plain, 'all captions moved left or right');
  assert.equal(captionPlace({ captionX: -0.2 }).x, -0.2);
});

test('caption styles travel with the edit', () => {
  const R = { num: 30, den: 1 };
  const tl = { tracks: [{ id: 'main', clips: [] }, { id: 'captions', clips: [{ id: 'c', text: 'eat enough protein', start: 0, duration: 30, cs: { ink: '#FFD21F' } }] }] };
  const snap = renderableSnapshot(tl, { id: 'p', rate: R, aspect: '9:16' });
  assert.deepEqual(snap.tracks[1].clips[0].cs, { ink: '#FFD21F' });
  const items = overlaysAt(tl, 5, R);
  assert.deepEqual(items[0].cs, { ink: '#FFD21F' });
});
