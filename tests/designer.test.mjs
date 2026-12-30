import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stackGroups, stackAt, CAPTION_STYLES, cleanCaptionStyle, frameKey, overlaysAt } from '../js/look.js';
import { editorialAt, lineAt, proKey, frameOf, PRO_IDS, sceneAlpha } from '../js/look-pro.js';
import { scenesByRules, addScenes, sceneKindOf, spokenLines, pagePhrase } from '../js/scenes.js';
import { designOf } from '../js/ref-read.js';
import { matchStyles, styleById, EDIT_STYLES, styleFromReference, designerFor, onDesigner, withDesigner, styleLook } from '../js/edit-styles.js';
import { styleFromSpec } from '../js/team.js';
import { keepMyBrand } from '../js/free-design.js';
import { LOOKS } from '../js/looks.js';
import { makeRate } from '../js/time.js';

const timed = (txt, keys = [], step = 0.3) => {
  let t = 0;
  return { text: txt, kw: true, words: txt.split(' ').map((w) => { const o = { w, a: t, b: t + step - 0.05, ...(keys.includes(w) ? { k: true } : {}) }; t += step; return o; }) };
};
// What is said, as spokenWords gives it: { w, at, end }.
const heard = (txt, t0 = 0, step = 0.32) => txt.split(' ').map((w, i) => ({ w, at: t0 + i * step, end: t0 + i * step + step - 0.04 }));

test('designer captions: five new styles, picked like any other', () => {
  for (const id of ['kinetic', 'glow', 'serif', 'editorial', 'cosmic']) {
    assert.ok(CAPTION_STYLES.some(([x]) => x === id), id);
    assert.equal(cleanCaptionStyle({ style: id }).style, id);
  }
  assert.deepEqual(PRO_IDS, ['kinetic', 'glow', 'serif', 'editorial', 'cosmic']);
});

test('designer captions: the key word is the big word, and the next words stay under it', () => {
  const it = timed("here's how to build discipline every day", ['discipline']);
  const g = stackGroups(it, { keyEnds: true });
  const w = it.words.map((x) => x.w);
  const shown = g.map((x) => `${w.slice(x.from, x.big).join(' ')}[${w[x.big]}]${w.slice(x.big + 1, x.to).join(' ')}`);
  assert.ok(shown.includes("here's how to build[discipline]every day"), shown.join(' | '));
  // Every word once, in order.
  assert.equal(g[0].from, 0);
  for (let i = 1; i < g.length; i++) assert.equal(g[i].from, g[i - 1].to);
  assert.equal(g[g.length - 1].to, w.length);
  // Still up after "every day" is said: the key word holds.
  const st = stackAt(it, it.words[6].a + 0.2, { keyEnds: true });
  assert.equal(st.big.w, 'discipline');
  assert.ok(st.key && st.glow === 1);
  // The plain stacked style is unchanged.
  assert.notDeepEqual(stackGroups(it), g);
});

test('editorial: up to three big words a page; small words lead into the next big one', () => {
  const it = timed('people only root for you at two times', ['two']);
  const p1 = editorialAt(it, 0.7);
  assert.equal(p1.n, 0);
  assert.deepEqual(p1.words.map((x) => x.w), ['people', 'only', 'root']);
  const p2 = editorialAt(it, 2.3);
  assert.equal(p2.n, 1);
  assert.deepEqual(p2.words.map((x) => `${x.w}${x.big ? '!' : ''}${x.key ? '*' : ''}`), ['for', 'you', 'at', 'two!*', 'times!']);
  assert.ok(editorialAt(it, 0.65).words[2].r < 1 && editorialAt(it, 0.85).words[2].r === 1, 'words come in as they are said');
});

test('cosmic: subtitle lines of up to four words, a word grey until said', () => {
  const it = timed('your habits shape your whole world', ['habits']);
  const l = lineAt(it, 0.35);
  assert.deepEqual(l.words.map((x) => x.w), ['your', 'habits', 'shape', 'your']);
  assert.ok(l.words[1].key && l.words[0].r === 1 && l.words[3].r === 0);
  assert.equal(lineAt(it, 1.3).n, 1);
});

