import test from 'node:test';
import assert from 'node:assert/strict';
import { designByRules, keyWordsOf } from '../js/free-design.js';
import { applyDesign, editLines } from '../js/team.js';

const R30 = { num: 30, den: 1 };
const F = (s) => Math.round(s * 30);
const said = (text, at = 0) => text.split(' ').map((w, i) => ({ w, s: +(at + i * 0.4).toFixed(2), e: +(at + i * 0.4 + 0.35).toFixed(2) }));
function edit(lines) {
  const caps = [{ id: 'title', role: 'title', text: 'Title here', start: 0, duration: F(2.5) }];
  lines.forEach((l, i) => {
    const ws = l.words;
    caps.push({ id: `cap${i}`, text: l.text, start: F(ws[0].s), duration: F(ws[ws.length - 1].e - ws[0].s + 0.1), words: ws.map((w) => ({ w: w.w, a: +(w.s - ws[0].s).toFixed(2) })) });
  });
  const end = Math.max(...lines.map((l) => l.end)) + 2;
  return {
    projectId: 'p',
    tracks: [
      { id: 'main', clips: [{ id: 'm', assetId: 'a', srcIn: 0, srcOut: F(end), start: 0, duration: F(end), zoom: 1 }] },
      { id: 'broll', clips: [] },
      { id: 'captions', clips: caps },
      { id: 'fx', clips: [] },
      { id: 'audio', clips: [] },
    ],
  };
}
const fx = (tl) => tl.tracks.find((t) => t.id === 'fx').clips;
const caps = (tl) => tl.tracks.find((t) => t.id === 'captions').clips;

const spoken = [
  ...said('Fitness myths you still believe.', 0.2),
  ...said('Myth. Cardio burns the most fat.', 3.2),
  ...said('Fact. Muscle burns more fat all day long.', 6.6),
  ...said('Do 3 sets of squats every morning.', 10.6),
  ...said('And drink water before you train.', 14.2),
  ...said('Sleep is where your muscles grow.', 17.6),
  ...said('Follow for more.', 21),
];
const lines = editLines(spoken);

test('free designer: key words are the strongest ones', () => {
  assert.equal(keyWordsOf(said('Do 3 sets of squats'))[0], '3');
  assert.deepEqual(keyWordsOf(said('never skip your water')), ['never', 'water']);
});

test('free designer: cards on the myth and the fact, big words on a number, icons on topics', () => {
  const design = designByRules(lines, { spec: { graphics: { amount: 'heavy', chapterCards: true, bigWords: true, icons: true } } });
  const b = design.beats;
  const myth = b.find((x) => x.cardChip === 'MYTH');
  const fact = b.find((x) => x.cardChip === 'FACT');
  assert.ok(myth && fact, 'myth and fact cards');
  assert.equal(myth.animation, 'cross');
  assert.equal(fact.animation, 'check');
  assert.match(myth.cardText, /^Cardio burns/);
  assert.ok(b.some((x) => x.graphic === 'big' && /^3 \| sets/.test(x.bigText)), JSON.stringify(b.map((x) => x.bigText)));
  assert.ok(b.some((x) => x.graphic === 'icon' && x.icon === 'water'));
  // Through the same checks as the paid designer: everything lands, nothing is invented.
  const out = applyDesign(edit(lines), design, lines, R30, { spoken });
  assert.ok(out.added.card >= 2, `cards ${out.added.card}; refused ${JSON.stringify(out.rejected)}`);
  assert.ok(out.added.big >= 1);
  assert.ok(out.added.icon >= 1);
  assert.ok(out.added.animation >= 2);
  const kinds = fx(out.timeline).map((c) => c.addon);
  assert.ok(kinds.includes('cross') && kinds.includes('check'));
});

test('free designer: as much as the reference, no more', () => {
  const none = designByRules(lines, { spec: { graphics: { amount: 'none' } } });
  assert.equal(none.beats.filter((x) => x.graphic !== 'none').length, 0, 'a clean reference gets a clean edit');
  const out = applyDesign(edit(lines), none, lines, R30, { spoken });
  assert.equal(out.added.big + out.added.icon, 0);
  const light = designByRules(lines, { spec: { graphics: { amount: 'light', bigWords: true, icons: true } }, emotion: 'calm' });
  const heavy = designByRules(lines, { spec: { graphics: { amount: 'heavy', bigWords: true, icons: true, chapterCards: true } }, emotion: 'hype' });
  const n = (d) => d.beats.filter((x) => x.graphic !== 'none').length;
  assert.ok(n(heavy) > n(light), `heavy ${n(heavy)} vs light ${n(light)}`);
  // No cards when the reference has none.
  assert.equal(light.beats.filter((x) => x.graphic === 'card').length, 0);
  // With a template, the template places its own cards.
  assert.equal(designByRules(lines, { template: { id: 'fit-myth' } }).beats.filter((x) => x.graphic === 'card').length, 0);
});

test('free designer: Tagalog and Taglish', () => {
  const tl = [
    ...said('Mga mito sa gym.', 0.2),
    ...said('Mito. Kailangan mong mag cardio araw-araw.', 3.2),
    ...said('Totoo. Mas mahalaga ang tulog at pahinga.', 7),
    ...said('Huwag kalimutan uminom ng tubig.', 11),
  ];
  const ls = editLines(tl);
  const d = designByRules(ls, { spec: { graphics: { amount: 'heavy', chapterCards: true, bigWords: true, icons: true } } });
  assert.ok(d.beats.some((x) => x.cardChip === 'MYTH'));
  assert.ok(d.beats.some((x) => x.cardChip === 'FACT'));
  const huwag = d.beats.find((x) => /Huwag/.test(ls[x.line].text));
  assert.equal(huwag.animation, 'cross');
  const out = applyDesign(edit(ls), d, ls, R30, { spoken: tl });
  assert.ok(out.added.card >= 2, JSON.stringify(out.rejected));
  assert.ok(caps(out.timeline).length > ls.length);
});
