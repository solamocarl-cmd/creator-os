import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, renderKey, loudnessCorrection, wrapText, DEFAULT_SETTINGS } from '../worker/plan.mjs';

const R30 = { num: 30, den: 1 };
const NTSC = { num: 30000, den: 1001 };

function pkg(extra = {}) {
  return {
    format: 'creator-os-package',
    project: { id: 'p', title: 'T', rate: R30, aspect: '9:16', width: 540, height: 960 },
    timeline: {
      rate: R30,
      aspect: '9:16',
      tracks: [
        { id: 'main', clips: [
          { id: 'a', title: 'A', assetId: 's', srcIn: 0, srcOut: 90, start: 0, duration: 90, zoom: 1, volume: 1 },
          { id: 'b', title: 'B', assetId: 's', srcIn: 300, srcOut: 360, start: 90, duration: 60, zoom: 1.12, volume: 1 },
        ] },
        { id: 'broll', clips: [{ id: 'c', title: 'C', assetId: 'r', srcIn: 25, srcOut: 75, start: 30, duration: 60, zoom: 1, volume: 1 }] },
        { id: 'captions', clips: [{ id: 'd', title: 'D', text: 'Hello there world', start: 0, duration: 45 }] },
        { id: 'audio', clips: [{ id: 'e', title: 'E', assetId: 'm', srcIn: 0, srcOut: 150, start: 0, duration: 150, volume: 0.25 }] },
      ],
    },
    assets: [
      { id: 's', title: 'S', rate: NTSC, size: 10 },
      { id: 'r', title: 'R', rate: { num: 25, den: 1 }, size: 20 },
      { id: 'm', title: 'M', rate: R30, size: 30 },
    ],
    ...extra,
  };
}

const media = new Map([
  ['s', { path: '/m/s.mp4', hasAudio: true }],
  ['r', { path: '/m/r.webm', hasAudio: false }],
  ['m', { path: '/m/m.m4a', hasAudio: true }],
]);

test('plan: inputs are trimmed at the source rate and placed at the project rate', () => {
  const plan = buildPlan(pkg(), media, { fontFile: 'font.ttf' });
  assert.equal(plan.totalFrames, 150);
  assert.equal(plan.totalSec, 5);
  const a = plan.args;
  // second main clip: srcIn 300 at 30000/1001 = 10.01 s
  const i = a.indexOf('/m/s.mp4', a.indexOf('/m/s.mp4') + 1);
  assert.equal(a[i - 5], '-ss');
  assert.equal(a[i - 4], '10.01');
  assert.equal(a[i - 2], '2');
  // b-roll: 25 fps, srcIn 25 = 1 s
  const j = a.indexOf('/m/r.webm');
  assert.equal(a[j - 4], '1');
  const fc = a[a.indexOf('-filter_complex') + 1];
  assert.match(fc, /setpts=PTS-STARTPTS\+\(90\*1\/30\)\/TB/);
  assert.match(fc, /scale=606:1076/); // 12% punch-in on 540x960, even sizes
  assert.match(fc, /trim=end_frame=150/);
  assert.match(fc, /adelay=0:all=1/);
  assert.match(fc, /volume=0.25/);
  assert.match(fc, /drawtext=fontfile=font.ttf:textfile=cap_0_0.txt/);
  assert.ok(!/\[2:a\]/.test(fc), 'b-roll audio is not mixed');
  assert.deepEqual(plan.captionFiles.map((c) => c.text), ['Hello there world']);
});

test('plan: placeholders are skipped with a warning, and no font means no captions', () => {
  const p = pkg();
  p.timeline.tracks[1].clips[0].assetId = null;
  const plan = buildPlan(p, media, { fontFile: null });
  const codes = plan.warnings.map((w) => w.code);
  assert.ok(codes.includes('placeholder-skipped'));
  assert.ok(codes.includes('no-font'));
});

test('plan: empty main track is refused', () => {
  const p = pkg();
  p.timeline.tracks[0].clips = [];
  assert.throws(() => buildPlan(p, media, {}), /main track is empty/);
});

test('render key changes with the timeline and settings, not with key order', () => {
  const a = renderKey(pkg(), DEFAULT_SETTINGS);
  assert.equal(a, renderKey(pkg(), { ...DEFAULT_SETTINGS }));
  const p = pkg();
  p.timeline.tracks[0].clips[0].duration = 89;
  assert.notEqual(a, renderKey(p, DEFAULT_SETTINGS));
  assert.notEqual(a, renderKey(pkg(), { ...DEFAULT_SETTINGS, crf: 18 }));
});

