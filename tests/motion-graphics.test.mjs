// Motion graphics like the reference creators: glass icon tiles that pop in on a word with a
// picture, and big two-line words on the strongest phrases. Picked from what is said, spaced
// out, clear of chapter cards; captions step aside while one is up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iconFor, iconById, ICONS, iconMotion } from '../js/icons.js';
import { findMotionGraphics, bigLines } from '../js/motion-graphics.js';
import { generateSuggestions, suggestionsToTimeline } from '../js/blueprint.js';
import { frameKey, overlaysAt, bigState } from '../js/look.js';
import { renderableSnapshot, checkTimeline } from '../js/timeline.js';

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
  'If you want to lose fat this year, stop chasing motivation.',
  'Real discipline beats motivation every single time.',
  'Eat enough protein with every meal, even on rest days.',
  'Drink water before you feel thirsty, and protect your sleep like it is your job.',
  'Track your progress every week and the results will come.',
  'That is the whole secret, and nobody talks about it.',
].join(' ');

// One shot with every word, as the blueprint places it.
const placedOf = (words) => [{ a: 0, b: words.at(-1).e + 0.3, start: 0, isHook: false, words, duration: Math.round((words.at(-1).e + 0.3) * 30) }];

function edit(dna = {}) {
  const words = speak(SCRIPT);
  return generateSuggestions({
    project: { rate: R, aspect: '9:16' },
    source: { id: 's', title: 'Fitness', durationSec: words.at(-1).e + 0.5, rate: R },
    transcript: words,
    sourceMeasures: null,
    dna: { targetLengthSec: 90, brollEverySec: 0, titleCard: true, ctaText: '', ...dna },
    direction: 'dna',
    brief: '',
    goal: { id: 'teach' },
  });
}

test('a word with a picture finds its icon, in English and Tagalog', () => {
  assert.equal(iconFor('Protein,'), 'food');
  assert.equal(iconFor('sleep.'), 'moon');
  assert.equal(iconFor('workouts'), 'dumbbell');
  assert.equal(iconFor('mistakes'), 'stop');
  assert.equal(iconFor('discipline'), 'lock');
  assert.equal(iconFor('pera'), 'money');
  assert.equal(iconFor('tubig'), 'water');
  assert.equal(iconFor('the'), null);
  // Everyday words stay plain (no icon on every "time" or "look").
  for (const w of ['time', 'look', 'people', 'right', 'yes', 'no']) assert.equal(iconFor(w), null, w);
  // Every icon has a name and words.
  for (const i of ICONS) assert.ok(i.name && i.words.split(' ').length >= 3, i.id);
});

test('icons and big words are picked from what is said, spaced out, clear of other cards', () => {
  const words = speak(SCRIPT);
  const total = words.at(-1).e + 0.3;
  const chapter = { at: 8, dur: 2 };
  const { bigs, icons } = findMotionGraphics(placedOf(words), R, { totalSec: total, after: 2, avoid: [chapter] });
  assert.ok(icons.length >= 3, icons.map((i) => i.label).join(' '));
  assert.ok(bigs.length >= 1, 'big words');
  for (const i of icons) {
    assert.ok(iconById(i.icon), i.icon);
    assert.equal(iconFor(i.label), i.icon, 'the label is the word said');
    assert.ok(i.dur >= 0.8 && i.dur <= 1.6);
  }
  const all = [...icons, ...bigs].sort((a, b) => a.at - b.at);
  for (let k = 1; k < all.length; k++) assert.ok(all[k].at >= all[k - 1].at + all[k - 1].dur, 'never two at once');
  for (const g of all) assert.ok(g.at + g.dur <= chapter.at || g.at >= chapter.at + chapter.dur, 'clear of the chapter card');
  for (let k = 1; k < icons.length; k++) assert.ok(icons[k].at - icons[k - 1].at >= 4.5, 'icons at least 4.5 s apart');
  for (const b of bigs) {
    assert.ok(b.at >= 2 - 0.1, 'not under the title');
    assert.match(b.text, / \| /, 'a coloured second line');
    const { top, bottom } = bigLines(b.text);
    assert.ok(top.length >= 1 && bottom.length >= 1 && top.length + bottom.length <= 5, b.text);
    assert.equal(b.words.length, top.length + bottom.length, 'each word timed');
    assert.ok(b.words.every((w, i) => i === 0 || w.a >= b.words[i - 1].a));
  }
  // Switched off, none.
  const none = findMotionGraphics(placedOf(words), R, { totalSec: total, icons: false, bigWords: false });
  assert.equal(none.icons.length + none.bigs.length, 0);
});

test('big words split in two lines: at the marker, else the last word in colour', () => {
  assert.deepEqual(bigLines('still creating | bad edit'), { top: ['still', 'creating'], bottom: ['bad', 'edit'] });
  assert.deepEqual(bigLines('a lack of direction'), { top: ['a', 'lack', 'of'], bottom: ['direction'] });
  assert.deepEqual(bigLines('eat 30 g'), { top: ['eat'], bottom: ['30', 'g'] });
  assert.deepEqual(bigLines(''), { top: [], bottom: [] });
});

