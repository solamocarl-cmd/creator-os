import test from 'node:test';
import assert from 'node:assert/strict';
import {
  textBands, textBlocks, readText, inkAndHighlight, thumbLuma, zoomBetween, cameraOf, transitionsOf,
  pictureOf, soundOf, emotionOf, templateFromWords, progressBarOf, readReference,
} from '../js/ref-read.js';
import { styleFromSpec } from '../js/team.js';
import { styleFromReference } from '../js/edit-styles.js';

const W = 180;
const H = 320;
// A frame: a soft picture (a gradient with a few shapes) and, optionally, text.
function frame(sec, draw = () => {}, bg = (x, y) => [60 + (x / W) * 80, 70 + (y / H) * 60, 90]) {
  const data = new Uint8ClampedArray(W * H * 4);
  const f = { sec, width: W, height: H, data };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = bg(x, y);
    set(f, x, y, [r, g, b]);
  }
  draw(f);
  return f;
}
function set(f, x, y, [r, g, b]) {
  if (x < 0 || y < 0 || x >= f.width || y >= f.height) return;
  const i = (Math.round(y) * f.width + Math.round(x)) * 4;
  f.data[i] = r;
  f.data[i + 1] = g;
  f.data[i + 2] = b;
  f.data[i + 3] = 255;
}
const rect = (f, x0, y0, w, h, c) => {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) set(f, x, y, c);
};
// "Letters": strokes with a black outline, in a line centred at cy. colours: per word.
function words(f, cy, { n = 4, lineH = 18, colours = [], box = null, outline = 2, stroke = 4 } = {}) {
  const letter = Math.round(lineH * 0.62);
  const width = n * 5 * letter;
  let x = Math.round((W - width) / 2);
  const y0 = Math.round(cy * H - lineH / 2);
  if (box) rect(f, x - 8, y0 - 8, width + 16, lineH + 16, box);
  for (let k = 0; k < n; k++) {
    const c = colours[k] || [255, 255, 255];
    for (let l = 0; l < 4; l++) {
      if (!box && outline) rect(f, x - outline, y0 - outline, stroke + outline * 2, lineH + outline * 2, [0, 0, 0]);
      rect(f, x, y0, stroke, lineH, box ? [20, 20, 20] : c);
      rect(f, x + stroke, y0, Math.max(1, letter - stroke * 2), Math.round(lineH * 0.2), box ? [20, 20, 20] : c);
      x += letter;
    }
    x += letter;
  }
}

test('reader: finds caption lines, and not the picture', () => {
  const plain = frame(0);
  assert.equal(textBands(plain).length, 0, 'a soft picture has no text');
  const f = frame(0, (g) => words(g, 0.66));
  const b = textBands(f);
  assert.equal(b.length, 1);
  assert.ok(Math.abs(b[0].cy / H - 0.66) < 0.03);
  // Two lines close together are one caption of two lines.
  const two = frame(0, (g) => { words(g, 0.6, { n: 3 }); words(g, 0.68, { n: 3 }); });
  const blocks = textBlocks(textBands(two));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].lines, 2);
});

