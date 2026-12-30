import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proofOf } from '../js/ref-read.js';


test('proof boxes are spread across the video, one per frame, as shares of the picture', () => {
  const items = [];
  for (let i = 0; i < 10; i++) {
    const f = { sec: i * 0.5, width: 270, height: 480 };
    items.push({ f, b: { x0: 40, x1: 229, y0: 300, y1: 330 } }, { f, b: { x0: 50, x1: 200, y0: 340, y1: 360 } });
  }
  const p = proofOf(items, 3);
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((x) => x.sec), [0, 2.5, 4.5]);
  assert.deepEqual([p[0].x0, p[0].y0, p[0].x1, p[0].y1], [0.15, 0.63, 0.85, 0.69]);
  assert.equal(proofOf(items.slice(0, 2), 3).length, 1, 'one frame gives one proof');
});

test('the checklist says what was found and what wasn\u2019t, in plain words', async () => {
  const { lookRows } = await import('../js/screens/ref-look-ui.js');
  const spec = {
    captions: { onScreen: true, style: 'bold', position: 'lower', words: 4, ink: '#FFFFFF', highlight: '#FFD21F', outline: 'thick', size: 1.12 },
    headline: { onScreen: true }, graphics: { amount: 'light', counts: { bigWords: 2, popups: 0, cards: 0 } },
    camera: { zoomIns: 'some', zoom: 1.15 }, transitions: { kind: 'flash', share: 0.75 }, picture: { preset: 'punchy' },
    sound: { music: 'upbeat', bpm: 120, soundEffects: true }, emotion: 'hype',
  };
  const rows = lookRows(spec);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(rows.map((r) => r.id), ['captions', 'headline', 'graphics', 'zooms', 'transitions', 'colour', 'music', 'sfx', 'feel']);
  for (const id of ['captions', 'headline', 'graphics', 'zooms', 'transitions', 'music', 'sfx']) assert.ok(by[id].found, id);
  const text = (r) => r.detail.flat(3).filter((x) => typeof x === 'string').join('');
  assert.match(text(by.captions), /Bold, word by word, low .*about 4 words.*#FFD21F.*thick outline.*12% bigger/);
  assert.match(text(by.zooms), /Some, about 15% closer/);
  assert.match(text(by.transitions), /White flash on 75% of the cuts/);
  assert.match(text(by.music), /upbeat, 120 bpm.*not the same song/);
  const none = lookRows({ captions: { onScreen: false }, headline: { onScreen: false }, graphics: { amount: 'none' }, camera: { zoomIns: 'none' }, transitions: { kind: null }, sound: { music: 'none', soundEffects: false }, emotion: 'calm' });
  assert.deepEqual(none.filter((r) => r.found).map((r) => r.id), ['colour', 'feel'], 'nothing found is marked as not found');
  assert.match(text(none[0]), /None found/);
});