test('loudness correction', () => {
  const s = { loudnessTarget: -14, truePeak: -1.5 };
  assert.equal(loudnessCorrection({ integrated: -14.2, truePeak: -5 }, s), null);
  assert.deepEqual(loudnessCorrection({ integrated: -20, truePeak: -10 }, s), { gainDb: 6, limit: null });
  const lim = loudnessCorrection({ integrated: -20, truePeak: -3 }, s);
  assert.equal(lim.gainDb, 6);
  assert.ok(lim.limit > 0.7 && lim.limit < 0.85);
  assert.equal(loudnessCorrection({ integrated: -Infinity, truePeak: -Infinity }, s), null);
});

test('wrapText', () => {
  assert.deepEqual(wrapText('one two three four', 9), ['one two', 'three', 'four']);
  assert.equal(wrapText('a '.repeat(50), 3).length, 4);
});

test('plan: framing (fill, fit with bars, blurred background, pan) matches the app', () => {
  const sized = (fit, pan = {}) => {
    const p = pkg();
    p.project.fit = fit;
    p.assets[0].width = 1920; // a landscape source in a 540x960 frame
    p.assets[0].height = 1080;
    Object.assign(p.timeline.tracks[0].clips[0], pan);
    const fc = buildPlan(p, media, {}).args;
    return fc[fc.indexOf('-filter_complex') + 1].split(';').map((f) => f.trim()).find((f) => f.startsWith('[0:v]'));
  };
  // Fill: the middle 607x1080 of the source, scaled to the frame.
  assert.match(sized('fill'), /crop=608:1080:656:0,scale=540:960,pad=540:960:0:0:black/);
  // Pan right: the right-hand edge of the source.
  assert.match(sized('fill', { panX: 1 }), /crop=608:1080:1312:0,/);
  // Fit: the whole picture, 540x304, centred on black.
  assert.match(sized('fit'), /crop=1920:1080:0:0,scale=540:304,pad=540:960:0:328:black/);
  // Blur: the same picture over a blurred, darkened copy that fills the frame.
  const blur = buildPlan((() => { const p = pkg(); p.project.fit = 'blur'; Object.assign(p.assets[0], { width: 1920, height: 1080 }); return p; })(), media, {}).args;
  const fc = blur[blur.indexOf('-filter_complex') + 1];
  assert.match(fc, /split=2\[v0bg0\]\[v0fg0\]/);
  assert.match(fc, /\[v0bg0\]scale=540:960:force_original_aspect_ratio=increase,crop=540:960,boxblur=\d+:3,lutyuv=y=val\*0.65\[v0bg\]/);
  assert.match(fc, /\[v0bg\]\[v0fg\]overlay=0:328/);
});

