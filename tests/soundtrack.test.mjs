import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SR, MOODS, themeFor, makeMusic, makeSfx, SFX, planSoundtrack, duckEnvelope, mixSoundtrack, encodeWav, rmsDb, musicGain, hashSeed,
} from '../js/soundtrack.js';
import { build } from '../js/workers/soundtrack-worker.js';
import { editFacts, voiceLevel, soundOf } from '../js/soundtrack-build.js';
import { lookOf, emojiFor, wordAt, motion, overlaysAt, inkOn, DEFAULT_LOOK } from '../js/look.js';
import { checkTimeline, editSignature, renderableSnapshot } from '../js/timeline.js';

const R30 = { num: 30, den: 1 };
const finite = (a) => a.every((x) => Number.isFinite(x));
const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const rmsOf = (a, from, to) => {
  let s = 0;
  from = Math.floor(from);
  to = Math.floor(to);
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
};

test('theme: the goal sets the mood, and what is said can change it', () => {
  assert.equal(themeFor({ goal: 'teach' }).mood, 'upbeat');
  assert.equal(themeFor({ goal: 'story' }).mood, 'cinematic');
  assert.equal(themeFor({ goal: 'tidy' }).mood, 'gentle');
  assert.equal(themeFor({ goal: 'sell' }).mood, 'bright');
  const t = themeFor({ text: 'my morning coffee routine, cozy and slow' });
  assert.ok(MOODS.some((m) => m.id === t.mood));
  assert.ok(t.why.length > 10, 'it says why');
  // No goal and nothing said: still a mood.
  assert.ok(MOODS.some((m) => m.id === themeFor({}).mood));
});

test('music: every mood is the asked length, finite, and never clips', () => {
  for (const m of MOODS) {
    const out = makeMusic(m.id, 6, { seed: hashSeed(m.id) });
    assert.equal(out.L.length, out.R.length);
    assert.ok(Math.abs(out.L.length - 6 * SR) <= SR * 0.05, `${m.id} length ${out.L.length / SR}`);
    assert.ok(finite(out.L) && finite(out.R), `${m.id} has no NaN`);
    assert.ok(peak(out.L) <= 0.9 && peak(out.R) <= 0.9, `${m.id} peak ${peak(out.L)}`);
    assert.ok(rmsDb([out.L, out.R]) > -40, `${m.id} is audible`);
    assert.ok(out.bpm > 50 && out.bpm < 180);
  }
});

test('music: the same seed makes the same music; another seed another', () => {
  const a = makeMusic('upbeat', 2, { seed: 5 });
  const b = makeMusic('upbeat', 2, { seed: 5 });
  const c = makeMusic('upbeat', 2, { seed: 6 });
  assert.deepEqual(a.L.slice(20000, 20050), b.L.slice(20000, 20050));
  assert.notDeepEqual(a.L.slice(0, SR * 2), c.L.slice(0, SR * 2));
});

test('sound effects: each one is short, finite and under full scale', () => {
  for (const kind of Object.keys(SFX)) {
    const s = makeSfx(kind);
    assert.ok(s.L.length > 0 && s.L.length < SR * 2.5, kind);
    assert.ok(finite(s.L) && peak(s.L) <= 1, kind);
  }
});

const EDIT = {
  totalSec: 20,
  main: [
    { start: 0, end: 4, isHook: true, hasAudio: true, speech: [[0.1, 1.5], [1.7, 3.8]] },
    { start: 4, end: 12, isHook: false, hasAudio: true, speech: [[4.2, 11.5]] },
    { start: 12, end: 20, isHook: false, hasAudio: true, speech: [[12.1, 19]] },
  ],
  broll: [{ start: 5, end: 7 }, { start: 5.5, end: 6 }, { start: 14, end: 16 }],
  titleAt: 0,
  ctaAt: null,
  ctaSpokenAt: 17,
};

