import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEAM, memberAt, applyWordFixes, wordsRequest, inOrder, grounded, styleFromSpec, specNotes, applyDesign, editLines,
  applyReview, onScreenItems, reviewTimes, designRequest, reviewRequest,
  WORDS_SCHEMA, REFERENCE_SCHEMA, DESIGN_SCHEMA, REVIEW_SCHEMA, POSITIONS,
} from '../js/team.js';
import { styleFromReference } from '../js/edit-styles.js';
import { lookFromCopied } from '../js/looks.js';
import { overlaysAt } from '../js/look.js';
import { editLog } from '../js/edit-stats.js';

const R30 = { num: 30, den: 1 };
const F = (s) => Math.round(s * 30);
// Words said one every 0.4 s from `at`.
const said = (text, at = 0) => text.split(' ').map((w, i) => ({ w, s: +(at + i * 0.4).toFixed(2), e: +(at + i * 0.4 + 0.35).toFixed(2) }));

// An edit of what is said: one main clip, a title, a caption per line and a call to action.
function edit(lines, { title = 'Title here', extra = [], fx = [] } = {}) {
  const caps = [];
  if (title) caps.push({ id: 'title', role: 'title', text: title, start: 0, duration: F(2.5) });
  lines.forEach((l, i) => {
    const ws = l.words;
    caps.push({ id: `cap${i}`, text: l.text, start: F(ws[0].s), duration: F(ws[ws.length - 1].e - ws[0].s + 0.1), words: ws.map((w) => ({ w: w.w, a: +(w.s - ws[0].s).toFixed(2) })) });
  });
  const end = Math.max(...lines.map((l) => l.end)) + 2;
  caps.push({ id: 'cta', role: 'cta', text: 'Follow for more', start: F(end - 2), duration: F(2) });
  return {
    projectId: 'p',
    tracks: [
      { id: 'main', clips: [{ id: 'm', assetId: 'a', srcIn: 0, srcOut: F(end), start: 0, duration: F(end), zoom: 1 }] },
      { id: 'broll', clips: [] },
      { id: 'captions', clips: [...caps, ...extra] },
      { id: 'fx', clips: fx },
      { id: 'audio', clips: [] },
    ],
  };
}
const spoken = [
  ...said('Fitness myths you still believe.', 0.2),
  ...said('Cardio burns the most fat.', 3.2),
  ...said('Muscle burns more fat all day long.', 6.2),
  ...said('You have to train every single day.', 10),
  ...said('Your muscles grow when you rest.', 14),
];
const lines = editLines(spoken);
const caps = (tl) => tl.tracks.find((t) => t.id === 'captions').clips;
const fx = (tl) => tl.tracks.find((t) => t.id === 'fx').clips;

test('team: five specialists, each at its own desk in the Studio', () => {
  assert.equal(TEAM.length, 5);
  assert.equal(new Set(TEAM.map((m) => m.station)).size, 5);
  assert.equal(memberAt('script').name, 'Word checker');
  assert.equal(memberAt('qa').name, 'Reviewer');
  assert.equal(memberAt('scout'), null, 'the footage scout is the app’s own code');
  // Every answer shape is strict: all fields required, nothing else allowed.
  const strict = (s) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(strict);
    } else if (s.type === 'array') strict(s.items);
  };
  [WORDS_SCHEMA, REFERENCE_SCHEMA, DESIGN_SCHEMA, REVIEW_SCHEMA].forEach(strict);
});

test('word checker: fixes misheard words, keeps their timing, never translates', () => {
  const words = [...said('Ang protina ay important.', 0), ...said('Kumain ka ng tubig after workout.', 2)];
  const { words: out, applied, skipped, text } = applyWordFixes(words, [
    { sentence: 0, heard: 'protina', meant: 'protein', why: 'sound-alike' },
    { sentence: 1, heard: 'Kumain', meant: 'Uminom', why: 'you drink water' },
    { sentence: 1, heard: 'not there', meant: 'x', why: '' },
    { sentence: 0, heard: 'ay', meant: 'ay', why: 'same' },
  ]);
  assert.equal(text, 'Ang protein ay important. Uminom ka ng tubig after workout.');
  assert.deepEqual(applied.map((a) => a.meant), ['protein', 'Uminom']);
  assert.equal(skipped.length, 2);
  assert.equal(out[1].s, words[1].s, 'the word keeps its time');
  assert.equal(out[4].w, 'Uminom', 'capital kept');
  // A run said as more words is spread over the same stretch, punctuation kept.
  const r = applyWordFixes(said('I eat chicken breast everyday.', 0), [{ sentence: 0, heard: 'everyday.', meant: 'every day', why: '' }]);
  assert.equal(r.text, 'I eat chicken breast every day.');
  assert.ok(r.words[4].s >= 1.6 && r.words[5].e <= 1.95 + 1e-9);
  // Two fixes on the same words: only the first.
  const two = applyWordFixes(said('one two three', 0), [{ sentence: 0, heard: 'two', meant: 'too', why: '' }, { sentence: 0, heard: 'two three', meant: 'to tree', why: '' }]);
  assert.equal(two.applied.length, 1);
  // Not a word fix: a whole rewrite is refused.
  const long = applyWordFixes(said('a b', 0), [{ sentence: 0, heard: 'a', meant: 'one two three four five six seven', why: '' }]);
  assert.equal(long.applied.length, 0);
  assert.match(wordsRequest(words, { about: 'Fitness' }).text, /0\. \[0\.0–1\.6 s\] Ang protina ay important\./);
});

