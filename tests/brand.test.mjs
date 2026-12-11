// The Fitness caption style and the personal brand kit (your colour, your @handle).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_STYLES, ACCENTS, DEFAULT_LOOK, motion, frameKey, inkOn } from '../js/look.js';

const cap = { role: 'caption', text: 'three sets of ten reps', kw: 1, dur: 2,
  words: [{ w: 'three', a: 0, k: 1 }, { w: 'sets', a: 0.25, k: 1 }, { w: 'of', a: 0.5 }, { w: 'ten', a: 0.6 }, { w: 'reps', a: 0.8 }] };

test('fitness is a caption style with a Volt preset colour', () => {
  assert.ok(CAPTION_STYLES.some(([id]) => id === 'fitness'));
  assert.ok(ACCENTS.some(([hex, name]) => hex === '#C6FF00' && name === 'Volt'));
  assert.equal(DEFAULT_LOOK.handle, '');
  assert.equal(inkOn('#C6FF00'), '#111'); // dark text on the volt bar
  assert.equal(inkOn('#1A3DFF'), '#fff');
});

test('fitness captions snap in from the left and settle', () => {
  const start = motion('caption', 'fitness', 0, 2);
  const mid = motion('caption', 'fitness', 0.1, 2);
  const settled = motion('caption', 'fitness', 0.5, 2);
  assert.ok(start.dx < -0.05 && start.alpha === 0);
  assert.ok(mid.dx < 0 && mid.dx > start.dx);
  assert.ok(Math.abs(settled.dx) < 1e-9);
  assert.equal(settled.alpha, 1);
  assert.ok(Math.abs(settled.scale - 1) < 1e-9);
  // Other styles do not slide.
  assert.equal(motion('caption', 'bold', 0.05, 2).dx, undefined);
});

test('frameKey: the slide, the spoken word and the handle change the picture', () => {
  const look = { captionStyle: 'fitness', accent: '#C6FF00', emojis: false };
  const at = (t, l = look) => frameKey([{ ...cap, t }], l);
  assert.notEqual(at(0.05), at(0.12)); // still sliding in
  assert.notEqual(at(0.3), at(0.55)); // a new spoken word lights up
  assert.equal(at(1.6), at(1.7)); // nothing moves: one picture
  assert.notEqual(at(1.6), at(1.6, { ...look, accent: '#FF7A1A' }));
  assert.notEqual(at(1.6), at(1.6, { ...look, handle: '@yourname' }));
  // The handle is on every frame, also where there is no caption.
  assert.equal(frameKey([], look), '');
  assert.notEqual(frameKey([], { ...look, handle: '@yourname' }), '');
  assert.equal(frameKey([], { ...look, handle: '   ' }), '');
});