test('designer captions: the frame cache key follows the words and the frame', () => {
  const it = { ...timed('people only root for you', ['root']), role: 'caption', dur: 3 };
  const L = { captionStyle: 'editorial', keyWords: true };
  assert.notEqual(proKey(it, 0.2, L), proKey(it, 0.7, L));
  assert.equal(proKey(it, 2.9, L), proKey(it, 2.95, L));
  assert.equal(frameOf(L), 'card');
  assert.equal(frameOf({ captionStyle: 'cosmic' }), 'halo');
  assert.equal(frameOf({ captionStyle: 'bold' }), 'none');
  const k1 = frameKey([{ ...it, t: 1 }], { ...L, captionStyle: 'editorial' });
  const k2 = frameKey([{ ...it, t: 1 }], { ...L, captionStyle: 'editorial', frame: 'none' });
  assert.match(k1, /Fcard/);
  assert.notEqual(k1, k2);
});

test('pages: a list when you count, a question, a chart, a statement, a window on your topic', () => {
  const line = (txt) => spokenLines(heard(txt))[0];
  assert.equal(sceneKindOf(line('First, eat enough protein.')).scene, 'list');
  assert.equal(sceneKindOf(line('Pangalawa, matulog ng walong oras.')).scene, 'list');
  assert.equal(sceneKindOf(line('How do I stay consistent?')).scene, 'question');
  assert.equal(sceneKindOf(line('Paano ka magiging consistent kung walang plano')).scene, 'question');
  assert.equal(sceneKindOf(line('Most people quit in week two.')).scene, 'chart');
  assert.equal(sceneKindOf(line('Discipline is a decision.')).scene, 'statement');
  assert.equal(sceneKindOf(line('so I went back to the gym and kept showing up')).scene, 'window');
  assert.equal(sceneKindOf(line('and then I was like yeah okay')), null);
});

test('pages: spaced out, never at the start or the end, at most a third of the video', () => {
  const said = [
    'So you want to get stronger.', 'First, eat enough protein.', 'I used to skip it all the time.', 'Second, sleep eight hours.',
    'Most people sleep less than six.', 'How do I stay consistent?', 'I just show up every single day.', 'Discipline is a decision.',
    'And that is the whole secret right there.', 'Follow for more.',
  ];
  let t = 0;
  const words = [];
  for (const s of said) {
    const ws = heard(s, t);
    words.push(...ws);
    t = ws[ws.length - 1].end + 0.25;
  }
  const scenes = scenesByRules(words, { total: t });
  assert.ok(scenes.length >= 2, `${scenes.length} pages`);
  assert.ok(scenes.some((s) => s.scene === 'list'), 'the list');
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    assert.ok(s.at >= 1 && s.at + s.dur <= t - 1.5, `${s.scene} at ${s.at}`);
    assert.ok(s.dur >= 1.2 && s.dur <= 3.5);
    if (i) assert.ok(s.at >= scenes[i - 1].at + scenes[i - 1].dur + 2.5, 'not back to back');
    assert.ok(s.words.length && s.words[0].a >= 0 && s.words.every((w) => w.b >= w.a), 'words timed from the page');
  }
  assert.ok(scenes.reduce((a, s) => a + s.dur, 0) <= t / 3);
  const second = scenes.find((s) => s.scene === 'list' && /Second/.test(s.text));
  if (second) assert.deepEqual(second.items, ['First, eat enough protein']);
  const chart = scenesByRules(heard('so listen up. 90% of people quit before they start. that is the truth', 0), { total: 12 });
  if (chart[0]?.scene === 'chart') assert.deepEqual(chart[0].bars, [0.1, 0.9]);
});

test('pages: on the captions track, drawn over the captions in the same style', () => {
  const R = makeRate(30);
  const tl = { tracks: [{ id: 'main', clips: [{ id: 'm', start: 0, duration: 30 * 14, assetId: 'a' }] }, { id: 'captions', clips: [] }] };
  const said = heard('Listen. First, eat enough protein every single day. That is it. Then rest well tonight.', 1.5, 0.45);
  const { timeline, scenes } = addScenes(tl, said, R);
  const caps = timeline.tracks.find((t) => t.id === 'captions').clips;
  assert.equal(caps.filter((c) => c.role === 'scene').length, scenes.length);
  assert.ok(scenes.length >= 1);
  const c = caps.find((x) => x.role === 'scene');
  const at = overlaysAt(timeline, c.start + 10, R).find((x) => x.role === 'scene');
  assert.equal(at.scene, c.scene);
  assert.ok(at.t > 0 && sceneAlpha(at) > 0.9);
  // Again: the pages are replaced, not doubled.
  assert.equal(addScenes(timeline, said, R).timeline.tracks.find((t) => t.id === 'captions').clips.filter((x) => x.role === 'scene').length, scenes.length);
});