test('honesty checks: on-screen words must be said', () => {
  assert.deepEqual(inOrder('stop doing | crunches', said('So stop doing crunches every day')), [1, 2, 3]);
  assert.equal(inOrder('crunches stop', said('stop doing crunches')), null, 'not reordered');
  assert.equal(inOrder('stop sit-ups', said('stop doing crunches')), null, 'not added');
  assert.ok(grounded('3 fitness myths', said('three fitness myths you still believe')), 'a number written as a digit is fine');
  assert.ok(grounded('Muscles grow when you rest', spoken));
  assert.ok(!grounded('Lose 10 kg in a week', spoken), 'a promise that isn’t said is refused');
});

test('reference watcher: what it saw becomes the copied style', () => {
  const base = styleFromReference({ avgShotSec: 1.8, medianShotSec: 1.6, activeRatio: 0.95, firstCutSec: 0.9 }, { from: 'ref' });
  const spec = {
    summary: 'Fast talking head with one-word captions and a headline.',
    captions: { onScreen: true, style: 'word', font: 'condensed', size: 1.25, position: 'middle', ink: '#ffffff', highlight: '#c6ff00', outline: 'thick', keyWords: true, evidence: 'frames 2, 5' },
    headline: { onScreen: true, evidence: 'frame 1' },
    graphics: { amount: 'light', bigWords: true, icons: false, emojis: false, chapterCards: true, progressBar: true, animations: ['follow', 'nope'], evidence: '' },
    camera: { zoomIns: 'often', zoom: 1.3, slowPush: true, evidence: '' },
    picture: { preset: 'pop', evidence: '' },
    sound: { music: 'none', soundEffects: true, evidence: '' },
    cannotCopy: ['whip transitions', 'text behind the person'],
  };
  const s = styleFromSpec(base, spec);
  const L = s.recipe.look;
  assert.equal(L.captionStyle, 'word');
  assert.equal(L.captionSize, 1.25);
  assert.equal(L.captionY, POSITIONS.middle);
  assert.equal(L.captionFont, 'condensed');
  assert.match(L.face, /Anton/);
  assert.equal(L.accent, '#C6FF00');
  assert.equal(L.outline, 'thick');
  assert.equal(L.titleLook, 'headline');
  assert.equal(L.progressBar, true);
  assert.deepEqual(s.recipe.animations, ['follow'], 'only animations the app has');
  assert.equal(s.recipe.icons, false);
  assert.equal(s.recipe.zoom, 1.3);
  assert.equal(s.recipe.push, 0.05);
  assert.equal(s.recipe.music, false);
  assert.equal(lookFromCopied(s).sound, false, 'no music, like the reference');
  assert.ok(s.yours.some((y) => /whip transitions/.test(y)));
  assert.equal(s.spec, spec);
  assert.equal(base.recipe.look.captionY, undefined, 'the measured style passed in is not changed');
  assert.match(specNotes(spec), /Captions: word, size 1\.25, middle, key words highlighted/);
  // No zoom-ins and no captions.
  const calm = styleFromSpec(base, { ...spec, captions: { ...spec.captions, onScreen: false }, camera: { zoomIns: 'none', zoom: 1, slowPush: false }, sound: { music: 'gentle', soundEffects: false } });
  assert.equal(calm.recipe.captions, false);
  assert.equal(calm.recipe.punchSec, null);
  assert.equal(calm.recipe.mood, 'gentle');
});