test('reader: caption place, colours, outline and size', () => {
  const white = [255, 255, 255];
  const yellow = [255, 214, 0];
  const frames = Array.from({ length: 12 }, (_, i) => frame(i * 0.5, (g) => {
    words(g, 0.56, { n: 3, colours: i % 2 ? [white, yellow, white] : [white, white, yellow] });
    if (i * 0.5 < 3) words(g, 0.14, { n: 3, lineH: 22 });
  }));
  const r = readText(frames, { appLineH: 22 / H }); // the app's line measured with its outline, as the browser does
  const c = r.captions;
  assert.equal(c.onScreen, true);
  assert.ok(Math.abs(c.y - (0.56 - 0.66)) < 0.03, `place ${c.y}`);
  assert.equal(c.position, 'middle');
  assert.equal(c.ink, '#FFFFFF');
  assert.match(c.highlight, /^#F/, `highlight ${c.highlight}`);
  assert.equal(c.keyWords, true);
  assert.notEqual(c.outline, 'none');
  assert.ok(Math.abs(c.size - 1) < 0.15, `size ${c.size}`);
  assert.ok(c.words >= 2 && c.words <= 4.5, `words ${c.words}`);
  assert.equal(r.headline.onScreen, true, 'text at the top over the opening is a headline');
  // Dark words on a white box, one at a time: the one-word style.
  const boxed = Array.from({ length: 8 }, (_, i) => frame(i * 0.5, (g) => words(g, 0.7, { n: 1, lineH: 24, box: [250, 250, 250] })));
  const b = readText(boxed, { appLineH: 18 / H }).captions;
  assert.equal(b.style, 'word');
  assert.equal(b.box, '#FAFAFA');
  assert.equal(b.ink, '#111111');
  assert.ok(b.size > 1.2, `bigger than the app's (${b.size})`);
  // No text at all.
  assert.equal(readText([frame(0), frame(1), frame(2)]).captions.onScreen, false);
});

test('reader: ink and highlight from letter colours', () => {
  const fills = [...Array(80).fill([250, 250, 250]), ...Array(20).fill([40, 220, 255])];
  const r = inkAndHighlight(fills);
  assert.equal(r.ink, '#FAFAFA');
  assert.equal(r.highlight, '#28DCFF');
  assert.equal(inkAndHighlight(Array(50).fill([250, 250, 250])).highlight, null);
});

test('reader: zoom-ins at cuts and pushes in a shot', () => {
  // A picture with detail, and the same picture 1.2× closer.
  const scene = (s) => frame(0, () => {}, (x, y) => {
    const X = (x - W / 2) / s + W / 2;
    const Y = (y - H / 2) / s + H / 2;
    const v = (Math.floor(X / 18) + Math.floor(Y / 26)) % 2 ? 200 : 50;
    return [v, v * 0.9, Math.min(255, v + 20)];
  });
  const a = thumbLuma(scene(1));
  const b = thumbLuma(scene(1.2));
  const z = zoomBetween(a, b);
  assert.ok(z.scale >= 1.15 && z.scale <= 1.25, `scale ${z.scale}`);
  assert.ok(z.better > 0.5);
  assert.equal(zoomBetween(a, a).scale, 1);
  const cam = cameraOf([{ before: a, after: b }, { before: a, after: b }, { before: b, after: a }], [], 10);
  assert.equal(cam.zoomIns, 'often');
  assert.ok(cam.zoom >= 1.15);
  assert.equal(cameraOf([{ before: a, after: thumbLuma(frame(0)) }], [], 10).zoomIns, 'none');
});

test('reader: flash and dip transitions', () => {
  const t = (v) => thumbLuma(frame(0, () => {}, () => [v, v, v]));
  const flash = { outer: [t(90), t(100)], inner: [t(250), t(200)] };
  const dip = { outer: [t(90), t(100)], inner: [t(5), t(60)] };
  const cut = { outer: [t(90), t(100)], inner: [t(95), t(100)] };
  assert.equal(transitionsOf([flash, flash, cut]).kind, 'flash');
  assert.equal(transitionsOf([dip, cut, dip]).kind, 'dip');
  assert.equal(transitionsOf([cut, cut, cut]).kind, null);
  assert.equal(transitionsOf([cut], ['dissolve']).seen.dissolve, 1);
});

test('reader: colour grade and progress bar', () => {
  const grey = [frame(0, () => {}, () => [120, 120, 120])];
  assert.equal(pictureOf(grey).preset, 'bw');
  assert.equal(pictureOf([frame(0, () => {}, () => [200, 120, 60])]).preset, 'warm');
  const bar = Array.from({ length: 6 }, (_, i) => frame(i, (g) => rect(g, 0, 0, Math.round(W * (i + 1) / 6), 3, [255, 60, 90])));
  assert.equal(progressBarOf(bar), true);
  assert.equal(progressBarOf(Array.from({ length: 6 }, (_, i) => frame(i))), false);
});

test('reader: music, tempo, sound effects and the feel', () => {
  const rate = 8000;
  const sec = 8;
  const N = rate * sec;
  // Speech: bursts of a buzzy tone with silent gaps.
  const speech = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / rate;
    const on = (t % 0.9) < 0.55;
    speech[i] = on ? 0.3 * Math.sin(2 * Math.PI * 180 * t) * Math.sin(2 * Math.PI * 4 * t) : 0;
  }
  const s = soundOf(speech, rate, []);
  assert.equal(s.hasMusic, false);
  assert.equal(s.music, 'none');
  // Music: a bed that never stops, with a kick every 0.5 s (120 bpm).
  const music = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / rate;
    const kick = Math.exp(-((t % 0.5) * 30));
    music[i] = 0.12 * Math.sin(2 * Math.PI * 220 * t) + 0.5 * kick * Math.sin(2 * Math.PI * 60 * t) + speech[i] * 0.6;
  }
  const m = soundOf(music, rate, []);
  assert.equal(m.hasMusic, true);
  assert.ok(m.bpm >= 110 && m.bpm <= 130, `bpm ${m.bpm}`);
  assert.ok(['upbeat', 'tension'].includes(m.music), m.music);
  // A noisy burst on each cut.
  const fx = Float32Array.from(speech);
  const cuts = [2, 4, 6];
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (const c of cuts) for (let i = 0; i < rate * 0.12; i++) fx[Math.round(c * rate) + i] += 0.6 * rnd() * (1 - i / (rate * 0.12));
  for (const c of cuts) for (let i = Math.round((c - 0.5) * rate); i < Math.round((c + 0.5) * rate); i++) if (i < Math.round(c * rate) || i > Math.round((c + 0.12) * rate)) fx[i] *= 0.15;
  assert.equal(soundOf(fx, rate, cuts).soundEffects, true);
  assert.equal(emotionOf({ cutsPerMin: 40, sound: s }), 'hype');
  assert.equal(emotionOf({ cutsPerMin: 5, sound: s }), 'calm');
  assert.equal(emotionOf({ cutsPerMin: 14, sound: s }), 'warm');
});