test('plan: sound effects land on the title, the cut out of the hook, cutaways and the call to action', () => {
  const p = planSoundtrack(EDIT, { mood: 'upbeat' });
  const kinds = p.sfx.map((x) => x.kind);
  assert.ok(kinds.includes('pop'), 'pop on the title');
  assert.ok(kinds.includes('whoosh'), 'whoosh out of the hook');
  assert.ok(kinds.includes('chime'), 'chime on the call to action');
  for (let i = 1; i < p.sfx.length; i++) assert.ok(p.sfx[i].at - p.sfx[i - 1].at >= 1.2 - 1e-9, 'spaced out');
  assert.ok(p.sfx.length <= Math.ceil(EDIT.totalSec / 3), 'not too many');
  for (const x of p.sfx) assert.ok(x.at >= 0 && x.at < EDIT.totalSec && x.gain > 0 && x.why);
  // Gaps shorter than 0.35 s are joined into one stretch of talking.
  assert.deepEqual(p.speech[0], [0.1, 3.8]);
  assert.equal(planSoundtrack(EDIT, { sfx: false }).sfx.length, 0);
});

test('ducking: the music drops while you talk and comes back after', () => {
  const n = SR * 4;
  const env = duckEnvelope(n, [[1, 2]], { duckDb: -8 });
  const at = (s) => env[Math.floor(s * SR)];
  assert.ok(Math.abs(at(0.2) - 1) < 1e-3, 'full before');
  assert.ok(Math.abs(at(1.6) - 10 ** (-8 / 20)) < 0.02, '-8 dB while talking');
  assert.ok(at(3.8) > 0.95, 'back after');
  assert.ok(at(0.95) < 1 && at(0.95) > at(1.6), 'starts dropping just before the voice');
});

test('mix: music under speech is quieter than music in the gaps; the mix never clips', () => {
  const totalSec = 6;
  const music = makeMusic('upbeat', 3, { seed: 3 }); // shorter than the video: it loops
  const out = mixSoundtrack({ totalSec, music, musicLevel: 0.5, speech: [[2, 4]], sfx: [{ kind: 'pop', at: 0.5, gain: 0.5 }], sfxLevel: 1 });
  assert.equal(out.L.length, totalSec * SR);
  assert.ok(peak(out.L) <= 0.9 && peak(out.R) <= 0.9);
  const under = rmsOf(out.L, 2.6 * SR, 3.6 * SR);
  const gap = rmsOf(out.L, 4.9 * SR, 5.6 * SR);
  assert.ok(under < gap, `ducked ${under.toFixed(4)} < open ${gap.toFixed(4)}`);
  assert.ok(rmsOf(out.L, 4.4 * SR, 5 * SR) > 0, 'the loop keeps playing past the music length');
});

test('music level follows the voice: louder voice, louder music; the slider scales it', () => {
  assert.ok(musicGain(-15, { voiceDb: -12 }) > musicGain(-15, { voiceDb: -24 }));
  assert.ok(musicGain(-15, { musicVolume: 0.5 }) > musicGain(-15, { musicVolume: 0.1 }));
  assert.ok(musicGain(-15, { musicVolume: 0 }) < musicGain(-15, { musicVolume: 0.1 }));
});

test('wav: a valid 16-bit stereo PCM file', () => {
  const L = new Float32Array(100).fill(0.5);
  const wav = encodeWav([L, L], SR);
  const v = new DataView(wav instanceof ArrayBuffer ? wav : wav.buffer);
  const str = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  assert.equal(str(0), 'RIFF');
  assert.equal(str(8), 'WAVE');
  assert.equal(v.getUint16(22, true), 2, 'stereo');
  assert.equal(v.getUint32(24, true), SR);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 100 * 2 * 2);
  assert.equal(v.byteLength, 44 + 400);
});

test('worker build: music + sound effects in one wav, the length of the edit', () => {
  const p = planSoundtrack(EDIT, { mood: 'chill' });
  const out = build({ totalSec: 3, mood: 'chill', seed: 1, music: null, speech: [[0.5, 2]], sfx: p.sfx.filter((x) => x.at < 3), musicVolume: 0.25, voiceDb: -20 });
  const bytes = out.wav.byteLength;
  assert.equal(bytes, 44 + 3 * SR * 4);
  assert.ok(out.level > 0 && out.peak <= 0.9);
  // Sound effects only.
  const fx = build({ totalSec: 2, mood: null, seed: 1, music: null, speech: [], sfx: [{ kind: 'pop', at: 0.2, gain: 0.5 }], musicVolume: 0.25, voiceDb: -20 });
  assert.ok(fx.peak > 0);
});