test('graphics designer: line by line, only with words that are said', () => {
  const rule = { id: 'rulebig', role: 'big', text: 'old | words', start: F(7), duration: F(1.5) };
  const ruleCard = { id: 'rulecard', role: 'chapter', text: 'Old card', start: F(10), duration: F(2) };
  const tl = edit(lines, { extra: [rule, ruleCard] });
  const design = {
    headline: 'Fitness myths you still believe',
    look: { captionStyle: 'word', font: 'condensed', captionSize: 1.2, position: 'upper', picture: 'pop', progressBar: true },
    beats: [
      { line: 0, keyWords: ['myths'], graphic: 'big', bigText: 'fitness | myths', icon: '', cardChip: '', cardText: '', animation: 'sparkle', why: 'under the headline' },
      { line: 1, keyWords: ['fat', 'protein'], graphic: 'card', bigText: '', icon: '', cardChip: 'myth', cardText: 'Cardio burns the most fat', animation: 'cross', why: 'the myth' },
      { line: 2, keyWords: ['muscle'], graphic: 'big', bigText: 'muscle burns | more fat', icon: '', cardChip: '', cardText: '', animation: 'check', why: 'the fact' },
      { line: 3, keyWords: [], graphic: 'big', bigText: 'train | harder', icon: '', cardChip: '', cardText: '', animation: '', why: 'not said' },
      { line: 4, keyWords: ['rest.'], graphic: 'icon', bigText: '', icon: 'moon', cardChip: '', cardText: '', animation: 'like', why: 'rest' },
    ],
    notes: 'Clean, one graphic per point.',
  };
  const res = applyDesign(tl, design, lines, R30, { spoken });
  const c = caps(res.timeline);
  assert.equal(res.headline, 'Fitness myths you still believe');
  assert.equal(c.find((x) => x.role === 'title').text, 'Fitness myths you still believe');
  assert.ok(!c.some((x) => x.id === 'rulebig' || x.id === 'rulecard'), 'the app’s own graphics give way to the design');
  const card = c.find((x) => x.role === 'chapter');
  assert.equal(card.chip, 'MYTH');
  assert.equal(card.text, 'Cardio burns the most fat');
  assert.equal(card.start, F(lines[1].start));
  const bigs = c.filter((x) => x.role === 'big');
  assert.deepEqual(bigs.map((b) => b.text), ['Muscle burns | more fat']);
  assert.equal(bigs[0].words.length, 4);
  assert.ok(c.some((x) => x.role === 'icon' && x.icon === 'moon' && x.text === 'rest'));
  assert.deepEqual(fx(res.timeline).map((x) => x.addon), ['cross', 'check', 'like']);
  assert.equal(fx(res.timeline)[0].x, 0.84, 'the cross sits beside its card');
  // Key words: only words said in that line.
  const k = (id) => c.find((x) => x.id === id).words.filter((w) => w.k).map((w) => w.w);
  assert.deepEqual(k('cap1'), ['fat.']);
  assert.deepEqual(k('cap2'), ['Muscle']);
  const why = res.rejected.map((r) => `${r.line}:${r.what}`);
  assert.ok(why.includes('0:big') && why.includes('0:Sparkles'), 'nothing under the headline');
  assert.ok(why.includes('3:big words'), '“train harder” isn’t said');
  assert.ok(why.includes('1:key word'), '“protein” isn’t said in that line');
  assert.deepEqual(res.lookPatch, { captionStyle: 'word', captionSize: 1.2, captionY: POSITIONS.upper, captionFont: 'condensed', face: res.lookPatch.face, picture: res.lookPatch.picture, progressBar: true, keyWords: true });
  // Every frame draws.
  for (let f = 0; f < F(18); f += 5) overlaysAt(res.timeline, f, R30);
  // Again: no doubles.
  const again = applyDesign(res.timeline, design, lines, R30, { spoken });
  assert.equal(caps(again.timeline).filter((x) => x.role === 'chapter').length, 1);
  assert.equal(fx(again.timeline).length, 3);
});

test('graphics designer: a misleading headline is refused; a template keeps its cards', () => {
  const tl = edit(lines, { extra: [{ id: 'tplcard', role: 'chapter', chip: 'MYTH', text: 'Cardio burns fat', template: true, start: F(3.2), duration: F(2) }] });
  const res = applyDesign(tl, {
    headline: 'Lose 10 kg in a week',
    look: { captionStyle: 'clean', font: '', captionSize: 1, position: 'lower', picture: 'natural', progressBar: false },
    beats: [{ line: 3, keyWords: [], graphic: 'card', bigText: '', icon: '', cardChip: 'FACT', cardText: 'train every single day', animation: '', why: '' }],
    notes: '',
  }, lines, R30, { spoken, template: { name: 'Myth vs fact', what: '' } });
  assert.equal(res.headline, null);
  assert.equal(caps(res.timeline).find((x) => x.role === 'title').text, 'Title here');
  assert.ok(caps(res.timeline).some((x) => x.id === 'tplcard'));
  assert.equal(caps(res.timeline).filter((x) => x.role === 'chapter').length, 1);
  assert.equal(res.lookPatch.captionStyle, undefined, 'the template’s caption face stays');
  assert.match(designRequest(lines, { template: { name: 'Myth vs fact', what: 'cards' } }), /Template: Myth vs fact/);
});

