// Your own editing styles, copied from a reference (edit-styles.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { styleFromReference, colourFromPixels, gradeFrom, styleOf, styleLook, styleById, styleDoes, matchStyles } from '../js/edit-styles.js';
import { reviewEdit } from '../js/review.js';
import { CAPTION_STYLES } from '../js/look.js';
import { MOODS } from '../js/soundtrack.js';
import { PICTURE_RANGE } from '../js/picture.js';
import { newTimeline, getTrack } from '../js/timeline.js';

const fast = { avgShotSec: 1.4, medianShotSec: 1.2, activeRatio: 0.95, firstCutSec: 0.8, shotCount: 30 };
const slow = { avgShotSec: 5, medianShotSec: 4.6, activeRatio: 0.3, firstCutSec: 3, shotCount: 6 };

test('a fast talking reference becomes a fast style; a quiet slow one keeps its pauses', () => {
  const f = styleFromReference(fast, { name: 'My fast cut', accent: '#22d3ee', captionStyle: 'word', handle: '@yourname', from: 'Gym tip' });
  assert.ok(f.mine && f.id.startsWith('mine-') && f.group === 'mine');
  assert.equal(f.name, 'My fast cut');
  assert.ok(f.recipe.maxShotSec <= 2 && f.recipe.punchSec <= 1.5 && f.recipe.pauseSec === 0.3 && f.recipe.captions && f.recipe.sfx);
  assert.equal(f.recipe.look.captionStyle, 'word');
  assert.equal(f.recipe.look.accent, '#22D3EE');
  assert.equal(f.recipe.look.handle, 'yourname');
  assert.match(f.what, /Gym tip/);
  assert.ok(f.yours.some((y) => /0\.8 s/.test(y)), 'the quick opening is told');
  const s = styleFromReference(slow, {});
  assert.equal(s.recipe.pauseSec, null);
  assert.equal(s.recipe.captions, false);
  assert.equal(s.recipe.mood, 'gentle');
  assert.equal(s.recipe.punchSec, null);
  assert.match(s.name, /^Like/);
  for (const st of [f, s]) {
    assert.ok(CAPTION_STYLES.some(([id]) => id === st.recipe.look.captionStyle));
    assert.ok(MOODS.some((m) => m.id === st.recipe.mood));
    for (const [k, [lo, hi]] of Object.entries(PICTURE_RANGE)) assert.ok(st.recipe.look.picture[k] >= lo && st.recipe.look.picture[k] <= hi, k);
    assert.ok(styleDoes(st).length >= 3);
  }
  assert.throws(() => styleFromReference({}), /Measure the reference/);
  assert.equal(matchStyles(fast)[0].style.id, 'fast-retention', 'and it matches the library like before');
});

test('colour: a warm, bright, saturated reference leans the grade that way; its strong colour is found', () => {
  const px = (r, g, b, n) => Array.from({ length: n }, () => [r, g, b, 255]).flat();
  const data = new Uint8ClampedArray([...px(230, 170, 110, 900), ...px(255, 40, 120, 100)]);
  const c = colourFromPixels(data);
  assert.ok(c.warm > 0.3 && c.luma > 0.5 && c.sat > 0.4);
  assert.equal(c.accent, '#FF2878');
  const g = gradeFrom(c);
  assert.ok(g.warmth > 0.2 && g.saturation > 1, JSON.stringify(g));
  const grey = colourFromPixels(new Uint8ClampedArray(px(128, 128, 128, 100)));
  assert.equal(grey.accent, null);
  assert.ok(gradeFrom(grey).saturation < 1);
  const f = styleFromReference(fast, { colour: c });
  assert.equal(f.recipe.look.accent, '#FF2878', 'no colour chosen: the reference’s own');
});

test('your style travels with the video and the review judges by it', () => {
  const mine = styleFromReference(fast, { name: 'Mine', captionStyle: 'word' });
  const look = styleLook(mine, { captionStyle: 'fitness' });
  assert.equal(look.editStyle, mine.id);
  assert.equal(look.captionStyle, 'word', 'your own style keeps its own face');
  assert.equal(styleOf(look).name, 'Mine');
  assert.equal(styleById(mine.id), null);
  assert.equal(styleById(mine.id, [mine]).name, 'Mine');
  assert.equal(styleOf(styleLook(styleById('fast-retention'), look)).id, 'fast-retention', 'switching to a library style drops yours');
  const R = { num: 30, den: 1 };
  const project = { id: 'p', title: 'x', rate: R, aspect: '9:16' };
  const assets = new Map([['a', { id: 'a', rate: R, durationSec: 20, blobId: 'b', role: 'source' }]]);
  let t = 0.1;
  const words = Array.from({ length: 40 }, (_, i) => {
    const o = { w: i % 6 === 5 ? 'end.' : 'word', s: +t.toFixed(2), e: +(t + 0.25).toFixed(2) };
    t += 0.33;
    return o;
  });
  const tl = newTimeline('p');
  getTrack(tl, 'main').clips.push({ id: 'm', assetId: 'a', srcIn: 0, srcOut: 420, start: 0, duration: 420, zoom: 1, volume: 1 });
  const rep = reviewEdit({ timeline: tl, project, assets, transcripts: new Map([['a', words]]), look });
  assert.equal(rep.style?.name, 'Mine');
  assert.ok(rep.notes.some((n) => n.id === 'style-pace'), 'long shots judged by your style’s pace');
});
