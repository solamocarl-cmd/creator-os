// What an automatic edit did (edit-stats.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { editStats, editLog, lengthChange } from '../js/edit-stats.js';
import { newTimeline, getTrack } from '../js/timeline.js';

test('the stats and the log of an edit', () => {
  const tl = newTimeline('p');
  const R = { num: 30, den: 1 };
  getTrack(tl, 'main').clips.push(
    { id: 'a', assetId: 'x', start: 0, duration: 120, zoom: 1 },
    { id: 'b', assetId: 'x', start: 120, duration: 90, zoom: 1.12 },
    { id: 'c', assetId: 'x', start: 210, duration: 111, zoom: 1 });
  getTrack(tl, 'broll').clips.push({ id: 'r', assetId: 'y', start: 60, duration: 45 });
  getTrack(tl, 'captions').clips.push({ id: 't', text: 'Hi', role: 'title', start: 0, duration: 60 }, { id: 'k', text: 'one', auto: true, start: 0, duration: 30 }, { id: 'k2', text: 'two', auto: true, start: 30, duration: 30 });
  getTrack(tl, 'fx').clips.push({ id: 'f', addon: 'arrow', start: 10, duration: 30 });
  const s = editStats(tl, { rate: R, fromSec: 26.8, summary: { retakes: 1, dropped: [1, 2], hook: true }, sfx: 3, mood: 'Upbeat' });
  assert.deepEqual(s, { fromSec: 26.8, toSec: 10.7, cuts: 3, punchIns: 1, broll: 1, retakes: 1, linesLeft: 2, hook: true, captions: 2, cards: 1, animations: 1, sfx: 3, mood: 'Upbeat' });
  const log = editLog(s);
  assert.deepEqual(log.slice(0, 4), ['Opened on the strongest line', 'Removed 1 retake', 'Left out 2 lines that didn’t serve the post', 'Cut 16.1 s of pauses, repeats and warm-up']);
  assert.ok(log.includes('Placed 3 sound effects on the cuts') && log.includes('Punched in once on sentence breaks') && log.includes('Wrote 2 captions'));
  assert.deepEqual(lengthChange(s), { text: '26.8 s → 10.7 s', shorter: 60 });
  assert.deepEqual(editLog(null), []);
});
