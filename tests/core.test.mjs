import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRate, snapRate, convertFrames, formatTimecode, parseTime, framesToSeconds, secondsToFrames, aspectSize,
} from '../js/time.js';
import {
  newTimeline, checkTimeline, rippleMain, convertTimelineRate, getTrack, stableStringify, sourceDuration,
} from '../js/timeline.js';
import { generateSuggestions, suggestionsToTimeline, speechRegions, rankFootage } from '../js/blueprint.js';

const R30 = makeRate(30);
const NTSC = makeRate(30000, 1001);
const R25 = makeRate(25);

test('rates are exact fractions', () => {
  assert.deepEqual(makeRate(60, 2), { num: 30, den: 1 });
  assert.deepEqual(snapRate(29.97), { num: 30000, den: 1001 });
  assert.deepEqual(snapRate(30.02), { num: 30, den: 1 });
  assert.deepEqual(snapRate(23.976), { num: 24000, den: 1001 });
  assert.deepEqual(snapRate(12.5), { num: 25, den: 2 });
  assert.equal(snapRate(0), null);
});

test('frame conversion rounds once and is exact for 29.97', () => {
  // One hour at 30000/1001 is 107892.107... frames
  assert.equal(secondsToFrames(3600, NTSC), 107892);
  assert.equal(convertFrames(30, R30, R25), 25);
  assert.equal(convertFrames(30000, R30, NTSC), 29970);
  assert.equal(framesToSeconds(30000, NTSC), 1001);
});

test('timecode format and parse round-trip', () => {
  assert.equal(formatTimecode(0, R30), '00:00:00:00');
  assert.equal(formatTimecode(30 * 61 + 5, R30), '00:01:01:05');
  assert.equal(formatTimecode(1798, NTSC), '00:00:59:28');
  assert.equal(parseTime('00:01:01:05', R30), 30 * 61 + 5);
  assert.equal(parseTime('1:01.5', R30), 30 * 61 + 15);
  assert.equal(parseTime('12.5', R25), 313 - 0); // 312.5 rounds to 313
  assert.equal(parseTime('00:00:00:30', R30), null); // FF must be < 30
  assert.equal(parseTime('abc', R30), null);
  assert.equal(parseTime('', R30), null);
});

test('aspect sizes are even', () => {
  assert.deepEqual(aspectSize('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(aspectSize('16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(aspectSize('1:1'), { width: 1080, height: 1080 });
  assert.deepEqual(aspectSize('4:5'), { width: 1080, height: 1350 });
  assert.deepEqual(aspectSize('9:16', 720), { width: 720, height: 1280 });
});

const asset = (id, extra = {}) => ({ id, title: id, durationSec: 20, rate: R30, blobId: `b_${id}`, role: 'source', ...extra });
const project = { id: 'p1', rate: R30, aspect: '9:16' };

test('QA flags overlaps, gaps, out-of-range and placeholders', () => {
  const tl = newTimeline('p1');
  const main = getTrack(tl, 'main');
  main.clips.push({ id: 'a', title: 'A', assetId: 's', srcIn: 0, srcOut: 60, start: 0, duration: 60 });
  main.clips.push({ id: 'b', title: 'B', assetId: 's', srcIn: 590, srcOut: 700, start: 50, duration: 110 });
  main.clips.push({ id: 'c', title: 'C', assetId: 's', srcIn: 0, srcOut: 30, start: 200, duration: 30 });
  getTrack(tl, 'broll').clips.push({ id: 'd', title: 'D', assetId: null, start: 10, duration: 20 });
  getTrack(tl, 'captions').clips.push({ id: 'e', title: 'E', text: '', start: 0, duration: 20 });
  const issues = checkTimeline(tl, project, new Map([['s', asset('s')]]));
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('overlap'));
  assert.ok(codes.includes('out-of-range'));
  assert.ok(codes.includes('gap'));
  assert.ok(codes.includes('broll-placeholder'));
  assert.ok(codes.includes('empty-caption'));
  assert.equal(issues[0].severity, 'error');
});

test('QA passes a clean timeline', () => {
  const tl = newTimeline('p1');
  getTrack(tl, 'main').clips.push({ id: 'a', title: 'A', assetId: 's', srcIn: 0, srcOut: 60, start: 0, duration: 60 });
  const issues = checkTimeline(tl, project, new Map([['s', asset('s')]]));
  assert.deepEqual(issues.filter((i) => i.severity !== 'info'), []);
});

test('QA flags reference footage and length mismatch', () => {
  const tl = newTimeline('p1');
  getTrack(tl, 'main').clips.push({ id: 'a', title: 'A', assetId: 'r', srcIn: 0, srcOut: 60, start: 0, duration: 90 });
  const codes = checkTimeline(tl, project, new Map([['r', asset('r', { role: 'reference' })]])).map((i) => i.code);
  assert.ok(codes.includes('reference-on-timeline'));
  assert.ok(codes.includes('length-mismatch'));
});

test('ripple closes main gaps and carries overlays', () => {
  const tl = newTimeline('p1');
  getTrack(tl, 'main').clips.push(
    { id: 'a', start: 0, duration: 30 },
    { id: 'b', start: 60, duration: 30 },
  );
  getTrack(tl, 'broll').clips.push({ id: 'x', start: 70, duration: 10 });
  const out = rippleMain(tl);
  assert.equal(getTrack(out, 'main').clips[1].start, 30);
  assert.equal(getTrack(out, 'broll').clips[0].start, 40);
});

test('rate conversion keeps source frames and converts positions', () => {
  const tl = newTimeline('p1');
  getTrack(tl, 'main').clips.push({ id: 'a', assetId: 's', srcIn: 10, srcOut: 40, start: 30, duration: 30 });
  const out = convertTimelineRate(tl, R30, R25);
  const c = getTrack(out, 'main').clips[0];
  assert.equal(c.start, 25);
  assert.equal(c.duration, 25);
  assert.equal(c.srcIn, 10);
});

test('stableStringify ignores key order', () => {
  assert.equal(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), stableStringify({ a: [2, { c: 2, d: 1 }], b: 1 }));
});

