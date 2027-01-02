import test from 'node:test';
import assert from 'node:assert/strict';
import { burnedIn, coverLook } from '../js/review.js';
import { frameKey, captionMid } from '../js/look.js';

const tl = (clips) => ({ tracks: [{ id: 'main', clips }, { id: 'captions', clips: [] }] });

test('burned-in words: only a recording that fills most of the edit counts', () => {
  const b = { captions: true, area: { x0: 0.2, y0: 0.5, x1: 0.8, y1: 0.57 } };
  const assets = new Map([['a', { burnedText: b }], ['c', { burnedText: { captions: false } }]]);
  assert.equal(burnedIn(tl([{ assetId: 'a', duration: 90 }, { assetId: 'c', duration: 30 }]), assets), b);
  assert.equal(burnedIn(tl([{ assetId: 'a', duration: 20 }, { assetId: 'c', duration: 90 }]), assets), null);
  assert.equal(burnedIn(tl([{ assetId: 'c', duration: 90 }]), assets), null);
});

test('burned-in words: the band covers them, the new captions sit on it', () => {
  const { cover, captionY, coverTitle } = coverLook({ x0: 0.21, y0: 0.5, x1: 0.79, y1: 0.57 }, { x0: 0.1, y0: 0.14, x1: 0.9, y1: 0.25 });
  assert.ok(cover.y0 < 0.5 && cover.y1 > 0.57, 'with room above and below');
  assert.deepEqual([cover.x0, cover.x1], [0, 1], 'wide text: a band across the picture');
  assert.ok(Math.abs(captionMid('') + captionY - (cover.y0 + cover.y1) / 2) < 0.01);
  assert.equal(coverTitle.y0, 0, 'the old title: up to the top (a punch-in moves it up)');
  const narrow = coverLook({ x0: 0.4, y0: 0.7, x1: 0.6, y1: 0.74 }).cover;
  assert.ok(narrow.x0 > 0.3 && narrow.x1 < 0.7, 'narrow text: a box of its own');
  // Each style's captions land on the band, from wherever that style puts them.
  for (const style of ['bold', 'glow', 'kinetic', 'editorial', 'stack']) {
    const c = coverLook({ x0: 0.21, y0: 0.5, x1: 0.79, y1: 0.57 }, null, style);
    assert.ok(Math.abs(captionMid(style) + c.captionY - (c.cover.y0 + c.cover.y1) / 2) < 0.01, style);
  }
});

test('burned-in words: a covered look is a different picture to bake', () => {
  const items = [{ role: 'caption', text: 'hi', t: 0.5, dur: 1, words: [{ w: 'hi', a: 0 }] }];
  assert.notEqual(frameKey(items, { captionStyle: 'bold' }), frameKey(items, { captionStyle: 'bold', cover: { x0: 0, y0: 0.5, x1: 1, y1: 0.6 } }));
});
