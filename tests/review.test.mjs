// The editor's notes (review.js) and the picture's finishing touches (picture.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewEdit, applyFix, trimClip, cutSource, splitPunch, spokenWords } from '../js/review.js';
import { pictureOf, isNeutral, gradePixels, pictureFilter, pictureLuts, describePicture, PICTURE_PRESETS } from '../js/picture.js';
import { captionPlace, frameKey } from '../js/look.js';
import { newTimeline, getTrack, clipEnd, checkTimeline } from '../js/timeline.js';
import { buildPlan } from '../worker/plan.mjs';

const R = { num: 30, den: 1 };
const project = { id: 'p1', title: 'Three leg day mistakes you make', rate: R, aspect: '9:16', goal: { id: 'teach', action: 'Follow for part two' } };
const asset = { id: 'a1', title: 'take', rate: R, durationSec: 20, blobId: 'b1', role: 'source', width: 1080, height: 1920 };
const assets = new Map([['a1', asset]]);
// Speech: starts at 1.2 s, a 1.5 s pause after "squat.", ends at 9.0 s; the clip runs to 12 s.
const said = 'Most people ruin leg day with one mistake. They never squat. Here is the fix. Go deep and slow every rep.';
function wordsFrom(text, start, gapAfter = {}) {
  let t = start;
  return text.split(' ').map((w, i) => {
    const out = { w, s: +t.toFixed(2), e: +(t + 0.3).toFixed(2) };
    t += 0.4 + (gapAfter[i] || 0);
    return out;
  });
}
const words = wordsFrom(said, 1.2, { 9: 1.5 });
const transcripts = new Map([['a1', words]]);
function timeline() {
  const tl = newTimeline('p1');
  getTrack(tl, 'main').clips.push({ id: 'm1', title: 'Take', assetId: 'a1', srcIn: 0, srcOut: 360, start: 0, duration: 360, zoom: 1, volume: 1 });
  return tl;
}

test('the review finds dead air at the start, pauses, a long shot, no captions, no end card', () => {
  const rep = reviewEdit({ timeline: timeline(), project, assets, transcripts, look: {} });
  const ids = rep.notes.map((n) => n.id);
  for (const id of ['dead-start', 'no-early-text', 'pauses', 'no-captions', 'no-cta', 'dead-end', 'no-music', 'picture']) assert.ok(ids.includes(id), `${id} in ${ids}`);
  assert.ok(ids.some((id) => id.startsWith('long-')));
  assert.ok(rep.score < 70, `score ${rep.score}`);
  assert.equal(rep.areas.length, 6);
  // Every fix note says what it will do.
  for (const n of rep.notes.filter((x) => x.fix)) assert.ok(n.fix.label && n.fix.kind);
  // Fixes come first, good notes last.
  assert.equal(rep.notes[0].level, 'fix');
});

test('applying every fix tightens the edit and raises the score', () => {
  let tl = timeline();
  const look = {};
  const before = reviewEdit({ timeline: tl, project, assets, transcripts, look });
  const fixes = before.notes.filter((n) => n.fix && n.fix.kind !== 'soundtrack').map((n) => n.fix);
  const res = applyFix(fixes, { timeline: tl, project, assets, transcripts });
  tl = res.timeline;
  Object.assign(look, res.lookPatch);
  assert.ok(res.changed);
  assert.match(res.message, /first word/i);
  // Starts on the first word (with a short lead), ends just after the last.
  const sw = spokenWords(tl, R, assets, transcripts);
  assert.ok(sw[0].s < 0.2, `first word at ${sw[0].s}`);
  const end = Math.max(...getTrack(tl, 'main').clips.map(clipEnd)) / 30;
  assert.ok(end - sw[sw.length - 1].e < 0.5);
  // The 1.5 s pause is gone and no clip overlaps another.
  for (let i = 1; i < sw.length; i++) assert.ok(sw[i].s - sw[i - 1].e < 0.6, `gap at ${sw[i].w}`);
  const main = getTrack(tl, 'main').clips;
  for (let i = 1; i < main.length; i++) assert.equal(main[i].start, clipEnd(main[i - 1]));
  // Captions, a title card and an end card are there, and in the right places.
  const caps = getTrack(tl, 'captions').clips;
  assert.ok(caps.some((c) => c.auto));
  assert.ok(caps.some((c) => c.role === 'title' && c.start === 0));
  const cta = caps.find((c) => c.role === 'cta');
  assert.equal(clipEnd(cta), Math.max(...main.map(clipEnd)));
  assert.equal(look.picture.contrast > 1, true);
  const after = reviewEdit({ timeline: tl, project, assets, transcripts, look });
  assert.ok(after.score > before.score + 20, `${before.score} -> ${after.score}`);
  assert.equal(checkTimeline(tl, project, assets).filter((i) => i.severity === 'error').length, 0);
});

test('cutSource splits a shot around a stretch and moves what follows up', () => {
  const tl = timeline();
  getTrack(tl, 'captions').clips.push({ id: 'k1', title: 'later', text: 'later', start: 300, duration: 30 });
  const res = cutSource(tl, 'm1', 4, 5, { assetRate: R, rate: R });
  assert.equal(res.removed, 30);
  const main = getTrack(res.timeline, 'main').clips;
  assert.equal(main.length, 2);
  assert.deepEqual([main[0].srcIn, main[0].srcOut, main[1].srcIn, main[1].srcOut], [0, 120, 150, 360]);
  assert.equal(main[1].start, 120);
  assert.equal(getTrack(res.timeline, 'captions').clips[0].start, 270);
  // Never the whole shot.
  assert.equal(cutSource(tl, 'm1', 0, 12, { assetRate: R, rate: R }).removed, 0);
});

