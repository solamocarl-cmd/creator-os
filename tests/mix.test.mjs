import test from 'node:test';
import assert from 'node:assert/strict';
import { trackGain, clipGain, fadeAt, fadesOf, setFlags, cleanFlags, setMusicFades, distorts } from '../js/mix.js';
import { renderableSnapshot, stableStringify } from '../js/timeline.js';
import { setMix } from '../js/screens/editor-tools.js';
import { buildPlan } from '../worker/plan.mjs';

const R30 = { num: 30, den: 1 };
const tl = () => ({
  projectId: 'p',
  tracks: [
    { id: 'main', clips: [{ id: 'a', assetId: 's', srcIn: 0, srcOut: 150, start: 0, duration: 150, zoom: 1, volume: 1 }] },
    { id: 'broll', clips: [] },
    { id: 'captions', clips: [] },
    { id: 'fx', clips: [] },
    { id: 'audio', clips: [
      { id: 'm', assetId: 'm', srcIn: 0, srcOut: 150, start: 0, duration: 150, volume: 0.3, soundtrack: true },
      { id: 'x', assetId: 'x', srcIn: 0, srcOut: 15, start: 30, duration: 15, volume: 1 },
    ] },
  ],
});

test('mixer: mute and solo silence the right groups', () => {
  let t = tl();
  assert.equal(trackGain(t, 'main'), 1);
  t = setFlags(t, 'music', { mute: true });
  assert.equal(trackGain(t, 'audio'), 0);
  assert.equal(trackGain(t, 'main'), 1);
  assert.equal(clipGain(t, 'audio', t.tracks[4].clips[0]), 0);
  t = setFlags(t, 'music', { mute: false });
  assert.equal(t.mixFlags, undefined, 'all off leaves nothing behind');
  t = setFlags(t, 'voice', { solo: true });
  assert.equal(trackGain(t, 'main'), 1);
  assert.equal(trackGain(t, 'audio'), 0, 'solo on your voice quiets the music');
  assert.equal(clipGain(t, 'main', { volume: 2.5 }), 2, 'a clip goes up to 200%');
  assert.deepEqual(cleanFlags({ voice: { mute: false }, music: { solo: true } }), { music: { solo: true } });
});

test('mixer: fades shape the start and end and never overlap', () => {
  const c = { fadeIn: 1, fadeOut: 2 };
  assert.equal(fadeAt(c, 0, 10), 0);
  assert.equal(fadeAt(c, 0.5, 10), 0.5);
  assert.equal(fadeAt(c, 5, 10), 1);
  assert.equal(fadeAt(c, 9, 10), 0.5);
  assert.deepEqual(fadesOf({ fadeIn: 3, fadeOut: 3 }, 4), { fadeIn: 2, fadeOut: 2 });
  assert.equal(fadeAt({}, 0, 10), 1);
  const t = setMusicFades(tl(), R30, { fadeIn: 1, fadeOut: 2 });
  const [music, sfx] = t.tracks[4].clips;
  assert.equal(music.fadeIn, 1);
  assert.equal(music.fadeOut, 2);
  assert.equal(sfx.fadeIn, undefined, 'a short sound effect keeps its attack');
  assert.equal(setMusicFades(t, R30, { fadeIn: 0 }).tracks[4].clips[0].fadeIn, undefined);
});

test('mixer: group levels go up to 200%', () => {
  const t = setMix(tl(), 'voice', 2.4);
  assert.equal(t.mix.voice, 2);
  assert.equal(t.tracks[0].clips[0].volume, 2);
});

test('mixer: saved versions carry mute, solo and fades, and stay the same without them', () => {
  const project = { id: 'p', rate: R30, aspect: '9:16' };
  const plain = stableStringify(renderableSnapshot(tl(), project));
  assert.ok(!plain.includes('mixFlags') && !plain.includes('fadeIn'), 'nothing new in an untouched edit');
  const t = setMusicFades(setFlags(tl(), 'music', { mute: true }), R30, { fadeOut: 2 });
  const snap = renderableSnapshot(t, project);
  assert.deepEqual(snap.mixFlags, { music: { mute: true } });
  assert.equal(snap.tracks.find((x) => x.id === 'audio').clips[0].fadeOut, 2);
});

test('mixer: the FFmpeg worker plays the same mix', () => {
  const t = setMusicFades(tl(), R30, { fadeIn: 1, fadeOut: 2 });
  const pkg = (timeline) => ({
    format: 'creator-os-package',
    project: { id: 'p', title: 'T', rate: R30, aspect: '9:16', width: 540, height: 960 },
    timeline: { ...renderableSnapshot(timeline, { id: 'p', rate: R30, aspect: '9:16' }) },
    assets: [{ id: 's', title: 'S', rate: R30, size: 1 }, { id: 'm', title: 'M', rate: R30, size: 1 }, { id: 'x', title: 'X', rate: R30, size: 1 }],
  });
  const media = new Map([['s', { path: '/s.mp4', hasAudio: true }], ['m', { path: '/m.m4a', hasAudio: true }], ['x', { path: '/x.wav', hasAudio: true }]]);
  const fc = (p) => p.args[p.args.indexOf('-filter_complex') + 1];
  const a = fc(buildPlan(pkg(t), media, { fontFile: 'f.ttf' }));
  assert.match(a, /volume=0\.3,afade=t=in:st=0:d=1,afade=t=out:st=3:d=2,adelay=0/);
  const solo = fc(buildPlan(pkg(setFlags(t, 'voice', { solo: true })), media, { fontFile: 'f.ttf' }));
  assert.match(solo, /volume=0,afade=t=in/, 'the music is quiet while your voice is on solo');
  assert.match(solo, /volume=1,/);
});

test('mixer: distortion warning', () => {
  assert.equal(distorts(0.6, 1), false);
  assert.equal(distorts(0.6, 1.7), true);
});
