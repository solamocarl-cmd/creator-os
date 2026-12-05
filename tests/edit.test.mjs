import test from 'node:test';
import assert from 'node:assert/strict';
import { findRetakes } from '../js/words.js';
import { generateSuggestions, quietestPoint } from '../js/blueprint.js';

const words = (list) => list.map(([w, s, e]) => ({ w, s, e }));
// Words from a timed sentence: evenly spaced over [s, e].
const say = (text, s, e) => {
  const ws = text.split(' ');
  const d = (e - s) / ws.length;
  return ws.map((w, i) => [w, +(s + i * d).toFixed(2), +(s + (i + 1) * d - 0.04).toFixed(2)]);
};

test('a restarted line: the earlier take is cut, the last kept', () => {
  const W = words([
    ...say('So the first thing you need.', 0.5, 2.2),
    ...say('So the first thing you need is a good light.', 3.0, 5.6),
    ...say('Then set up your camera at eye level.', 6.2, 8.8),
  ]);
  const r = findRetakes(W);
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'retake');
  assert.equal(r[0].text, 'So the first thing you need.');
  assert.match(r[0].why, /Restarted at 3\.0s/);
});

test('a line said twice (reworded a little) and filler-only lines', () => {
  const W = words([
    ...say('Um.', 0.2, 0.6),
    ...say('This trick saves me an hour every single day.', 1.0, 3.6),
    ...say('This trick saves me about an hour every day.', 4.2, 6.6),
    ...say('Okay so.', 7.0, 7.6),
    ...say('Here is how it works.', 8.0, 9.4),
  ]);
  const r = findRetakes(W);
  assert.deepEqual(r.map((x) => [x.kind, x.text]), [
    ['filler', 'Um.'],
    ['retake', 'This trick saves me an hour every single day.'],
    ['filler', 'Okay so.'],
  ]);
});

test('different sentences that share a few words are not retakes', () => {
  const W = words([
    ...say('I love this camera for travel.', 0.5, 2.5),
    ...say('I love this lens for portraits.', 3.0, 5.0),
    ...say('The camera is light and the lens is sharp.', 5.5, 8.0),
  ]);
  assert.deepEqual(findRetakes(W), []);
});

test('quietestPoint picks the quiet dip near the target, not a far one', () => {
  const step = 0.05;
  const levels = Array.from({ length: 200 }, (_, i) => -20 + 3 * Math.sin(i)); // speech
  for (let i = 88; i <= 92; i++) levels[i] = -60; // a breath at 4.4–4.6 s
  for (let i = 150; i <= 160; i++) levels[i] = -70; // a longer, farther pause at 7.5–8 s
  const at = quietestPoint(levels, step, 4.2, 0, 10);
  assert.ok(at >= 4.4 && at <= 4.6, `cut at ${at}`);
  // Without measured levels, the time is unchanged.
  assert.equal(quietestPoint(null, step, 4.2, 0, 10), 4.2);
});

const R = { num: 30, den: 1 };
const project = { id: 'p', rate: R, aspect: '9:16' };

test('a blueprint leaves out the retake and says so', () => {
  const W = words([
    ...say('So the first thing you need.', 0.5, 2.2),
    ...say('So the first thing you need is a good light.', 3.0, 5.6),
    ...say('Then set up your camera at eye level.', 6.2, 8.8),
  ]);
  const source = { id: 's', title: 'Talk', durationSec: 9.5, rate: R };
  const { suggestions, summary } = generateSuggestions({
    project, source, transcript: W, sourceMeasures: { hasAudio: true, silences: [] },
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: false, hookStrategy: 'start', trimSilence: true }, direction: 'dna', brief: '',
  });
  assert.equal(summary.retakes, 1);
  const shots = suggestions.filter((s) => s.track === 'main');
  // No shot plays any part of the first take (0.5–2.2 s).
  for (const s of shots) {
    const a = s.srcIn / 30;
    const b = s.srcOut / 30;
    assert.ok(b <= 0.55 || a >= 2.2, `shot ${a}–${b} plays the retake`);
  }
  const note = suggestions.find((s) => s.action === 'note' && /retake/.test(s.title));
  assert.match(note.title, /Removed 1 retake/);
  // Turned off in Editing DNA: kept.
  const off = generateSuggestions({
    project, source, transcript: W, sourceMeasures: { hasAudio: true, silences: [] },
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: false, hookStrategy: 'start', removeRetakes: false }, direction: 'dna', brief: '',
  });
  assert.equal(off.summary.retakes, 0);
});

