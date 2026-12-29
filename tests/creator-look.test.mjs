// The look of the reference creator videos: one spoken word at a time on a small white box,
// a hard punch-in on each key word, an "IN THIS VIDEO · 01 / 03" chapter card for each point,
// and a hook that is never cut off with "…". In the edit, the drawing and the FFmpeg worker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSuggestions, findChapters, suggestionsToTimeline } from '../js/blueprint.js';
import { spokenCase, frameKey, overlaysAt, chapterAlpha } from '../js/look.js';
import { renderableSnapshot } from '../js/timeline.js';
import { buildPlan } from '../worker/plan.mjs';

const R = { num: 30, den: 1 };

function speak(text) {
  const out = [];
  let t = 0.3;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const d = 0.14 + Math.min(0.4, w.length * 0.045);
    out.push({ w, s: +t.toFixed(2), e: +(t + d).toFixed(2) });
    t += d + (/[.!?]$/.test(w) ? 0.6 : /,$/.test(w) ? 0.25 : 0.06);
  }
  return out;
}

const SCRIPT = [
  'Most people never build muscle because they make three simple mistakes.',
  'First, you skip the warm up and your joints pay for it later.',
  'Second, you eat way too little protein for your body weight every single day.',
  'Third, you never sleep enough to recover from the hard training sessions.',
  'Fix these three and you will finally see real progress in the gym.',
].join(' ');

function edit(text = SCRIPT, dna = {}) {
  const words = speak(text);
  return generateSuggestions({
    project: { rate: R, aspect: '9:16' },
    source: { id: 's', title: 'Gym', durationSec: words.at(-1).e + 0.5, rate: R },
    transcript: words,
    sourceMeasures: null,
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: true, ctaText: '', ...dna },
    direction: 'dna',
    brief: '',
    goal: { id: 'teach' },
  });
}

test('each point you count off gets a numbered chapter card with the point said short', () => {
  const { suggestions } = edit();
  const ch = suggestions.filter((s) => s.role === 'chapter');
  assert.equal(ch.length, 3, ch.map((c) => c.text).join(' | '));
  assert.deepEqual(ch.map((c) => c.title), ['Chapter 1', 'Chapter 2', 'Chapter 3']);
  assert.match(ch[0].text, /^skip the warm up/i);
  assert.match(ch[1].text, /protein/i);
  assert.match(ch[2].text, /sleep/i);
  for (const c of ch) {
    assert.ok(!/…/.test(c.text));
    assert.ok(c.text.split(' ').length <= 6, c.text);
    assert.ok(c.duration >= 30 && c.duration <= 66, `about 2 s (${c.duration} frames)`);
  }
  // On the timeline, numbered in order.
  const tl = suggestionsToTimeline('p', suggestions.map((s) => ({ ...s, status: 'approved' })));
  const items = overlaysAt(tl, ch[1].start + 10, R).filter((i) => i.role === 'chapter');
  assert.equal(items.length, 1);
  assert.equal(items[0].n, 2);
  assert.equal(items[0].of, 3);
});

test('no chapter cards without points counted off; Tagalog ordinals count too', () => {
  const plain = edit('I wake up at five every morning. Then I drink a big glass of water. After that I train for an hour. It changed my whole life honestly.');
  assert.equal(plain.suggestions.filter((s) => s.role === 'chapter').length, 0);
  const off = edit(SCRIPT, { chapters: false });
  assert.equal(off.suggestions.filter((s) => s.role === 'chapter').length, 0);
  const placed = [{ a: 0, start: 0, words: speak('Ito yung tatlong tips ko para pumayat. Una, uminom ka ng maraming tubig araw-araw. Pangalawa, kumain ka ng protein sa bawat meal mo. Pangatlo, matulog ka ng walong oras gabi-gabi.') }];
  const found = findChapters(placed, R, { after: 0.5, totalSec: 30 });
  assert.equal(found.length, 3, JSON.stringify(found.map((f) => f.text)));
  assert.match(found[0].text, /uminom/i);
  assert.equal(found[2].of, 3);
});