test('trimClip nudges by single frames and the rest follows on the main track', () => {
  const tl = timeline();
  getTrack(tl, 'main').clips.push({ id: 'm2', assetId: 'a1', srcIn: 0, srcOut: 30, start: 360, duration: 30 });
  const a = trimClip(tl, 'm1', 'out', 1, { assetRate: R, rate: R });
  assert.equal(getTrack(a, 'main').clips[0].duration, 359);
  assert.equal(getTrack(a, 'main').clips[1].start, 359);
  const b = trimClip(a, 'm1', 'out', -1, { assetRate: R, rate: R, sourceFrames: 600 });
  assert.equal(getTrack(b, 'main').clips[1].start, 360);
  const c = trimClip(tl, 'm1', 'in', 1, { assetRate: R, rate: R });
  assert.equal(getTrack(c, 'main').clips[0].srcIn, 1);
  assert.equal(getTrack(c, 'main').clips[1].start, 359);
  // Can't go before the start of the source.
  assert.equal(getTrack(trimClip(tl, 'm1', 'in', -5, { assetRate: R, rate: R }), 'main').clips[0].srcIn, 0);
});

test('splitPunch changes the picture on a sentence break without losing a frame', () => {
  const out = splitPunch(timeline(), 150, { assetRate: R, rate: R });
  const [a, b] = getTrack(out, 'main').clips;
  assert.equal(a.duration + b.duration, 360);
  assert.equal(b.srcIn, a.srcOut);
  assert.equal(b.zoom, 1.12);
});

test('a clean, captioned, graded edit reads as ready', () => {
  let tl = timeline();
  const fixes = reviewEdit({ timeline: tl, project, assets, transcripts, look: {} }).notes.filter((n) => n.fix).map((n) => n.fix);
  const res = applyFix(fixes, { timeline: tl, project, assets, transcripts });
  tl = res.timeline;
  getTrack(tl, 'audio').clips.push({ id: 'mu', assetId: 'a1', srcIn: 0, srcOut: 30, start: 0, duration: 30, soundtrack: true, volume: 0.3 });
  const rep = reviewEdit({ timeline: tl, project, assets, transcripts, look: res.lookPatch });
  assert.ok(rep.notes.filter((n) => n.level === 'fix').length === 0, JSON.stringify(rep.notes.filter((n) => n.level === 'fix')));
  assert.ok(rep.score >= 75, `score ${rep.score}`);
});

test('picture: neutral by default, presets in range, describes itself', () => {
  assert.ok(isNeutral(pictureOf({})));
  assert.equal(pictureFilter({}), '');
  assert.deepEqual(pictureOf({ picture: { contrast: 9, saturation: -1 } }), { brightness: 0, contrast: 1.5, saturation: 0, warmth: 0 });
  for (const [, , p] of PICTURE_PRESETS) assert.deepEqual(pictureOf({ picture: p }), p);
  assert.equal(describePicture({ saturation: 0, contrast: 1.15 }), 'Contrast +15%, black and white');
  // Grey stays grey under colour and warmth changes only through warmth.
  const px = new Uint8ClampedArray([128, 128, 128, 255]);
  gradePixels(px, { saturation: 1.8 });
  assert.deepEqual([...px.slice(0, 3)], [128, 128, 128]);
  gradePixels(px, { warmth: 1 });
  assert.ok(px[0] > px[1] && px[2] < px[1]);
  // Contrast keeps the middle and spreads the ends.
  const [lr] = pictureLuts({ contrast: 1.2 });
  assert.ok(Math.abs(lr[128] - 128) <= 1 && lr[20] < 20 && lr[235] > 235);
});

test('picture: the worker gets the same grade, before captions', () => {
  const pkg = {
    project: { ...project, width: 1080, height: 1920 },
    timeline: { rate: R, aspect: '9:16', look: { picture: { contrast: 1.2, saturation: 0 } }, tracks: [
      { id: 'main', clips: [{ id: 'm1', assetId: 'a1', srcIn: 0, srcOut: 90, start: 0, duration: 90, zoom: 1 }] },
      { id: 'captions', clips: [{ id: 'c1', text: 'hi', start: 0, duration: 30 }] },
    ] },
    assets: [asset],
  };
  const plan = buildPlan(pkg, new Map([['a1', { path: 'a.mp4', hasAudio: true }]]), { fontFile: 'f.ttf' });
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  const grade = graph.indexOf('lutrgb=');
  assert.ok(grade > 0 && graph.includes('colorchannelmixer='));
  assert.ok(grade < graph.indexOf('drawtext='), 'grade comes before captions');
});

test('caption size and position: clamped, and part of what a frame looks like', () => {
  assert.deepEqual(captionPlace({}), { size: 1, y: 0, x: 0, moved: false });
  assert.deepEqual(captionPlace({ captionSize: 3, captionY: -1 }), { size: 1.4, y: -0.3, x: 0, moved: true });
  assert.deepEqual(captionPlace({ captionX: 1 }), { size: 1, y: 0, x: 0.3, moved: true });
  const it = [{ role: 'caption', text: 'hello there', t: 1, dur: 2 }];
  assert.notEqual(frameKey(it, { captionSize: 1.2 }), frameKey(it, {}));
  assert.notEqual(frameKey(it, { captionY: -0.1 }), frameKey(it, {}));
  assert.equal(frameKey(it, { captionSize: 1, captionY: 0 }), frameKey(it, {}));
});