// A frame: w × h RGBA, painted by fn(x, y) → [r, g, b].
const frame = (fn, w = 90, h = 160) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width: w, height: h, data, sec: 0 };
};
const noise = (x, y) => 60 + ((x * 7 + y * 13) % 23);

test('design read: the colour of its words, full-screen pages, the card frame', () => {
  // Red letters (stripes) over a dull picture.
  const red = frame((x, y) => (y > 90 && y < 104 && x % 6 < 3 ? [210, 20, 40] : [15 + ((x * 37 + y * 91) % 50), 12 + ((x * 37 + y * 91) % 46), 10 + ((x * 37 + y * 91) % 44)]));
  const d = designOf(Array(10).fill(red));
  assert.equal(d.accent, 'red');
  assert.equal(d.pages, 0);
  // A flat cream page in half the frames.
  const cream = frame(() => [240, 234, 222]);
  assert.equal(designOf([red, cream, red, cream]).pages, 0.5);
  // The picture in a card: black margins round it.
  const card = frame((x, y) => (x < 5 || x > 84 || y < 18 || y > 140 ? [0, 0, 0] : [noise(x, y), 90, 80]));
  const c = designOf(Array(6).fill(card));
  assert.equal(c.card, 1);
  assert.match(c.evidence, /card/);
  // Plain footage: none of it.
  const tex = (x, y) => 30 + ((x * 37 + y * 91) % 120);
  const plain = designOf(Array(6).fill(frame((x, y) => [tex(x, y), tex(x, y) - 10, tex(x, y) - 20])));
  assert.equal(plain.accent, null);
  assert.equal(plain.pages, 0);
  assert.equal(plain.card, 0);
});

test('design read: each reference matches its own designer style', () => {
  const a = { avgShotSec: 2, medianShotSec: 1.9, activeRatio: 0.95 };
  const look = (design, extra = {}) => ({ captions: { onScreen: true, style: 'bold', keyWords: false }, camera: { zoomIns: 'some' }, cutaways: { share: 0.3 }, sound: { soundEffects: false }, design: { accentShare: 0.1, pages: 0, card: 0, ...design }, ...extra });
  const top = (l) => matchStyles(a, l)[0].style.id;
  assert.equal(top(look({ accent: null, pages: 0.2 }, { captions: { onScreen: true, style: 'stack' }, camera: { zoomIns: 'often' } })), 'studio-kinetic');
  assert.equal(top(look({ accent: 'orange', pages: 0.2 })), 'studio-glow');
  assert.equal(top(look({ accent: 'red', pages: 0.2 })), 'studio-serif');
  assert.equal(top(look({ accent: 'green', pages: 0.5, card: 0.35 }, { sound: { soundEffects: true } })), 'studio-editorial');
  assert.equal(top(look({ accent: 'blue', pages: 0 }, { cutaways: { share: 0 } })), 'studio-cosmic');
  // No pages, no colour: none of them comes first.
  assert.ok(!top(look({ accent: null, pages: 0 }, { cutaways: { share: 0 } })).startsWith('studio-'));
});

test('designer styles: in the library and on the Make screen, each in your niche', () => {
  const studio = EDIT_STYLES.filter((s) => s.group === 'studio');
  assert.equal(studio.length, 5);
  for (const s of studio) {
    assert.ok(PRO_IDS.includes(s.recipe.look.captionStyle), s.id);
    assert.ok(s.recipe.scenes && s.recipe.graphics === false && s.recipe.look.emojis === false, s.id);
    assert.ok(s.measure.design && s.measure.byLook, s.id);
  }
  for (const id of ['kinetic', 'glow', 'serif', 'editorial', 'cosmic']) {
    const l = LOOKS.find((x) => x.id === id);
    assert.ok(l && styleById(l.styleId)?.group === 'studio' && l.sample, id);
  }
});