test('the automatic edit puts them on the captions track, and Editing DNA can turn them off', () => {
  const { suggestions } = edit();
  const icons = suggestions.filter((s) => s.role === 'icon');
  const bigs = suggestions.filter((s) => s.role === 'big');
  assert.ok(icons.length >= 2 && bigs.length >= 1, `${icons.length} icons, ${bigs.length} big`);
  for (const s of [...icons, ...bigs]) assert.equal(s.track, 'captions');
  assert.match(icons[0].rationale, /pops in/);
  const tl = suggestionsToTimeline('p', suggestions.map((s) => ({ ...s, status: 'approved' })));
  const caps = tl.tracks.find((t) => t.id === 'captions').clips;
  const ic = caps.find((c) => c.role === 'icon');
  const big = caps.find((c) => c.role === 'big');
  assert.ok(ic.icon && iconById(ic.icon));
  assert.ok(big.words?.length >= 2);
  // They reach the renderers, and the edit check does not call them overlaps.
  const snap = renderableSnapshot(tl, { id: 'p', rate: R, aspect: '9:16' });
  assert.equal(snap.tracks.find((t) => t.id === 'captions').clips.find((c) => c.role === 'icon').icon, ic.icon);
  const off = edit({ icons: false, bigWords: false }).suggestions;
  assert.equal(off.filter((s) => s.role === 'icon' || s.role === 'big').length, 0);
  // With a caption under an icon, no overlap warning.
  caps.push({ id: 'cap1', start: ic.start, duration: 20, text: 'protein', words: [{ w: 'protein', a: 0, b: 0.4 }], auto: true });
  const issues = checkTimeline(tl, { rate: R, aspect: '9:16' }, new Map());
  assert.ok(!issues.some((x) => x.code === 'overlap' && x.trackId === 'captions'), issues.filter((x) => x.code === 'overlap').map((x) => x.message).join(' / '));
});

test('while an icon or big words are up, the captions step aside; both animate', () => {
  const tl = {
    tracks: [
      { id: 'main', clips: [] },
      { id: 'captions', clips: [
        { id: 'c', start: 0, duration: 60, text: 'eat more protein', words: [{ w: 'eat', a: 0, b: 0.3 }, { w: 'more', a: 0.3, b: 0.6 }, { w: 'protein', a: 0.6, b: 1 }], auto: true },
        { id: 'i', start: 18, duration: 45, role: 'icon', icon: 'food', text: 'protein' },
      ] },
    ],
  };
  const look = { captionStyle: 'word', accent: '#2EE6C8' };
  const before = frameKey(overlaysAt(tl, 10, R), look);
  const during = frameKey(overlaysAt(tl, 24, R), look);
  assert.match(before, /caption\|/);
  assert.match(during, /#icon\|food\|protein/);
  assert.ok(!/caption\|/.test(during), 'no caption under the icon');
  // The icon pops (grows, settles) then fades.
  assert.ok(iconMotion(0.05).scale < iconMotion(0.5).scale);
  assert.ok(iconMotion(1.55, 1.6).alpha < 0.5);
  assert.notEqual(frameKey(overlaysAt(tl, 19, R), look), frameKey(overlaysAt(tl, 30, R), look));
  // Big words: each word rises in as it is said, then they all lift away.
  const it = { role: 'big', text: 'still creating | bad edit', words: [{ w: 'still', a: 0, b: 0.3 }, { w: 'creating', a: 0.3, b: 0.7 }, { w: 'bad', a: 0.8, b: 1 }, { w: 'edit', a: 1, b: 1.3 }], dur: 2 };
  const early = bigState({ ...it, t: 0.35 });
  assert.ok(early.p[0] === 1 && early.p[3] === 0, early.p.join(','));
  assert.deepEqual(bigState({ ...it, t: 1.6 }).p, [1, 1, 1, 1]);
  assert.ok(bigState({ ...it, t: 1.95 }).out < 0.5);
  assert.equal(bigState({ ...it, t: 2.1 }), null);
});

test('removing a shot trims a graphic that ran into it, so nothing hangs past the end', async () => {
  const { removeMainClip } = await import('../js/timeline.js');
  const tl = {
    tracks: [
      { id: 'main', clips: [{ id: 'a', assetId: 's', start: 0, duration: 90, srcIn: 0, srcOut: 90 }, { id: 'b', assetId: 's', start: 90, duration: 60, srcIn: 100, srcOut: 160 }] },
      { id: 'captions', clips: [{ id: 'i', role: 'icon', icon: 'bulb', text: 'idea', start: 70, duration: 45 }] },
    ],
  };
  const out = removeMainClip(tl, 'b');
  const ic = out.tracks.find((t) => t.id === 'captions').clips[0];
  assert.equal(ic.start, 70);
  assert.equal(ic.start + ic.duration, 90, 'ends with the last shot');
});