test('without a transcript, shots are split at the quietest moment and the hook starts on a pause', () => {
  const step = 0.05;
  const D = 30;
  const levels = Array.from({ length: D / step }, (_, i) => -18 + 4 * Math.sin(i * 1.7));
  const quiet = [[3.9, 4.1], [8.2, 8.35], [12.05, 12.25], [15.6, 15.8], [19.9, 20.1], [24.2, 24.4]];
  for (const [a, b] of quiet) for (let k = Math.round(a / step); k <= Math.round(b / step); k++) levels[k] = -55;
  const silences = [[17.0, 17.4]]; // a real pause just before the loud bit
  for (let k = Math.round(17 / step); k <= Math.round(17.4 / step); k++) levels[k] = -60;
  const source = { id: 's', title: 'Talk', durationSec: D, rate: R };
  const { suggestions } = generateSuggestions({
    project, source, transcript: null,
    sourceMeasures: { hasAudio: true, silences, loudest: { start: 17.8, end: 20.8 }, levels, levelStepSec: step },
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: false, pacing: 'balanced', minSilenceSec: 2 }, direction: 'dna', brief: '',
  });
  const hook = suggestions.find((s) => s.title === 'Hook');
  assert.ok(Math.abs(hook.srcIn / 30 - 17.4) < 0.05, `hook starts at ${hook.srcIn / 30}, where the pause ends`);
  assert.match(hook.rationale, /starting and ending on pauses/);
  // Every split between consecutive shots of the same stretch falls in a quiet dip.
  const shots = suggestions.filter((s) => s.track === 'main' && s.title !== 'Hook').sort((a, b) => a.start - b.start);
  let checked = 0;
  for (let i = 1; i < shots.length; i++) {
    if (shots[i].srcIn !== shots[i - 1].srcOut) continue; // a jump (the hook was taken out here)
    const t = shots[i].srcIn / 30;
    assert.ok(quiet.some(([a, b]) => t >= a - 0.06 && t <= b + 0.06), `split at ${t.toFixed(2)}s isn't in a quiet dip`);
    checked++;
  }
  assert.ok(checked >= 3, `checked ${checked} splits`);
});

test('edit checks: a cut mid-word, a very short shot, an unhidden jump cut', async () => {
  const { checkTimeline } = await import('../js/timeline.js');
  const src = { id: 's', title: 'Talk', durationSec: 20, rate: R, blobId: 'b', role: 'source' };
  const W = words([['Hello', 0.2, 0.6], ['everyone', 0.7, 1.3], ['today', 2.0, 2.5], ['we', 2.55, 2.7], ['build', 2.75, 3.2], ['a', 3.25, 3.3], ['desk.', 3.35, 4.0]]);
  const tl = { tracks: [
    { id: 'main', clips: [
      { id: 'a', title: 'Shot 1', assetId: 's', srcIn: 6, srcOut: 30, start: 0, duration: 24, zoom: 1 }, // in at 0.2 s (word start), out at 1.0 s: inside "everyone"
      { id: 'b', title: 'Shot 2', assetId: 's', srcIn: 40, srcOut: 46, start: 24, duration: 6, zoom: 1 }, // 6 frames in the pause (1.33-1.53 s), jump cut, same zoom
      { id: 'c', title: 'Shot 3', assetId: 's', srcIn: 82, srcOut: 120, start: 30, duration: 38, zoom: 1.12 }, // punched in: no jump-cut note
    ] },
    { id: 'broll', clips: [] }, { id: 'captions', clips: [] }, { id: 'audio', clips: [] },
  ] };
  const issues = checkTimeline(tl, project, new Map([['s', src]]), { transcripts: new Map([['s', W]]) });
  const codes = issues.map((i) => `${i.code}:${i.clipId}`);
  assert.ok(codes.includes('mid-word:a'), codes.join(' '));
  assert.match(issues.find((i) => i.code === 'mid-word').message, /ends in the middle of the word “everyone”/);
  assert.ok(codes.includes('short-shot:b'));
  assert.ok(codes.includes('jump-cut:b'));
  assert.ok(!codes.includes('jump-cut:c'), 'a punch-in hides the jump cut');
  assert.ok(!codes.includes('mid-word:b') && !codes.includes('mid-word:c'), 'cuts in gaps are fine');
  // Without the edit context, none of these are reported (same as before).
  assert.ok(!checkTimeline(tl, project, new Map([['s', src]])).some((i) => i.code === 'mid-word'));
});
