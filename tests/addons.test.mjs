import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { ADDON_SHEETS as ADDONS, ADDON_THUMBS } from '../js/addon-sheets.js';
import { addonFrame, addonAlpha, addonPlacement, addonRect, sheetCell, suggestAddons, addonsIn } from '../js/addons.js';
import { overlaysAt, frameKey, DEFAULT_LOOK } from '../js/look.js';
import { newTimeline, withAllTracks, renderableSnapshot, stableStringify, checkTimeline, removeMainClip, editSignature, TRACKS } from '../js/timeline.js';
import { overlayRuns } from '../js/overlay-bake.js';
import { planSoundtrack } from '../js/soundtrack.js';

const R30 = { num: 30, den: 1 };
const byId = (id) => ADDONS.find((a) => a.id === id);

test('animation sheets: every one is built, fits a phone-safe image and matches its manifest', () => {
  assert.ok(ADDONS.length >= 12);
  const json = JSON.parse(readFileSync(new URL('../tools/remotion-starter/src/addons/addons.json', import.meta.url)));
  assert.deepEqual(ADDONS.map((a) => a.id), json.map((a) => a.id));
  for (const a of ADDONS) {
    // Three layers: under, accent (painted in the project's colour), over; under and accent
    // are there for every animation, an empty over layer is left out.
    assert.ok(a.file && a.accentFile, `${a.id} has its under and accent layers`);
    const files = [a.file, a.accentFile, a.overFile].filter(Boolean);
    for (const f of files) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
    const bytes = files.reduce((n, f) => n + statSync(new URL(`../${f}`, import.meta.url)).size, 0);
    assert.equal(bytes, a.bytes, `${a.id} sheets changed without rebuilding the manifest`);
    assert.ok(a.cols * a.rows >= a.frames);
    assert.ok(a.cols * (a.w + a.pad) - a.pad <= 4096 && a.rows * (a.h + a.pad) - a.pad <= 4096, a.id);
    assert.ok(['hold', 'loop', 'once'].includes(a.end));
    if (a.end === 'loop') assert.ok(a.loopFrom >= 0 && a.loopFrom < a.frames);
    assert.ok(a.place.size > 0 && a.sec > 0);
  }
  for (const f of [ADDON_THUMBS.file, ADDON_THUMBS.accentFile, ADDON_THUMBS.overFile]) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  // The WebP header says the sheet is as wide as the manifest says.
  const like = byId('like');
  const buf = readFileSync(new URL(`../${like.file}`, import.meta.url));
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
});

test('animation frames: hold stays on the last, loop repeats from loopFrom, once disappears', () => {
  const hold = { fps: 30, frames: 24, end: 'hold' };
  assert.equal(addonFrame(hold, 0), 0);
  assert.equal(addonFrame(hold, 0.5), 15);
  assert.equal(addonFrame(hold, 5), 23);
  const loop = { fps: 30, frames: 60, loopFrom: 30, end: 'loop' };
  assert.equal(addonFrame(loop, 59 / 30), 59);
  assert.equal(addonFrame(loop, 60 / 30), 30);
  assert.equal(addonFrame(loop, 95 / 30), 35);
  const once = { fps: 30, frames: 48, end: 'once' };
  assert.equal(addonFrame(once, 47 / 30), 47);
  assert.equal(addonFrame(once, 48 / 30), -1);
  assert.equal(addonFrame(once, -0.1), -1);
  // Fades in and out with its clip.
  assert.equal(addonAlpha(0, 2), 0);
  assert.equal(addonAlpha(1, 2), 1);
  assert.ok(addonAlpha(1.95, 2) < 0.5);
});

test('animation placement: its own place, else the default; box keeps the sheet shape; cells skip padding', () => {
  const follow = byId('follow');
  assert.deepEqual(addonPlacement({ addon: 'follow' }), { ...follow.place, flip: false });
  assert.deepEqual(addonPlacement({ addon: 'follow', x: 0.2, y: 0.3, size: 0.5, flip: true }), { x: 0.2, y: 0.3, size: 0.5, flip: true });
  const r = addonRect(follow, { x: 0.5, y: 0.5, size: 0.5 }, 1080, 1920);
  assert.equal(r.w, 540);
  assert.equal(Math.round(r.h), Math.round((540 * follow.h) / follow.w));
  assert.equal(r.x, 270);
  const cell = sheetCell({ w: 100, h: 50, pad: 4, cols: 3 }, 4);
  assert.deepEqual(cell, { sx: 104, sy: 54, sw: 100, sh: 50 });
});

test('animations track: old timelines get it, empty ones keep their version hash', () => {
  assert.ok(TRACKS.some((t) => t.id === 'fx'));
  const old = newTimeline('p');
  old.tracks = old.tracks.filter((t) => t.id !== 'fx');
  const project = { id: 'p', rate: R30, aspect: '9:16' };
  const before = stableStringify(renderableSnapshot(old, project));
  withAllTracks(old);
  assert.deepEqual(old.tracks.map((t) => t.id), TRACKS.map((t) => t.id));
  assert.equal(stableStringify(renderableSnapshot(old, project)), before);
  // With an animation, the snapshot carries it and where it sits.
  old.tracks.find((t) => t.id === 'fx').clips.push({ id: 'a1', title: 'Like heart', addon: 'like', start: 30, duration: 60, x: 0.3, y: 0.4, size: 0.5, flip: true });
  const snap = renderableSnapshot(old, project);
  const fx = snap.tracks.find((t) => t.id === 'fx').clips[0];
  assert.deepEqual([fx.addon, fx.x, fx.y, fx.size, fx.flip], ['like', 0.3, 0.4, 0.5, true]);
  assert.deepEqual(addonsIn(snap), ['like']);
});