test('plan: captions and cards follow the look (accent cards, outlined captions, progress bar)', () => {
  const p = pkg();
  p.project.look = { captionStyle: 'bold', accent: '#2EE6A6', progressBar: true };
  p.timeline.tracks.find((t) => t.id === 'captions').clips = [
    { id: 't', title: 'Title card', role: 'title', text: 'Three tips', start: 0, duration: 30 },
    { id: 'c', title: 'Caption', text: 'Hello there world', start: 30, duration: 30 },
    { id: 'e', title: 'Call to action', text: 'Follow for more', start: 60, duration: 30 },
  ];
  const plan = buildPlan(p, media, { fontFile: 'font.ttf' });
  const fc = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.match(fc, /boxcolor=0x2EE6A6/, 'cards on the accent colour');
  assert.equal((fc.match(/boxcolor=0x2EE6A6/g) || []).length, 2, 'title and end card (role from the title too)');
  assert.match(fc, /borderw=\d+:bordercolor=black/, 'bold captions are outlined');
  assert.match(fc, /alpha='if\(lt\(t,/, 'fades in and out');
  assert.match(fc, /color=c=0x2EE6A6:s=540x\d+/, 'progress bar in the accent colour');
  assert.match(fc, /overlay=x='-W\+W\*t\//);
  assert.ok(plan.warnings.some((w) => w.code === 'look-simplified'));
  // Boxed captions keep the dark box; the default look has no progress bar.
  p.project.look = { captionStyle: 'boxed', emojis: false };
  const plan2 = buildPlan(p, media, { fontFile: 'font.ttf' });
  const fc2 = plan2.args[plan2.args.indexOf('-filter_complex') + 1];
  assert.match(fc2, /boxcolor=black@0.6/);
  assert.ok(!fc2.includes("[bar]"), "no progress bar");
  assert.ok(!plan2.warnings.some((w) => w.code === 'look-simplified'));
});

test('plan: captions the app drew are laid over the video instead of drawtext', () => {
  const plan = buildPlan(pkg(), media, { fontFile: 'font.ttf', overlay: '/pkg/overlay/overlay.ffconcat' });
  const i = plan.args.indexOf('/pkg/overlay/overlay.ffconcat');
  assert.deepEqual(plan.args.slice(i - 5, i + 1), ['-f', 'concat', '-safe', '0', '-i', '/pkg/overlay/overlay.ffconcat']);
  const fc = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.doesNotMatch(fc, /drawtext/);
  assert.match(fc, /fps=30\/1:round=near,format=rgba/);
  assert.match(fc, /\[ovl\]overlay=eof_action=pass/);
  assert.equal(plan.captionFiles.length, 0);
  assert.ok(!plan.warnings.some((w) => w.code === 'look-simplified'));
});

test('plan: a shot pushes in toward the face, like the app', () => {
  const p = pkg();
  p.assets[0].width = 1080;
  p.assets[0].height = 1920;
  p.assets[0].focus = { x: 0.4, y: 0.35 };
  Object.assign(p.timeline.tracks[0].clips[0], { zoom: 1.2, push: 0.05 });
  const fc = buildPlan(p, media, {}).args;
  const v = fc[fc.indexOf('-filter_complex') + 1].split(';').map((f) => f.trim()).find((f) => f.startsWith('[0:v]'));
  assert.match(v, /scale=w='2\*trunc\(540\*\(1\+0\.05\*clip\(/);
  assert.match(v, /:eval=frame,crop=540:960:x='0\.\d+\*\(iw-ow\)':y='0\.\d+\*\(ih-oh\)'/);
  // No push: the plain crop as before.
  const q = pkg();
  Object.assign(q.assets[0], { width: 1080, height: 1920 });
  const fq = buildPlan(q, media, {}).args;
  assert.doesNotMatch(fq[fq.indexOf('-filter_complex') + 1], /eval=frame/);
});

test('plan: your voice is cleaned (rumble, noise, EQ, compressor), unless turned off', () => {
  const fcOf = (p) => { const a = buildPlan(p, media, {}).args; return a[a.indexOf('-filter_complex') + 1]; };
  const on = fcOf(pkg());
  assert.match(on, /\[\d+:a\]aresample=48000[^;]*highpass=f=80,afftdn=[^;]*acompressor=[^;]*volume=/);
  const p = pkg();
  p.timeline.voice = { clean: false };
  assert.doesNotMatch(fcOf(p), /afftdn/);
});

test('plan: a split B-roll fills the top half and keeps you in the bottom half', () => {
  const p = pkg();
  p.timeline.tracks.find((t) => t.id === 'broll').clips[0].layout = 'split';
  const a = buildPlan(p, media, {}).args;
  const fc = a[a.indexOf('-filter_complex') + 1];
  // The B-roll is made the size of the top half (540×480 here) …
  assert.match(fc, /\[2:v\][^;]*scale=540:480[^;]*crop=540:480\[v2\]/);
  // … your half is cut from the frame so far, around your face (centred here: no face found) …
  assert.match(fc, /\[base2\]split=2\[v2k\]\[v2s\];\s*\[v2s\]crop=w=540:h=480:x=0:y='240'/);
  // … and sits below it while the B-roll is on, with the accent line between.
  assert.match(fc, /overlay=x=0:y=480:enable='gte\(t,1\)\*lt\(t,3\)'/);
  assert.match(fc, /drawbox=x=0:y=477:w=540:h=6/);
  // A B-roll over two of your shots: a cut point for each.
  p.timeline.tracks.find((t) => t.id === 'broll').clips[0].duration = 90;
  const a2 = buildPlan(p, media, {}).args;
  assert.match(a2[a2.indexOf('-filter_complex') + 1], /y='if\(lt\(t,3\),240,240\)'/);
  // Landscape: no split, the B-roll covers the frame as before.
  const q = pkg();
  q.project.aspect = q.timeline.aspect = '16:9';
  q.project.width = 960; q.project.height = 540;
  q.timeline.tracks.find((t) => t.id === 'broll').clips[0].layout = 'split';
  const b = buildPlan(q, media, {}).args;
  assert.doesNotMatch(b[b.indexOf('-filter_complex') + 1], /drawbox=x=0:y=/);
});