test('a hard punch-in lands on each key word as it is said, tighter than the others', () => {
  const { suggestions } = edit();
  const main = suggestions.filter((s) => s.track === 'main');
  const keys = main.filter((s) => s.keyPunch);
  assert.ok(keys.length >= 2, `key punch-ins: ${keys.length}`);
  for (const k of keys) {
    assert.ok(k.zoom > 1.2, `hard (${k.zoom})`);
    assert.match(k.rationale, /Hard punch-in of \d+% on “[^”]+”, the key word/);
  }
  // The shot after a key punch-in goes back out, so every cut changes the framing.
  for (let i = 1; i < main.length; i++) assert.ok(!(main[i].zoom > 1 && main[i - 1].zoom > 1 && main[i].zoom === main[i - 1].zoom), `shots ${i - 1} and ${i} keep the same close framing`);
  // Contiguous.
  for (let i = 1; i < main.length; i++) assert.equal(main[i].start, main[i - 1].start + main[i - 1].duration);
  const off = edit(SCRIPT, { keyPunch: false }).suggestions.filter((s) => s.track === 'main');
  assert.equal(off.filter((s) => s.keyPunch).length, 0);
});

test('the hook title is whole words, never cut off with “…”', () => {
  const { suggestions } = edit();
  const title = suggestions.find((s) => s.role === 'title');
  assert.ok(title, 'a title card');
  assert.ok(!/…|\.\.\./.test(title.text), title.text);
  assert.ok(title.text.split(' ').length <= 6, title.text);
});

test('captions show the word as spoken: transcriber capitals dropped, I and acronyms kept', () => {
  assert.equal(spokenCase('Own'), 'own');
  assert.equal(spokenCase('Guys,'), 'guys,');
  assert.equal(spokenCase('I'), 'I');
  assert.equal(spokenCase("I'm"), "I'm");
  assert.equal(spokenCase('AI'), 'AI');
  assert.equal(spokenCase('10kg'), '10kg');
});

test('one word at a time shows one line at a time; chapter cards dissolve', () => {
  const look = { captionStyle: 'word', accent: '#2EE6C8' };
  const old = { role: 'caption', text: 'the last word', words: [{ w: 'the', a: 0, b: 0.2 }, { w: 'last', a: 0.2, b: 0.4 }, { w: 'word', a: 0.4, b: 0.6 }], t: 0.62, dur: 0.66 };
  const next = { role: 'caption', text: 'next one', words: [{ w: 'next', a: 0, b: 0.2 }, { w: 'one', a: 0.2, b: 0.4 }], t: 0.02, dur: 1 };
  // While the last line fades, only the new one is drawn (no word stacked above it).
  assert.equal(frameKey([old, next], look), frameKey([next], look));
  assert.notEqual(frameKey([old, next], { ...look, captionStyle: 'bold' }), frameKey([next], { ...look, captionStyle: 'bold' }));
  assert.equal(chapterAlpha({ t: 0, dur: 2 }), 0);
  assert.ok(chapterAlpha({ t: 0.125, dur: 2 }) > 0.4 && chapterAlpha({ t: 0.125, dur: 2 }) < 0.6);
  assert.equal(chapterAlpha({ t: 1, dur: 2 }), 1);
  assert.equal(chapterAlpha({ t: 2, dur: 2 }), 0);
  const ch = { role: 'chapter', text: 'Eat more protein', n: 1, of: 3, chip: 'Gym', t: 1, dur: 2 };
  assert.match(frameKey([ch], look), /chapter\|Eat more protein\|1\|3\|Gym/);
});

test('the FFmpeg worker moves you to the bottom half under a chapter card', () => {
  const tl = {
    projectId: 'p',
    tracks: [
      { id: 'main', clips: [{ id: 'm', title: 'M', assetId: 's', srcIn: 0, srcOut: 300, start: 0, duration: 300, zoom: 1, volume: 1 }] },
      { id: 'broll', clips: [] },
      { id: 'captions', clips: [{ id: 'c', title: 'Chapter 1', role: 'chapter', text: 'Eat more protein', chip: 'Gym', start: 60, duration: 60 }] },
      { id: 'audio', clips: [] },
    ],
  };
  const project = { id: 'p', title: 'T', rate: R, aspect: '9:16', width: 540, height: 960 };
  const snap = renderableSnapshot(tl, project);
  assert.equal(snap.tracks.find((t) => t.id === 'captions').clips[0].chip, 'Gym');
  const pkg = { format: 'creator-os-package', project, timeline: { ...snap, rate: R, aspect: '9:16' }, assets: [{ id: 's', title: 'S', rate: R, size: 10 }] };
  const media = new Map([['s', { path: '/m/s.mp4', hasAudio: true }]]);
  const a = buildPlan(pkg, media, { overlay: '/o/list.txt' }).args;
  const graph = a[a.indexOf('-filter_complex') + 1];
  assert.match(graph, /crop=w=540:h=480:x=0:y=\d+,format=yuva420p,fade=t=in:st=2:d=0.25:alpha=1,fade=t=out:st=3.8:d=0.2:alpha=1/);
  assert.match(graph, /overlay=x=0:y=480:enable='between\(t,2,4\)'/);
});
