// Tighter cuts and the words that carry the message: redundant words inside a line,
// points made twice, key words in captions, punch text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRedundantWords, phraseKeys, topicWords, wantedWords, wordWeight, captionsFromTranscripts } from '../js/words.js';
import { planCut } from '../js/editplan.js';
import { goalById } from '../js/goals.js';
import { captionKeys, isPunch, punchMotion, keyWipe, frameKey, DEFAULT_LOOK } from '../js/look.js';
import { planSoundtrack } from '../js/soundtrack.js';

// Words 0.25 s long, 0.05 s apart, a longer pause after a comma or a sentence end.
function say(text, t0 = 0) {
  let t = t0;
  return text.split(' ').map((w) => {
    const o = { w, s: +t.toFixed(2), e: +(t + 0.25).toFixed(2) };
    t += 0.3 + (/[.!?]$/.test(w) ? 0.5 : /,$/.test(w) ? 0.15 : 0);
    return o;
  });
}
const cut = (text) => findRedundantWords(say(text)).map((h) => [h.kind, h.text]);

test('redundant words: stutters, phrases said twice, false starts, filler phrases', () => {
  assert.deepEqual(cut('I I think this is the the best camera.'), [['stutter', 'I'], ['stutter', 'the']]);
  assert.deepEqual(cut('I think I think this works.'), [['repeat', 'I think']]);
  assert.deepEqual(cut('So the first, so the first thing you need is light.'), [['repeat', 'So the first']]);
  assert.deepEqual(cut('We went to the, we drove to the store.'), [['false-start', 'We went to the']]);
  assert.deepEqual(cut('It was, like, huge, you know, really big.'), [['filler', 'like'], ['filler', 'you know']]);
  assert.deepEqual(cut('I mean, this is great.'), [['filler', 'I mean']]);
  assert.deepEqual(cut('Like I said, light matters.'), [['filler', 'Like I said']]);
});

test('redundant words: what only looks like it stays', () => {
  for (const t of ['Do you know the way?', 'You know what I did?', 'That that is true.', 'Very very good.', 'Step by step, one by one.',
    'We tried it, we loved it.', 'I went home, I slept well.', 'I like this camera.', 'It is kind of you.', 'Bye bye.', 'I had had enough.']) {
    assert.deepEqual(cut(t), [], t);
  }
});

test('the cut plan trims redundant words inside kept lines and drops a point made twice', () => {
  const lines = [
    'The the biggest mistake people make is, you know, using the light on the ceiling.',
    'You you need a window.',
    'We put the, we moved the desk next to the window and it changed everything.',
    'I mean, the light is soft and it is free.',
    'A lamp from the side costs 20 dollars and it fixes the shadows.',
    'Like I said, the window light is free and soft.',
  ];
  const words = [];
  let t = 0.4;
  for (const l of lines) {
    const ws = say(l, t);
    words.push(...ws);
    t = ws[ws.length - 1].e + 0.8;
  }
  const p = planCut(words, { goal: goalById('teach'), brief: 'lighting at home', targetSec: 90, durationSec: t + 1 });
  const kinds = p.cutWords.map((c) => `${c.kind}:${c.text}`);
  for (const want of ['stutter:The', 'filler:you know', 'stutter:You', 'false-start:We put the', 'filler:I mean']) assert.ok(kinds.includes(want), `${want} in ${kinds}`);
  const rep = p.dropped.find((d) => d.reason === 'repeat');
  assert.ok(rep && /^Like I said/.test(rep.text), JSON.stringify(p.dropped));
  assert.match(rep.why, /same point as “I mean, the light is soft/);
  const plays = p.segments.flatMap((s) => s.words.map((w) => w.w)).join(' ');
  assert.ok(!/\bThe the\b|you know|We put the|I mean|Like I said/.test(plays), plays);
  assert.match(plays, /biggest mistake people make is, using the light/);
  // No piece between two cuts is too short to play.
  for (const s of p.segments) assert.ok(s.end - s.start >= 0.4, `${s.start}–${s.end}`);
  // Never a cut inside a word: segments start before a word and end after one.
  for (const s of p.segments) assert.ok(s.start <= s.words[0].s && s.end >= s.words[s.words.length - 1].e);
  // Switched off, only the old hesitation cuts happen.
  const loose = planCut(words, { goal: goalById('teach'), targetSec: 90, durationSec: t + 1, tighten: false });
  assert.ok(!loose.cutWords.some((c) => c.kind));
});

test('a repeat said more fully later replaces the first telling; tidy keeps both', () => {
  const words = [...say('Light matters most.', 0.4), ...say('Write this down.', 2.4), ...say('Remember, good soft light from a window matters most of all for video.', 4.4)];
  const p = planCut(words, { goal: goalById('teach'), targetSec: 60, durationSec: 12 });
  // The short first telling is too short to compare (under 3 words that count): both stay.
  assert.equal(p.dropped.filter((d) => d.reason === 'repeat').length, 0);
  const w2 = [...say('Soft window light makes skin look great.', 0.4), ...say('Then add a lamp.', 3.4), ...say('Again, soft window light makes skin look great on camera, every single time.', 5.4)];
  const p2 = planCut(w2, { goal: goalById('teach'), targetSec: 60, durationSec: 12 });
  const d = p2.dropped.find((x) => x.reason === 'repeat');
  assert.ok(d && /^Soft window light makes skin/.test(d.text), JSON.stringify(p2.dropped));
  assert.match(d.why, /says it more fully/);
  const tidy = planCut(w2, { goal: goalById('tidy'), targetSec: 60, durationSec: 12 });
  assert.equal(tidy.dropped.filter((x) => x.reason === 'repeat').length, 0);
});