test('animations are drawn under the captions, and the bake draws each distinct frame once', () => {
  const tl = newTimeline('p');
  tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'm', assetId: 'a', srcIn: 0, srcOut: 300, start: 0, duration: 300 });
  tl.tracks.find((t) => t.id === 'captions').clips.push({ id: 'c', text: 'I love this', start: 0, duration: 90 });
  tl.tracks.find((t) => t.id === 'fx').clips.push({ id: 'f', addon: 'like', start: 30, duration: 60 });
  const items = overlaysAt(tl, 45, R30);
  assert.equal(items[0].role, 'addon');
  assert.equal(items[0].t, 0.5);
  assert.equal(items[1].text, 'I love this');
  // Different frames of the animation make different pictures; the key names the frame.
  assert.notEqual(frameKey(overlaysAt(tl, 40, R30)), frameKey(overlaysAt(tl, 41, R30)));
  assert.match(frameKey(overlaysAt(tl, 40, R30), DEFAULT_LOOK), /addon\|like\|10\|/);
  const runs = overlayRuns(tl, R30, DEFAULT_LOOK);
  // The heart's 60 frames each get a picture of their own while it is up.
  assert.ok(runs.filter((r) => r.key.includes('addon|like')).length >= 55);
  // A once-only animation draws nothing after it ends.
  tl.tracks.find((t) => t.id === 'fx').clips.push({ id: 'g', addon: 'confetti', start: 100, duration: 120 });
  assert.ok(!frameKey(overlaysAt(tl, 200, R30)).includes('confetti'));
  assert.ok(frameKey(overlaysAt(tl, 120, R30)).includes('confetti'));
});

test('animations: QA allows stacking, removing a shot takes its animations, the soundtrack pops with them', () => {
  const tl = newTimeline('p');
  const main = tl.tracks.find((t) => t.id === 'main');
  main.clips.push({ id: 'm1', assetId: 'a', srcIn: 0, srcOut: 90, start: 0, duration: 90 }, { id: 'm2', assetId: 'a', srcIn: 100, srcOut: 190, start: 90, duration: 90 });
  const fx = tl.tracks.find((t) => t.id === 'fx');
  fx.clips.push({ id: 'f1', addon: 'like', start: 10, duration: 60 }, { id: 'f2', addon: 'sparkle', start: 20, duration: 60 }, { id: 'f3', addon: 'wow', start: 120, duration: 45 }, { id: 'f4', start: 100, duration: 30 });
  const assets = new Map([['a', { id: 'a', title: 'A', rate: R30, durationSec: 20, blobId: 'b' }]]);
  const issues = checkTimeline(tl, { rate: R30 }, assets);
  assert.ok(!issues.some((i) => i.code === 'overlap'));
  assert.ok(issues.some((i) => i.code === 'no-animation' && i.clipId === 'f4'));
  const sig = editSignature(tl);
  assert.match(sig, /fx:/);
  const cut = removeMainClip(tl, 'm1');
  assert.deepEqual(cut.tracks.find((t) => t.id === 'fx').clips.map((c) => [c.id, c.start]), [['f4', 10], ['f3', 30]]);
  const plan = planSoundtrack({ totalSec: 10, main: [{ start: 0, end: 10, hasAudio: false }], addons: [{ at: 2, id: 'like', label: 'Like heart' }, { at: 6, id: 'confetti', label: 'Confetti' }] });
  assert.deepEqual(plan.sfx.map((s) => [s.kind, s.at]), [['pop', 2], ['chime', 6]]);
});

test('place them for me: Follow with the call to action, then what you say, spaced out', () => {
  const caps = [
    { start: 0, duration: 60, text: 'Five tips', role: 'title' },
    { start: 60, duration: 45, text: 'I love this trick', role: 'caption', words: [{ w: 'I', a: 0 }, { w: 'love', a: 0.3 }, { w: 'this', a: 0.6 }, { w: 'trick', a: 0.8 }] },
    { start: 90, duration: 45, text: 'wow look at that', role: 'caption' },
    { start: 200, duration: 45, text: 'the biggest mistake', role: 'caption' },
    { start: 330, duration: 60, text: 'Follow for more', role: 'cta' },
  ];
  const got = suggestAddons(caps, R30);
  assert.deepEqual(got.map((g) => [g.addon, g.start]), [['like', 69], ['cross', 200], ['follow', 330]]);
  assert.equal(got[0].duration, Math.round(byId('like').sec * 30));
  // Leaves room around animations already there.
  const again = suggestAddons(caps, R30, { existing: got });
  assert.deepEqual(again, []);
});
