// Editing on the tracks by hand (edit-ops.js): trim, move, reorder, split, duplicate, delete, snap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { trimClip, moveClip, moveMainClip, splitClip, deleteClip, duplicateClip, snapPoints, snapTo, MIN_FRAMES } from '../js/edit-ops.js';
import { newTimeline, getTrack, clipEnd } from '../js/timeline.js';

const R = { num: 30, den: 1 };
const assets = new Map([['v', { id: 'v', rate: R, durationSec: 20 }], ['m', { id: 'm', rate: R, durationSec: 60 }]]);
function base() {
  const tl = newTimeline('p');
  getTrack(tl, 'main').clips.push(
    { id: 'a', assetId: 'v', srcIn: 30, srcOut: 120, start: 0, duration: 90 },
    { id: 'b', assetId: 'v', srcIn: 200, srcOut: 290, start: 90, duration: 90 });
  getTrack(tl, 'captions').clips.push(
    { id: 'k1', text: 'first', start: 10, duration: 20 },
    { id: 'k2', text: 'early in b', start: 95, duration: 20 },
    { id: 'k3', text: 'late in b', start: 150, duration: 20, words: [{ w: 'late', a: 0, b: 0.3 }, { w: 'in', a: 0.4, b: 0.5 }, { w: 'b', a: 0.5, b: 0.6 }] });
  getTrack(tl, 'audio').clips.push({ id: 'mus', assetId: 'm', srcIn: 0, srcOut: 300, start: 0, duration: 300, soundtrack: true });
  return tl;
}
const main = (tl) => getTrack(tl, 'main').clips.map((c) => [c.id, c.start, c.duration, c.srcIn, c.srcOut]);
const caps = (tl) => getTrack(tl, 'captions').clips.map((c) => [c.id, c.start]);

test('trimming the end of a shot pulls the rest of the edit up; its captions in the cut go', () => {
  const tl = trimClip(base(), 'b', 'out', 140, { rate: R, assets });
  assert.deepEqual(main(tl), [['a', 0, 90, 30, 120], ['b', 90, 50, 200, 250]]);
  assert.deepEqual(caps(tl), [['k1', 10], ['k2', 95]]);
  const t2 = trimClip(base(), 'a', 'out', 60, { rate: R, assets });
  assert.deepEqual(main(t2), [['a', 0, 60, 30, 90], ['b', 60, 90, 200, 290]]);
  assert.deepEqual(caps(t2), [['k1', 10], ['k2', 65], ['k3', 120]]);
  assert.equal(getTrack(t2, 'audio').clips[0].start, 0, 'the soundtrack is left for its own rebuild');
});

test('trimming the start of a shot keeps it in place and cuts what was said first', () => {
  const tl = trimClip(base(), 'b', 'in', 100, { rate: R, assets });
  assert.deepEqual(main(tl), [['a', 0, 90, 30, 120], ['b', 90, 80, 210, 290]]);
  assert.deepEqual(caps(tl), [['k1', 10], ['k3', 140]], 'the caption said in the cut part goes, the later one moves up');
});

test('a shot can be put back, but never past its source', () => {
  const tl = trimClip(base(), 'a', 'in', -100, { rate: R, assets });
  assert.deepEqual(main(tl)[0], ['a', 0, 120, 0, 120], 'only the 30 frames the source has before it');
  assert.equal(caps(tl)[0][1], 40);
  const t2 = trimClip(base(), 'b', 'out', 10_000, { rate: R, assets });
  assert.deepEqual(main(t2)[1], ['b', 90, 400, 200, 600]);
  const t3 = trimClip(base(), 'a', 'out', -50, { rate: R, assets });
  assert.equal(main(t3)[0][2], MIN_FRAMES);
});

test('clips on other tracks trim and move freely', () => {
  let tl = trimClip(base(), 'k1', 'in', 15, { rate: R, assets });
  assert.deepEqual(getTrack(tl, 'captions').clips[0], { id: 'k1', text: 'first', start: 15, duration: 15 });
  tl = trimClip(tl, 'k1', 'out', 60, { rate: R, assets });
  assert.equal(getTrack(tl, 'captions').clips[0].duration, 45);
  tl = moveClip(tl, 'k1', -20);
  assert.equal(getTrack(tl, 'captions').clips[0].start, 0);
  // (One timeline, compared with itself: two built apart can differ in updatedAt by a millisecond.)
  const b0 = base();
  assert.deepEqual(moveClip(b0, 'a', 50), b0, 'the main track is not moved freely');
});

test('reordering the main track takes the captions with each shot', () => {
  const tl = moveMainClip(base(), 'b', 0);
  assert.deepEqual(main(tl), [['b', 0, 90, 200, 290], ['a', 90, 90, 30, 120]]);
  assert.deepEqual(caps(tl).sort((x, y) => x[1] - y[1]), [['k2', 5], ['k3', 60], ['k1', 100]]);
});

test('split, duplicate and delete', () => {
  const s = splitClip(base(), 'k3', 160, { rate: R, assets });
  const parts = getTrack(s.timeline, 'captions').clips.filter((c) => c.id === 'k3' || c.id === s.id);
  assert.deepEqual(parts.map((c) => [c.start, c.duration, c.text]), [[150, 10, 'late'], [160, 10, 'in b']]);
  assert.deepEqual(parts[1].words.map((w) => [w.w, w.a]), [['in', 0.067], ['b', 0.167]]);
  const v = splitClip(base(), 'a', 45, { rate: R, assets });
  assert.deepEqual(main(v.timeline), [['a', 0, 45, 30, 75], [v.id, 45, 45, 75, 120], ['b', 90, 90, 200, 290]]);
  assert.equal(splitClip(base(), 'a', 0, { rate: R, assets }).id, null, 'not at an edge');
  const d = duplicateClip(base(), 'a');
  assert.deepEqual(main(d.timeline).map((x) => [x[1], x[2]]), [[0, 90], [90, 90], [180, 90]]);
  assert.equal(getTrack(d.timeline, 'captions').clips.length, 4, 'the copy brings its caption');
  const del = deleteClip(base(), 'a');
  assert.deepEqual(main(del), [['b', 0, 90, 200, 290]]);
  assert.deepEqual(caps(del), [['k2', 5], ['k3', 60]]);
  assert.equal(getTrack(deleteClip(base(), 'k2'), 'captions').clips.length, 2);
});

test('snapping to the playhead and clip edges', () => {
  const pts = snapPoints(base(), { exceptId: 'k1', playhead: 77 });
  assert.ok(pts.includes(77) && pts.includes(90) && pts.includes(180) && !pts.includes(30));
  assert.equal(snapTo(88, pts, 4), 90);
  assert.equal(snapTo(84, pts, 4), null);
  assert.equal(clipEnd({ start: 1, duration: 2 }), 3);
});
