import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stackGroups, stackAt, CAPTION_STYLES } from '../js/look.js';
import { splitStacked, cutawaysOf, textBlocks, readText } from '../js/ref-read.js';
import { matchStyles, styleById } from '../js/edit-styles.js';
import { styleFromSpec } from '../js/team.js';

const timed = (txt) => {
  let t = 0;
  return { text: txt, words: txt.split(' ').map((w) => { const o = { w, a: t, b: t + 0.2 }; t += 0.25; return o; }) };
};
const show = (it) => stackGroups(it).map((g) => {
  const w = it.words.map((x) => x.w);
  return `${w.slice(g.from, g.big).join(' ')}[${w.slice(g.big, g.bigEnd + 1).join(' ')}]${w.slice(g.bigEnd + 1, g.to).join(' ')}`.trim();
});

test('stacked captions: small words lead into the strong word that ends the thought, in English and Tagalog', () => {
  assert.ok(CAPTION_STYLES.some(([id]) => id === 'stack'));
  assert.deepEqual(show(timed("and I'm obsessed with being the best version of myself")), ["and I'm[obsessed]", 'with being the[best]', 'version of[myself]']);
  assert.deepEqual(show(timed('and they give up')), ['and they[give up]']);
  assert.deepEqual(show(timed('Hindi ka susuko sa pangarap mo')), ['Hindi ka[susuko]', 'sa[pangarap]mo']);
  assert.deepEqual(show(timed('Never')), ['[Never]']);
  // Every word is in one group, in order.
  for (const txt of ['people give up right before they get what they have always wanted', 'a b c d e f g']) {
    const g = stackGroups(timed(txt));
    assert.equal(g[0].from, 0);
    for (let i = 1; i < g.length; i++) assert.equal(g[i].from, g[i - 1].to);
    assert.equal(g[g.length - 1].to, txt.split(' ').length);
    for (const x of g) assert.ok(x.to - x.from <= 4 && x.big >= x.from && x.bigEnd < x.to);
  }
});

test('stacked captions: one group up at a time, the big word greys in to white as it is said, key words marked', () => {
  const it = timed('and they give up');
  it.words[2].k = 1;
  const early = stackAt(it, 0.3);
  assert.equal(early.big.w, 'give up');
  assert.equal(early.before.map((w) => w.w).join(' '), 'and they');
  assert.ok(early.glow === 0 && early.big.r === 0, 'not said yet: grey');
  const late = stackAt(it, 1.2);
  assert.ok(late.glow === 1 && late.key, 'said: white (or the key colour)');
  const long = timed("and I'm obsessed with being the best version of myself");
  assert.equal(stackAt(long, 0.1).n, 0);
  assert.equal(stackAt(long, 1.6).big.w, 'best');
  assert.equal(stackAt(long, 2.4).big.w, 'myself');
  // Untimed text shares its time between the groups.
  const plain = stackAt({ text: "and I'm obsessed with being the best", dur: 4 }, 3);
  assert.equal(plain.big.w, 'best');
});

// A luma plane with filled rectangles (letters), for the reader.
function plane(W, H, rects) {
  const L = new Float32Array(W * H).fill(20);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x += 4) {
    L[y * W + x] = 240;
    L[y * W + x + 1] = 240;
  }
  return L;
}
const frameOf = (W, H, L) => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) { data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = L[p]; data[p * 4 + 3] = 255; }
  return { width: W, height: H, data };
};

test('the reader splits small words touching one big word, and sees a stacked caption', () => {
  const W = 270;
  const H = 480;
  // "and I'm" (narrow, 14 px) right on top of OBSESSED (wide, 30 px), 64% down.
  const rects = [[100, 290, 170, 304], [40, 304, 230, 334]];
  const L = plane(W, H, rects);
  const rows = new Float32Array(H);
  for (let y = 0; y < H; y++) for (let x = 1; x < W; x++) if (Math.abs(L[y * W + x] - L[y * W + x - 1]) >= 64) rows[y]++;
  assert.deepEqual(splitStacked(L, W, H, [290, 334], rows), [[290, 304], [304, 334]]);
  // One plain line is not split.
  assert.deepEqual(splitStacked(L, W, H, [304, 334], rows), [[304, 334]]);
  const frames = Array.from({ length: 8 }, (_, i) => ({ ...frameOf(W, H, L), sec: i * 0.5 }));
  const r = readText(frames, {});
  assert.equal(r.captions.style, 'stack', r.captions.evidence);
  assert.match(r.captions.evidence, /small words over a big one/);
  const flat = readText(Array.from({ length: 8 }, (_, i) => ({ ...frameOf(W, H, plane(W, H, [[40, 304, 230, 320]])), sec: i * 0.5 })), {});
  assert.notEqual(flat.captions.style, 'stack');
  assert.equal(textBlocks([{ y0: 10, y1: 20, x0: 0, x1: 50, h: 10, w: 50 }])[0].hs.length, 1);
});

test('the reader counts cutaways: shots that look nothing like the main shot', () => {
  const W = 96;
  const H = 170;
  const speaker = (sec) => ({ ...frameOf(W, H, plane(W, H, [[30, 20, 66, 90]])), sec });
  const film = (sec) => ({ ...frameOf(W, H, (() => { const L = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) L[y * W + x] = y < H / 2 ? 200 : 60; return L; })()), sec });
  const shots = Array.from({ length: 8 }, (_, i) => ({ start: i, end: i + 1 }));
  const frames = shots.map((s, i) => (i % 4 === 3 ? film : speaker)(s.start + 0.5));
  const c = cutawaysOf(frames, shots);
  assert.equal(c.count, 2);
  assert.equal(c.share, 0.25);
  assert.equal(cutawaysOf(shots.map((s) => speaker(s.start + 0.5)), shots).count, 0);
  assert.equal(cutawaysOf([], []).share, 0);
});

test('a podcast with film cutaways and stacked captions matches Cinematic motivation, and copies it stacked', () => {
  const pace = { avgShotSec: 1.18, medianShotSec: 1.07, activeRatio: 1 };
  assert.equal(matchStyles(pace)[0].style.id, 'fast-retention', 'on pace alone it is a fast cut');
  const look = {
    captions: { onScreen: true, style: 'stack', keyWords: false, size: 1.26, position: 'lower' },
    camera: { zoomIns: 'none' }, sound: { music: 'cinematic', soundEffects: false }, emotion: 'hype',
    cutaways: { share: 0.25, count: 5, shots: 20 }, transitions: { kind: '' }, picture: { preset: 'moody' },
  };
  const m = matchStyles(pace, look);
  assert.equal(m[0].style.id, 'cinematic-motivation', m.slice(0, 3).map((x) => `${x.style.id} ${x.score}`).join(', '));
  assert.match(m[0].why, /stacked.*cutaways between the talking/);
  const st = styleById('cinematic-motivation');
  assert.equal(st.recipe.look.captionStyle, 'stack');
  assert.ok(st.yours.some((y) => /Footage library/.test(y)));
  const copied = styleFromSpec(st, look);
  assert.equal(copied.recipe.look.captionStyle, 'stack');
});