// A small project: a hook and a body from one recording, a title card, a cutaway.
function project() {
  const tl = {
    projectId: 'p',
    tracks: [
      { id: 'main', clips: [
        { id: 'h', title: 'Hook', assetId: 'v', srcIn: 300, srcOut: 390, start: 0, duration: 90 },
        { id: 'b', title: 'Shot 2', assetId: 'v', srcIn: 0, srcOut: 240, start: 90, duration: 240 },
      ] },
      { id: 'broll', clips: [{ id: 'r', title: 'Cutaway', assetId: 'x', srcIn: 0, srcOut: 60, start: 120, duration: 60 }] },
      { id: 'captions', clips: [{ id: 't', title: 'Title card', role: 'title', text: 'Three tips', start: 0, duration: 60 }] },
      { id: 'audio', clips: [] },
    ],
  };
  const amap = new Map([
    ['v', { id: 'v', rate: R30, hasAudio: true, durationSec: 20, blobId: 'b1', role: 'source', title: 'Rec' }],
    ['x', { id: 'x', rate: R30, hasAudio: false, durationSec: 5, blobId: 'b2', role: 'broll', title: 'City' }],
  ]);
  const words = [
    { w: 'Here', s: 0.2, e: 0.5 }, { w: 'are', s: 0.55, e: 0.7 }, { w: 'three', s: 0.75, e: 1.1 }, { w: 'tips.', s: 1.15, e: 1.6 },
    { w: 'Follow', s: 6.5, e: 6.9 }, { w: 'for', s: 6.95, e: 7.1 }, { w: 'more.', s: 7.15, e: 7.6 },
    { w: 'The', s: 10.1, e: 10.3 }, { w: 'best', s: 10.35, e: 10.7 }, { w: 'part.', s: 10.75, e: 11.2 },
  ];
  return { tl, amap, transcripts: new Map([['v', words]]) };
}

test('edit facts: speech is placed in timeline seconds; the title and the spoken call to action are found', () => {
  const { tl, amap, transcripts } = project();
  const f = editFacts(tl, R30, amap, transcripts);
  assert.equal(f.edit.totalSec, 11);
  assert.equal(f.edit.main.length, 2);
  assert.ok(f.edit.main[0].isHook);
  // The hook plays source 10–13 s at 0–3 s: "The best part." at 0.1–1.2 s.
  assert.ok(Math.abs(f.edit.main[0].speech[0][0] - 0.1) < 1e-6);
  // The body plays source 0–8 s at 3–11 s: "Follow for more." starts at 3 + 6.5.
  assert.ok(Math.abs(f.edit.ctaSpokenAt - 9.5) < 1e-6, `cta at ${f.edit.ctaSpokenAt}`);
  assert.equal(f.edit.titleAt, 0);
  assert.deepEqual(f.edit.broll, [{ start: 4, end: 6 }]);
  assert.match(f.text, /three tips/i);
  assert.ok(f.voiceWindows.length >= 7);
});

test('voice level: the median while talking, or -20 dB without measures', () => {
  const levels = Array.from({ length: 200 }, (_, i) => (i % 2 ? -18 : -14));
  const an = new Map([['v', { levels, levelStepSec: 0.05 }]]);
  const v = voiceLevel([{ assetId: 'v', a: 0, b: 5 }], an);
  assert.ok(v >= -18 && v <= -14);
  assert.equal(voiceLevel([], new Map()), -20);
});

test('sound settings: the project overrides the defaults', () => {
  assert.deepEqual(soundOf(null), { music: 'auto', sfx: true, musicVolume: 0.25 });
  assert.equal(soundOf({ sound: { music: 'chill' } }, { musicVolume: 0.4 }).musicVolume, 0.4);
  assert.equal(soundOf({ sound: { music: 'chill' } }).music, 'chill');
});