test('key words: numbers with their unit, the brief, strong words, the topic (not every time)', () => {
  const pick = (text, ctx, used) => {
    const ws = say(text);
    return phraseKeys(ws, ctx, used).keys.map((i) => ws[i].w);
  };
  assert.deepEqual(pick('it costs 20 dollars'), ['20', 'dollars']);
  assert.deepEqual(pick('the biggest mistake'), ['biggest', 'mistake']);
  assert.deepEqual(pick('this is my desk', { want: wantedWords('a new desk setup') }), ['desk']);
  assert.deepEqual(pick('and then we went'), []);
  const words = say('The window is great. A window helps. Put it by the window. Window light wins.');
  const topic = topicWords(words);
  assert.ok(topic.get('window') >= 3);
  const used = new Map();
  const got = [1, 2, 3].map(() => pick('near the window', { topic }, used));
  assert.deepEqual(got, [['window'], ['window'], []]);
  assert.equal(wordWeight('50%'), 3);
  assert.equal(wordWeight('the'), 0);
});

test('captions from the transcript mark key words and pick a few punch lines', () => {
  const R = { num: 30, den: 1 };
  const words = say('Most people waste 200 dollars on lights. You only need a window. The window is free. It takes 5 minutes to set up. Put the desk by the window. Then film in the morning. Never film at night. That is it.');
  const end = words[words.length - 1].e + 0.5;
  const tl = { tracks: [{ id: 'main', clips: [{ id: 'm', assetId: 'a', srcIn: 0, start: 0, duration: Math.round(end * 30) }] }, { id: 'captions', clips: [] }] };
  const caps = captionsFromTranscripts(tl, R, new Map([['a', { rate: R }]]), new Map([['a', words]]), { brief: 'cheap lighting' });
  assert.ok(caps.every((c) => c.kw === 1));
  const keyed = caps.filter((c) => c.words.some((w) => w.k)).map((c) => c.words.filter((w) => w.k).map((w) => w.w).join(' '));
  assert.ok(keyed.includes('200 dollars'), keyed.join(' / '));
  assert.ok(keyed.some((k) => /^5 minutes/.test(k)), keyed.join(' / '));
  const big = caps.filter((c) => c.emph);
  assert.ok(big.length >= 1 && big.length <= Math.max(1, Math.round(end / 8)), `${big.length} punch lines in ${end.toFixed(1)} s`);
  for (let i = 1; i < big.length; i++) assert.ok(big[i].start - big[i - 1].start >= 4 * 30);
  assert.ok(big.every((c) => c.words.some((w) => w.k)));
});

test('punch text and the highlighter: which words, when, and a frame key that follows them', () => {
  const it = { role: 'caption', text: 'it costs 20 dollars', kw: 1, emph: true, words: [{ w: 'it', a: 0 }, { w: 'costs', a: 0.2 }, { w: '20', a: 0.5, k: 1 }, { w: 'dollars', a: 0.8, k: 1 }], dur: 2 };
  assert.deepEqual([...captionKeys(it)], [2, 3]);
  assert.ok(isPunch(it, DEFAULT_LOOK));
  assert.ok(!isPunch(it, { ...DEFAULT_LOOK, punchText: false }));
  assert.ok(!isPunch({ ...it, role: 'title' }, DEFAULT_LOOK));
  // The key word slams in as it is said, then settles.
  assert.equal(punchMotion(0.4, 0.5).show, false);
  const land = punchMotion(0.55, 0.5);
  assert.ok(land.show && land.scale > 1.3 && land.alpha < 1);
  assert.deepEqual(punchMotion(1.5, 0.5), { show: true, scale: 1, alpha: 1, dx: 0 });
  // Without marks (a caption made by hand), a number or a strong word is picked; none, none.
  assert.deepEqual([...captionKeys({ words: [{ w: 'never', a: 0 }, { w: 'do', a: 0.2 }, { w: 'this', a: 0.4 }] })], [0]);
  assert.deepEqual([...captionKeys({ words: [{ w: 'and', a: 0 }, { w: 'then', a: 0.2 }] })], []);
  assert.deepEqual([...captionKeys({ kw: 1, words: [{ w: 'never', a: 0 }] })], []);
  // A line chosen to show big with no strong word: its longest word.
  assert.deepEqual([...captionKeys({ kw: 1, emph: true, words: [{ w: 'go', a: 0 }, { w: 'outside', a: 0.2 }] })], [1]);
  assert.equal(keyWipe({ a: 1 }, 0.9, true), 0);
  assert.equal(keyWipe({ a: 1 }, 1.2, true), 1);
  // The picture changes while the key word comes in, and not after.
  const plain = { ...it, emph: false };
  const still = { ...DEFAULT_LOOK, emojis: false }; // (the emoji wobbles on its own)
  const at = (x, t, look = still) => frameKey([{ ...x, t }], look);
  assert.notEqual(at(plain, 0.5), at(plain, 0.56));
  assert.equal(at(plain, 1.6), at(plain, 1.7));
  assert.notEqual(at(it, 0.55), at(it, 0.6));
  assert.equal(at(it, 1.7), at(it, 1.8));
  assert.notEqual(at(it, 1.7), at(it, 1.7, { ...still, punchText: false }));
  assert.notEqual(at(plain, 1.7), at(plain, 1.7, { ...still, keyWords: false }));
});

test('punch text lands with a whoosh', () => {
  const { sfx } = planSoundtrack({ totalSec: 20, main: [{ start: 0, end: 20, speech: [[0, 20]] }], punches: [{ at: 6.2, text: '20' }] });
  const w = sfx.find((x) => x.kind === 'whoosh');
  assert.ok(w && Math.abs(w.at - 6.08) < 0.01, JSON.stringify(sfx));
  assert.match(w.why, /slams in/);
});