test('reviewer: corrects text on screen, never against what is said', () => {
  const tl = edit(lines, { title: 'Fitness myths', extra: [
    { id: 'card', role: 'chapter', chip: 'MYTH', text: 'Cardio burns fat fast', start: F(3.2), duration: F(2) },
    { id: 'big', role: 'big', text: 'never | rest', start: F(14), duration: F(1.5) },
  ] });
  // A misheard caption.
  caps(tl).find((x) => x.id === 'cap2').words[0].w = 'Mussel';
  const items = onScreenItems(tl, R30);
  const at = (id) => items.find((x) => x.id === id).i;
  assert.match(reviewRequest(items, lines, {}), /chapter: \[MYTH\] Cardio burns fat fast/);
  const res = applyReview(tl, {
    score: 78, summary: 'Good.',
    textFixes: [
      { item: at('cap2'), problem: 'misheard', action: 'replace', text: 'Muscle burns more fat all day long.', why: 'said muscle' },
      { item: at('cap3'), problem: 'typo', action: 'replace', text: 'You train', why: 'wrong count' },
      { item: at('title'), problem: 'misleading', action: 'replace', text: 'Lose 10 kg fast', why: '' },
      { item: at('card'), problem: 'not_said', action: 'replace', text: 'Cardio burns the most fat', why: 'said “the most fat”' },
      { item: at('big'), problem: 'misleading', action: 'remove', text: '', why: 'they say rest matters' },
      { item: at('cta'), problem: 'typo', action: 'remove', text: '', why: '' },
    ],
    look: { captionSize: 1.1, position: 'keep', picture: 'keep' },
    notes: [],
  }, items, lines, R30);
  const c = caps(res.timeline);
  assert.equal(c.find((x) => x.id === 'cap2').words[0].w, 'Muscle');
  assert.equal(c.find((x) => x.id === 'title').text, 'Fitness myths', 'a misleading headline is not written');
  assert.equal(c.find((x) => x.id === 'card').text, 'Cardio burns the most fat');
  assert.ok(!c.some((x) => x.id === 'big'));
  assert.ok(c.some((x) => x.id === 'cta'), 'your call to action stays');
  assert.equal(res.applied.length, 3);
  assert.equal(res.skipped.length, 3);
  assert.deepEqual(res.lookPatch, { captionSize: 1.1 });
  const times = reviewTimes(items, 18, 8);
  assert.ok(times.length >= 4 && times.length <= 8 && times.every((t, i) => i === 0 || t - times[i - 1] > 1.2));
});

test('edit log: what each specialist did comes first', () => {
  const log = editLog({ team: [{ id: 'words', did: 'Fixed 2 misheard words' }, { id: 'review', did: 'Scored it 82/100' }], style: 'Talking head' });
  assert.deepEqual(log.slice(0, 3), ['Word checker: Fixed 2 misheard words', 'Reviewer: Scored it 82/100', 'Edited in the Talking head style']);
});

test('graphics designer: a myth card and a fact card back to back both fit', () => {
  const ls = editLines([...said('Myth.', 3), ...said('Cardio burns the most fat.', 3.5), ...said('Fact.', 5.6), ...said('Muscle burns more fat.', 6)]);
  const tl = edit(ls, { title: 'Two myths' });
  const res = applyDesign(tl, { headline: '', look: { captionStyle: 'clean', font: '', captionSize: 1, position: 'lower', picture: 'natural', progressBar: false }, beats: [
    { line: 0, keyWords: [], graphic: 'card', bigText: '', icon: '', cardChip: 'MYTH', cardText: 'Cardio burns the most fat', animation: 'cross', why: '' },
    { line: 1, keyWords: [], graphic: 'card', bigText: '', icon: '', cardChip: 'FACT', cardText: 'Muscle burns more fat', animation: 'check', why: '' },
  ], notes: '' }, ls, R30, { spoken: ls.flatMap((l) => l.words) });
  assert.deepEqual(caps(res.timeline).filter((c) => c.role === 'chapter').map((c) => c.chip), ['MYTH', 'FACT'], JSON.stringify(res.rejected));
  assert.deepEqual(fx(res.timeline).map((c) => c.addon), ['cross', 'check']);
});

test('lines: a label said on its own joins the line it introduces', () => {
  const ls = editLines([...said('Myth.', 0), ...said('Cardio burns the most fat.', 0.6), ...said('Fact.', 3), ...said('Muscle burns more.', 3.6), ...said('Done.', 9)]);
  assert.deepEqual(ls.map((l) => l.text), ['Myth. Cardio burns the most fat.', 'Fact. Muscle burns more.', 'Done.']);
  assert.equal(ls[0].start, 0);
  assert.equal(ls[0].words.length, 6);
});