test('copying a designer reference: you get that look whole, with its pace, and no icons', () => {
  const a = { avgShotSec: 2, medianShotSec: 1.9, activeRatio: 0.95 };
  // What the reader saw in the orange podcast reference: stacked words, icons and 3D objects.
  const spec = {
    by: 'app', summary: 'Stacked words, orange.', captions: { onScreen: true, style: 'stack', keyWords: true, size: 1.1, highlight: '#F4A07A' },
    headline: { onScreen: true }, graphics: { amount: 'some', icons: true, bigWords: true, chapterCards: false, emojis: false, animations: [] },
    camera: { zoomIns: 'some', zoom: 1.1 }, sound: { music: 'chill', soundEffects: false }, cutaways: { share: 0.3 },
    design: { accent: 'orange', accentShare: 0.1, pages: 0.21, card: 0 }, cannotCopy: ['3D objects and icons'],
  };
  assert.equal(designerFor(a, spec)?.id, 'studio-glow');
  // The old way: a generic copy with icons, big words and a title box.
  const old = styleFromSpec(styleFromReference(a, { from: 'ref', handle: 'yourname' }), spec);
  assert.ok(old.recipe.icons && old.recipe.bigWords && old.recipe.look.titleLook === 'headline');
  const s = onDesigner(old, designerFor(a, spec));
  assert.equal(s.designer, 'studio-glow');
  assert.equal(s.recipe.look.captionStyle, 'glow');
  assert.equal(s.recipe.look.accent, '#F4A07A');
  assert.equal(s.recipe.look.handle, 'yourname');
  assert.ok(s.recipe.scenes && s.recipe.graphics === false && !s.recipe.icons && !s.recipe.bigWords && !s.recipe.chapters);
  assert.equal(s.recipe.look.titleLook, null);
  assert.equal(s.recipe.look.punchText, false);
  assert.equal(s.recipe.maxShotSec, old.recipe.maxShotSec, 'the pace is the reference\'s');
  assert.ok(s.mine && s.id === old.id);
  assert.ok(s.yours.some((y) => /3D objects/.test(y)));
  // Your brand keeps only your handle: the type and colour are the look.
  const b = keepMyBrand(s, { captionStyle: 'fitness', accent: '#FFD21F', handle: 'me' });
  assert.equal(b.recipe.look.captionStyle, 'glow');
  assert.equal(b.recipe.look.accent, '#F4A07A');
  assert.equal(b.recipe.look.handle, 'me');
  // A copy saved before this existed is put on its look when used.
  const up = withDesigner(old);
  assert.equal(up.designer, 'studio-glow');
  assert.equal(styleLook(old).captionStyle, 'glow');
  assert.equal(styleLook(old).customStyle.designer, 'studio-glow');
  // A reference that is none of them stays a plain copy.
  const plain = { ...spec, design: { accent: null, accentShare: 0, pages: 0, card: 0 }, cutaways: { share: 0 } };
  assert.equal(designerFor(a, plain), null);
  assert.equal(withDesigner({ ...old, spec: plain }).designer, undefined);
});

test('a designer style from the library keeps its own captions over your brand face', () => {
  const glow = styleById('studio-glow');
  assert.equal(styleLook(glow, { captionStyle: 'fitness' }).captionStyle, 'glow');
  // Other library styles still keep your brand face.
  const doc = EDIT_STYLES.find((s) => s.group !== 'studio' && s.recipe.captions);
  assert.equal(styleLook(doc, { captionStyle: 'fitness' }).captionStyle, 'fitness');
});

test('pages from the words as the pipeline gives them ({ w, s, e })', async () => {
  const { makeRate } = await import('../js/time.js');
  const said = "whether you win or you lose I heard this quote and it goes if you win you're not that good and if you lose you're not that bad. why does it matter? the lessons the experience the person you become along the way keep going because someday you'll get there";
  const ws = said.split(' ').map((w, i) => ({ w, s: 0.2 + i * 0.36, e: 0.2 + i * 0.36 + 0.3 }));
  const rate = makeRate(30);
  const end = Math.round(ws[ws.length - 1].e * 30) + 30;
  const tl = { tracks: [{ id: 'main', clips: [{ id: 'm', start: 0, duration: end, assetId: 'a' }] }, { id: 'captions', clips: [] }] };
  const out = addScenes(tl, ws, rate);
  assert.ok(out.scenes.length >= 1, 'at least one page');
  for (const c of out.timeline.tracks.find((t) => t.id === 'captions').clips) {
    assert.ok(Number.isInteger(c.start) && Number.isInteger(c.duration) && c.duration > 0, JSON.stringify(c));
    assert.ok(c.text && c.words.length, 'a page has its words');
  }
});

test('a page shows a phrase that stands on its own', () => {
  const W = (t) => t.split(' ').map((w, i) => ({ w, at: i, end: i + 0.5 }));
  const say = (t, k = 'statement') => pagePhrase(W(t), k).map((x) => x.w).join(' ');
  assert.equal(say("goes, you win, you're not that good."), "you win, you're not that good.");
  assert.equal(say('You win, it pushes you.'), 'You win, it pushes you.');
  assert.equal(say('the lessons, the experience, the person you become along the way,'), 'the person you become along the way,');
  assert.equal(say('how do I stay consistent when nobody is watching me?', 'question'), 'how do I stay consistent when nobody is watching me?');
});
