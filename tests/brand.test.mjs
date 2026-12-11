// The Fitness caption style and the personal brand kit (your colour, your @handle).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_STYLES, ACCENTS, DEFAULT_LOOK, motion, frameKey, inkOn, kindFor, resolveLook, lookFor, KIND_MOOD, emojiFor } from '../js/look.js';
import { wordWeight } from '../js/words.js';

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

test('My brand picks fitness, life advice or motivation from what is said', () => {
  assert.equal(kindFor({ text: 'Three sets of ten squats, then a plank. Keep your core tight and eat your protein.' }).kind, 'fitness');
  assert.equal(kindFor({ text: 'The best advice I got in my 20s: protect your peace, set boundaries with family, and stop doing things for people who never show up.' }).kind, 'advice');
  assert.equal(kindFor({ text: 'Nobody is coming to save you. Discipline beats motivation. Keep going, never give up on your dreams.' }).kind, 'motivation');
  assert.equal(kindFor({ text: 'Hello there.' }).kind, 'fitness'); // nothing points elsewhere: your fitness look
  assert.equal(kindFor({ text: 'Hello there.', goal: 'story' }).kind, 'motivation');
  const k = kindFor({ text: 'Your dreams need discipline.' });
  assert.match(k.why, /^Motivation, because you talk about “dreams”, “discipline”/);
  assert.deepEqual(KIND_MOOD, { fitness: 'upbeat', advice: 'gentle', motivation: 'cinematic' });
  assert.ok(['brand', 'fitness', 'advice', 'motivation'].every((id) => CAPTION_STYLES.some(([s]) => s === id)));
});

test('resolveLook and lookFor turn My brand into the look of this video', () => {
  const look = { captionStyle: 'brand', accent: '#C6FF00', handle: '@yourname' };
  const tl = { tracks: [{ id: 'captions', clips: [{ text: 'discipline beats motivation' }, { text: 'keep going, never give up' }] }] };
  const L = lookFor({ title: 'Monday', look }, tl);
  assert.equal(L.captionStyle, 'motivation');
  assert.equal(L.brandKind, 'motivation');
  assert.equal(L.handle, '@yourname');
  // A style you chose yourself stays.
  assert.equal(resolveLook({ captionStyle: 'advice' }).captionStyle, 'advice');
  assert.equal(resolveLook({ captionStyle: 'bold' }).brandKind, undefined);
  // Unresolved, it still draws: as your fitness look.
  assert.equal(resolveLook(look).captionStyle, 'fitness');
  assert.ok(frameKey([{ role: 'caption', text: 'hi', t: 1, dur: 2 }], look).startsWith('fitness|'));
});

test('life advice rises calmly; motivation pushes in and builds word by word', () => {
  const a0 = motion('caption', 'advice', 0, 3);
  const a1 = motion('caption', 'advice', 1, 3);
  assert.ok(a0.alpha === 0 && a0.dy > 0 && a0.scale === 1);
  assert.ok(a1.alpha === 1 && Math.abs(a1.dy) < 1e-9);
  const m0 = motion('caption', 'motivation', 0.5, 3);
  const m1 = motion('caption', 'motivation', 2.5, 3);
  assert.ok(m1.scale > m0.scale && m1.scale <= 1.05);
  const mot = { role: 'caption', text: 'discipline beats motivation', kw: 1, dur: 3, words: [{ w: 'discipline', a: 0, k: 1 }, { w: 'beats', a: 0.5 }, { w: 'motivation', a: 0.8 }] };
  const look = { captionStyle: 'motivation', accent: '#C6FF00', emojis: false };
  const at = (t) => frameKey([{ ...mot, t }], look);
  assert.notEqual(at(0.52), at(0.58)); // "beats" fading in
  assert.notEqual(at(0.3), at(0.7)); // a new word appeared
});

test('key words and emoji for fitness, life advice and motivation', () => {
  for (const w of ['discipline', 'consistency', 'protein', 'boundaries', 'mindset', 'dreams']) assert.ok(wordWeight(w) >= 2.5, w);
  assert.ok(wordWeight('12', {}) >= 3);
  assert.equal(emojiFor('do your squats').emoji, '🏋️');
  assert.equal(emojiFor('protect your mindset').emoji, '🧠');
  assert.equal(emojiFor('be grateful today').emoji, '🙏');
  assert.equal(emojiFor('discipline is everything').emoji, '💯');
});