test('speech regions remove long silences only', () => {
  const r = speechRegions(10, [[2, 3], [5, 5.3], [8, 10]], 0.6);
  assert.deepEqual(r.map((x) => [x.start, +x.end.toFixed(2)]), [[0, 2.1], [2.9, 8.1]]);
});

test('blueprint: hook, silence trimming, b-roll, captions, and timeline apply', () => {
  const src = { id: 'src', title: 'Talk', durationSec: 60, rate: NTSC };
  const broll = [
    { id: 'b1', title: 'city street', tags: ['city'], durationSec: 10, rate: R30, createdAt: '1' },
    { id: 'b2', title: 'coffee pour', tags: ['coffee'], durationSec: 10, rate: R25, createdAt: '2' },
  ];
  const { suggestions, summary } = generateSuggestions({
    project: { rate: R30, aspect: '9:16' },
    source: src,
    sourceMeasures: { hasAudio: true, silences: [[10, 12], [30, 31]], loudest: { start: 40, end: 43 } },
    refMeasures: { avgShotSec: 3 },
    dna: { targetLengthSec: 30, ctaText: 'Follow for more' },
    direction: 'match',
    brief: 'Morning coffee routine\nshow the cafe',
    broll,
  });
  const main = suggestions.filter((s) => s.track === 'main');
  assert.equal(main[0].title, 'Hook');
  assert.equal(main[0].srcIn, secondsToFrames(40, NTSC));
  // contiguous main track at the project rate
  for (let i = 1; i < main.length; i++) assert.equal(main[i].start, main[i - 1].start + main[i - 1].duration);
  const total = main.at(-1).start + main.at(-1).duration;
  assert.ok(Math.abs(total - 900) <= main.length, `total ${total}`);
  assert.equal(summary.shotSec, 3);
  // no main shot covers a removed silence (10.1–11.9)
  for (const s of main) {
    const a = framesToSeconds(s.srcIn, NTSC);
    const b = framesToSeconds(s.srcOut, NTSC);
    assert.ok(b <= 10.15 || a >= 11.85, `shot ${a}-${b} crosses silence`);
  }
  const b = suggestions.filter((s) => s.track === 'broll');
  assert.ok(b.length >= 2);
  assert.equal(b[0].assetId, 'b2'); // "coffee" matches the brief
  assert.ok(suggestions.some((s) => s.title === 'Title card' && s.text === 'Morning coffee routine'));
  assert.ok(suggestions.some((s) => s.title === 'Call to action'));

  // Apply: approve everything except the second main shot.
  const withIds = suggestions.map((s, i) => ({ ...s, id: `s${i}`, status: 'approved' }));
  const rejected = withIds.find((s) => s.track === 'main' && s.order === 1);
  rejected.status = 'rejected';
  const tl = suggestionsToTimeline('p', withIds);
  const mainClips = getTrack(tl, 'main').clips;
  assert.equal(mainClips.length, main.length - 1);
  for (let i = 1; i < mainClips.length; i++) assert.equal(mainClips[i].start, mainClips[i - 1].start + mainClips[i - 1].duration);
  const issues = checkTimeline(tl, { rate: R30 }, new Map([
    ['src', { ...src, blobId: 'x' }], ['b1', { ...broll[0], blobId: 'y' }], ['b2', { ...broll[1], blobId: 'z' }],
  ]));
  assert.deepEqual(issues.filter((i) => i.severity === 'error'), []);
});