test('reader: a reference that follows a template', () => {
  assert.equal(templateFromWords('Myth: cardio burns fat. Fact: muscle burns more. Myth number two').id, 'fit-myth');
  assert.equal(templateFromWords('Today I went to the market'), null);
});

test('reader: the whole reference becomes a copied style', () => {
  const frames = Array.from({ length: 10 }, (_, i) => frame(i * 0.5, (g) => words(g, 0.78, { n: 4, colours: [[255, 255, 255], [255, 214, 0]] })));
  const spec = readReference({ frames, analysis: { durationSec: 5, cutsPerMin: 24, cuts: [] }, appLineH: 18 / H, transcript: 'myth one, fact two, myth three' });
  assert.equal(spec.by, 'app');
  assert.equal(spec.captions.onScreen, true);
  assert.equal(spec.template, 'fit-myth');
  assert.match(spec.summary, /captions/);
  const base = styleFromReference({ avgShotSec: 2.5, medianShotSec: 2.2, activeRatio: 0.9, firstCutSec: 1 }, { from: 'ref' });
  const st = styleFromSpec(base, spec);
  assert.equal(st.watchedBy, 'app');
  assert.ok(Math.abs(st.recipe.look.captionY - (0.78 - 0.66)) < 0.03, 'the exact place, not the nearest name');
  // No sound was read (a recording made without it): its music is unknown, so your own
  // music choice stays rather than being turned off.
  assert.equal(spec.sound.music, 'unknown');
  assert.notEqual(st.recipe.music, false);
  assert.equal(st.template, 'fit-myth');
  // Sound that is there but silent: no music.
  const quiet = readReference({ frames, analysis: { durationSec: 5, cutsPerMin: 24, cuts: [] }, appLineH: 18 / H, audio: { samples: new Float32Array(22050 * 5), rate: 22050 } });
  assert.equal(styleFromSpec(base, quiet).recipe.music, false);
});

test('reader: a weaker, unrelated rhythm near double time doesn’t change the tempo', () => {
  // A beat at 80 a minute, and quieter hits at 154 (not the beat doubled): still 80.
  const rate = 22050;
  const sec = 20;
  const s = new Float32Array(rate * sec);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < s.length; i++) s[i] = rnd() * 0.02;
  const click = (t, a) => {
    const i0 = Math.round(t * rate);
    for (let i = 0; i < rate * 0.03; i++) if (i0 + i < s.length) s[i0 + i] += a * Math.exp(-i / (rate * 0.008)) * Math.sin(i * 0.3);
  };
  for (let t = 0; t < sec; t += 60 / 80) click(t, 0.5);
  for (let t = 0.11; t < sec; t += 60 / 154) click(t, 0.5 * 0.25);
  const r = soundOf(s, rate, []);
  assert.equal(r.hasMusic, true);
  assert.equal(r.bpm, 80);
});

test('reader: the tempo is the same wherever the recording starts', () => {
  // A file and a recording of it start a few ms apart: the same song, the same tempo. (This
  // song read 80 or 143 depending on the start before the tempo was read at sub-steps.)
  const rate = 22050;
  const sec = 16;
  const s = new Float32Array(rate * sec + rate);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < s.length; i++) s[i] = rnd() * 0.03;
  const hit = (t, a) => {
    const i0 = Math.round(t * rate);
    for (let i = 0; i < rate * 0.06; i++) if (i0 + i < s.length) s[i0 + i] += a * Math.exp(-i / (rate * 0.004)) * Math.sin(i * 0.2);
  };
  for (let t = 0.05; t < sec + 1; t += 60 / 80) hit(t, 0.5);
  for (let t = 0.17; t < sec + 1; t += 60 / 144) hit(t, 0.25);
  const got = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((ms) => soundOf(s.subarray(Math.round((rate * ms) / 1000)), rate, []).bpm));
  assert.equal(got.size, 1, `one tempo, not ${[...got].join(', ')}`);
  assert.equal([...got][0], 80);
});