test('stale soundtrack: QA says so when the cut changes after it was made', () => {
  const { tl, amap } = project();
  amap.set('s', { id: 's', rate: R30, hasAudio: true, durationSec: 11, blobId: 'b3', role: 'music', title: 'Soundtrack', generated: { kind: 'soundtrack' } });
  tl.tracks[3].clips.push({ id: 'st', title: 'Soundtrack', assetId: 's', srcIn: 0, srcOut: 330, start: 0, duration: 330, volume: 1, soundtrack: true, madeFor: editSignature(tl) });
  const proj = { id: 'p', rate: R30 };
  assert.ok(!checkTimeline(tl, proj, amap).some((i) => i.code === 'soundtrack-stale'));
  tl.tracks[0].clips[1].duration = 200;
  tl.tracks[0].clips[1].srcOut = 200;
  const stale = checkTimeline(tl, proj, amap).find((i) => i.code === 'soundtrack-stale');
  assert.ok(stale && stale.severity === 'info');
});

test('look: project settings win over the defaults; emoji and word timing', () => {
  assert.deepEqual(lookOf(null), DEFAULT_LOOK);
  assert.equal(lookOf({ look: { accent: '#FFFFFF' } }).accent, '#FFFFFF');
  assert.equal(lookOf({ look: { accent: '#FFFFFF' } }).captionStyle, 'bold');
  assert.ok(emojiFor('the best coffee in town')?.emoji);
  assert.equal(emojiFor('and then so'), null);
  const words = [{ w: 'a', a: 0, b: 0.2 }, { w: 'b', a: 0.3, b: 0.5 }, { w: 'c', a: 0.6, b: 0.9 }];
  assert.equal(wordAt(words, 0.1), 0);
  assert.equal(wordAt(words, 0.45), 1);
  assert.equal(wordAt(words, 2), 2);
  assert.equal(wordAt(null, 1), -1);
  assert.equal(inkOn('#FFD21F'), '#111');
  assert.equal(inkOn('#1A1A40'), '#fff');
});

test('motion: titles pop in and settle; everything fades out at the end', () => {
  const start = motion('title', 'bold', 0, 2);
  const settled = motion('title', 'bold', 1, 2);
  const end = motion('title', 'bold', 1.99, 2);
  assert.ok(start.scale < settled.scale || start.alpha < settled.alpha, 'grows in');
  assert.ok(Math.abs(settled.scale - 1) < 0.02 && settled.alpha === 1, 'settled');
  assert.ok(end.alpha < 0.2, 'fades out');
  const clean = motion('caption', 'clean', 0.5, 2);
  assert.equal(clean.scale, 1);
});

test('overlays: each caption at a frame with its role, timing and words', () => {
  const { tl } = project();
  tl.tracks[2].clips.push({ id: 'c', title: 'Caption', text: 'Follow for more', auto: true, words: [{ w: 'Follow', a: 0, b: 0.4 }], start: 270, duration: 60 });
  const at = overlaysAt(tl, 30, R30);
  assert.equal(at.length, 1);
  assert.equal(at[0].role, 'title');
  assert.equal(at[0].t, 1);
  assert.equal(at[0].dur, 2);
  const late = overlaysAt(tl, 280, R30);
  assert.equal(late[0].role, 'caption');
  assert.equal(late[0].words.length, 1);
});

test('rendered versions keep caption roles, word timing and the look', () => {
  const { tl } = project();
  tl.tracks[2].clips[0].words = [{ w: 'Three', a: 0, b: 0.3 }];
  const snap = renderableSnapshot(tl, { id: 'p', rate: R30, aspect: '9:16', look: { accent: '#2EE6A6' } });
  const cap = snap.tracks.find((t) => t.id === 'captions').clips[0];
  assert.equal(cap.role, 'title');
  assert.equal(cap.words.length, 1);
  assert.equal(snap.look.accent, '#2EE6A6');
  // Unchanged projects keep the same snapshot as before (no look key).
  assert.equal(renderableSnapshot(tl, { id: 'p', rate: R30, aspect: '9:16' }).look, undefined);
});