test('blueprint without audio analysis still produces a plan', () => {
  const { suggestions } = generateSuggestions({
    project: { rate: R30 },
    source: { id: 's', title: 's', durationSec: 12, rate: R30 },
    sourceMeasures: null,
    refMeasures: null,
    dna: { brollEverySec: 0 },
    direction: 'dna',
    brief: '',
    broll: [],
  });
  const main = suggestions.filter((s) => s.track === 'main');
  assert.ok(main.length >= 2);
  assert.equal(main[0].srcIn, 0);
  assert.equal(sourceDuration(0, 360, R30, R30), 360);
});

test('rankFootage scores keyword overlap', () => {
  const r = rankFootage([{ id: 'a', title: 'beach', tags: [] }, { id: 'b', title: 'x', tags: ['coffee', 'cafe'] }], 'coffee at the cafe');
  assert.equal(r[0].asset.id, 'b');
  assert.equal(r[0].score, 2);
});

test('any frame ratio: typed, reduced, limited, and a video\'s own', async () => {
  const { parseAspect, aspectOfSize, placeRect, visiblePart } = await import('../js/time.js');
  assert.equal(parseAspect('4:5').key, '4:5');
  assert.equal(parseAspect('1080x1350').key, '4:5');
  assert.equal(parseAspect('16 / 9').key, '16:9');
  assert.equal(parseAspect('1.91:1').key, '1.91:1');
  assert.equal(parseAspect('3:1').key, '3:1');
  assert.equal(parseAspect('4:1'), null);
  assert.equal(parseAspect('0:5'), null);
  assert.equal(parseAspect('wide'), null);
  assert.deepEqual(aspectSize('21:9'), { width: 2520, height: 1080 });
  assert.deepEqual(aspectSize('1.91:1'), { width: 2062, height: 1080 });
  assert.deepEqual(aspectSize('2:3'), { width: 1080, height: 1620 });
  assert.equal(aspectOfSize(1920, 1080), '16:9');
  assert.equal(aspectOfSize(1080, 1350), '4:5');
  assert.equal(aspectOfSize(1998, 1080), '1.85:1');
  assert.equal(aspectOfSize(0, 0), null);
  // Fill crops, fit shows it whole; pan picks the edge.
  assert.deepEqual(placeRect(1920, 1080, 1080, 1920, { fit: 'fit' }), { x: 0, y: 656.25, w: 1080, h: 607.5 });
  const fill = placeRect(1920, 1080, 1080, 1920, {});
  assert.equal(Math.round(fill.h), 1920);
  assert.equal(Math.round(placeRect(1920, 1080, 1080, 1920, { panX: -1 }).x), 0);
  assert.equal(Math.round(placeRect(1920, 1080, 1080, 1920, { panX: 1 }).x + fill.w), 1080);
  // Pan does nothing along an edge that doesn't overflow.
  assert.equal(placeRect(1920, 1080, 1080, 1920, { panY: 1 }).y, 0);
  // Only the part that shows is decoded.
  const v = visiblePart(1920, 1080, 1080, 1920, {});
  assert.deepEqual(v.crop, { left: 656, top: 0, width: 608, height: 1080 });
  assert.deepEqual(v.size, { width: 1080, height: 1920 });
});
