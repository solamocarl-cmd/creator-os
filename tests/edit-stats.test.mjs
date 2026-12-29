// What an automatic edit did (edit-stats.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { editStats, editLog, lengthChange, wordCutLine, leftOutLine } from '../js/edit-stats.js';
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
  assert.deepEqual(s, { fromSec: 26.8, toSec: 10.7, cuts: 3, punchIns: 1, broll: 1, retakes: 1, linesLeft: 2, hook: true, captions: 2, cards: 1, graphics: 0, animations: 1, sfx: 3, mood: 'Upbeat', about: [], goal: null, message: null, wordCuts: null, leftOut: {} });
  const log = editLog(s);
  assert.deepEqual(log.slice(0, 4), ['Opened on the strongest line', 'Removed 1 retake', 'Left out 2 lines that didn’t serve the post', 'Cut 16.1 s of pauses, repeats and warm-up']);
  assert.ok(log.includes('Placed 3 sound effects on the cuts') && log.includes('Punched in once on sentence breaks') && log.includes('Wrote 2 captions'));
  assert.deepEqual(lengthChange(s), { text: '26.8 s → 10.7 s', shorter: 60 });
  assert.deepEqual(editLog(null), []);
});

test('the log says what the video is about and what was taken out', () => {
  const tl = newTimeline('p');
  getTrack(tl, 'main').clips.push({ id: 'a', assetId: 'x', start: 0, duration: 300, zoom: 1 });
  const summary = {
    hook: { text: 'Sugar is the biggest reason' }, retakes: 1,
    dropped: [{ reason: 'intro' }, { reason: 'intro' }, { reason: 'outro' }, { reason: 'retake' }, { reason: 'repeat' }],
    focus: { goal: 'Teach something', about: ['sugar', 'steps'], message: { text: 'Sugar is the biggest reason you’re not losing fat.' } },
    wordCuts: { filler: 4, stutter: 1, repeat: 1, falseStart: 0 },
  };
  const s = editStats(tl, { rate: { num: 30, den: 1 }, fromSec: 40, summary });
  assert.equal(s.message, 'Sugar is the biggest reason you’re not losing fat.');
  const log = editLog(s);
  assert.equal(log[0], 'About “sugar” and “steps”, cut to teach something');
  assert.ok(log.includes('Left out 2 greetings and announcements, a sign-off, a retake and a repeat'), log.join(' | '));
  assert.ok(!log.some((l) => l.startsWith('Removed 1 retake')), 'the retake is said once');
  assert.ok(log.includes('Cut 4 filler words, a stutter and a phrase said twice'));
  assert.equal(wordCutLine({ filler: 1, stutter: 0, repeat: 0, falseStart: 2 }), 'Cut a filler word and 2 false starts');
  assert.equal(wordCutLine({ filler: 0, stutter: 0, repeat: 0, falseStart: 0 }), '');
  assert.equal(leftOutLine({ aside: 1 }, 3), 'Left out an aside and 2 other lines');
});