test('removing a shot leaves no hole: its captions and cutaways go, the rest moves up', async () => {
  const { removeMainClip, editDuration, timelineDuration } = await import('../js/timeline.js');
  const { tl } = project();
  tl.tracks[2].clips.push(
    { id: 'c1', title: 'Caption', text: 'in the hook', auto: true, start: 70, duration: 20 },
    { id: 'c2', title: 'Caption', text: 'in the body', auto: true, start: 200, duration: 30 },
  );
  tl.tracks[3].clips.push({ id: 'st', title: 'Soundtrack', assetId: 's', srcIn: 0, srcOut: 330, start: 0, duration: 330, soundtrack: true });
  const out = removeMainClip(tl, 'h'); // the 90-frame hook
  const main = out.tracks[0].clips;
  assert.deepEqual(main.map((c) => [c.id, c.start]), [['b', 0]]);
  const caps = out.tracks[2].clips;
  assert.ok(!caps.some((c) => c.id === 't' || c.id === 'c1'), 'the hook\'s title and captions went with it');
  assert.equal(caps.find((c) => c.id === 'c2').start, 110, 'later captions moved up');
  assert.equal(out.tracks[1].clips[0].start, 30, 'the cutaway moved up');
  assert.equal(out.tracks[3].clips[0].duration, 330, 'the soundtrack is left to be made again');
  assert.equal(editDuration(out), 240, 'the edit is the length of what is left');
  assert.equal(timelineDuration(out), 330, 'only the old soundtrack still reaches past it');
  assert.ok(tl.tracks[0].clips.length === 2, 'the original timeline is untouched');
});

test('baked captions: one picture per distinct look, exact durations', async () => {
  const { overlayRuns, concatList } = await import('../js/overlay-bake.js');
  const { tl } = project();
  tl.tracks[2].clips.push({ id: 'c', title: 'Caption', text: 'the best coffee', auto: true, words: [{ w: 'the', a: 0, b: 0.2 }, { w: 'best', a: 0.3, b: 0.5 }, { w: 'coffee', a: 0.6, b: 1 }], start: 120, duration: 45 });
  const look = { captionStyle: 'bold', accent: '#FFD21F', emojis: true, progressBar: false };
  const runs = overlayRuns(tl, R30, look);
  assert.equal(runs.reduce((s, r) => s + r.frames, 0), 330, 'every frame is covered once');
  assert.equal(runs[0].from, 0);
  assert.ok(runs.length < 330 / 2, `far fewer pictures than frames (${runs.length})`);
  assert.ok(runs.some((r) => r.key === ''), 'empty stretches have no captions');
  const files = runs.map((_, i) => `${i}.png`);
  const list = concatList(runs, files, R30);
  assert.match(list, /^ffconcat version 1.0\n/);
  const durs = [...list.matchAll(/duration ([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(Math.abs(durs.reduce((a, b) => a + b, 0) - 11) < 1e-6, 'adds up to the edit');
  assert.ok(list.trim().endsWith(`file ${files[files.length - 1]}`), 'the last picture is listed again');
});

test('music is arranged around the edit: quiet before the drop, a bar line on it, an ending', () => {
  const drop = 3.2;
  const out = makeMusic('upbeat', 16, { seed: 9, drop, speech: [[0.2, 3], [3.4, 12]] });
  assert.equal(out.dropAt, drop);
  const bar = (60 / out.bpm) * 4;
  const k = (drop - out.origin) / bar;
  assert.ok(Math.abs(k - Math.round(k)) < 1e-9, 'a bar starts exactly on the drop');
  const before = rmsOf(out.L, 0.6 * SR, 2.6 * SR);
  const after = rmsOf(out.L, 3.4 * SR, 6 * SR);
  assert.ok(after > before * 1.5, `the beat drops on the cut (${before.toFixed(3)} → ${after.toFixed(3)})`);
  assert.ok(out.endAt > 13 && out.endAt < 16, 'ends on a final chord before the end');
  assert.equal(out.L.length, 16 * SR);
  assert.ok(peak(out.L) <= 0.9);
  // Without a drop (or one too late to use) the music starts on the beat at 0.
  assert.equal(makeMusic('chill', 8, { seed: 1 }).origin, 0);
  assert.equal(makeMusic('chill', 8, { seed: 1, drop: 7.9 }).dropAt, null);
});

test('plan: the drop is the cut out of the hook', () => {
  assert.equal(planSoundtrack(EDIT).drop, 4);
  assert.equal(planSoundtrack({ ...EDIT, main: EDIT.main.map((c) => ({ ...c, isHook: false })) }).drop, null);
});
