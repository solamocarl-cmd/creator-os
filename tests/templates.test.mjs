import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, NICHES, templateById, templateLook, templateScript, lookFromTemplate, findBeats, applyTemplate, previewTimeline, posterSec } from '../js/templates.js';
import { styleById } from '../js/edit-styles.js';
import { FORMATS } from '../js/posts.js';
import { MOODS } from '../js/soundtrack.js';
import { addonById } from '../js/addons.js';
import { iconById } from '../js/icons.js';
import { overlaysAt, chapterLabel, frameKey } from '../js/look.js';
import { renderableSnapshot } from '../js/timeline.js';

const R30 = { num: 30, den: 1 };
const F = (s) => Math.round(s * 30);
const words = (text, at = 0) => text.split(' ').map((w, i) => ({ w, a: +(at + i * 0.3).toFixed(2) }));
const cap = (text, s, d = 2) => ({ id: `c${s}`, text, auto: true, start: F(s), duration: F(d), words: words(text) });

function edit(captions, { title = true, cta = true, fx = [], chapters = [] } = {}) {
  return {
    projectId: 'p',
    tracks: [
      { id: 'main', clips: [{ id: 'm', assetId: 'a', srcIn: 0, srcOut: F(20), start: 0, duration: F(20), zoom: 1 }] },
      { id: 'broll', clips: [] },
      { id: 'captions', clips: [
        ...(title ? [{ id: 't', role: 'title', title: 'Title card', text: 'Fitness myths', start: 0, duration: F(3) }] : []),
        ...captions,
        ...chapters,
        ...(cta ? [{ id: 'cta', role: 'cta', title: 'Call to action', text: 'Follow for more', start: F(18), duration: F(2) }] : []),
      ] },
      { id: 'fx', clips: fx },
      { id: 'audio', clips: [] },
    ],
  };
}

test('templates: every one is complete, for the three niches, with motion graphics', () => {
  const niches = new Set(NICHES.map(([id]) => id));
  assert.ok(TEMPLATES.length >= 10);
  for (const n of niches) assert.ok(TEMPLATES.filter((t) => t.niche === n).length >= 3, `${n} has at least three`);
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, TEMPLATES.length);
  for (const t of TEMPLATES) {
    assert.ok(niches.has(t.niche), t.id);
    assert.ok(styleById(t.styleId), `${t.id} style`);
    assert.ok(FORMATS.some((f) => f.id === t.formatId), `${t.id} format`);
    assert.ok(MOODS.some((m) => m.id === t.sound), `${t.id} music`);
    for (const a of [t.start, t.end, t.point, t.sample.endAddon, ...(t.markers || []).map((m) => m.addon), ...t.sample.beats.map((b) => b.addon)].filter(Boolean)) assert.ok(addonById(a), `${t.id} animation ${a}`);
    for (const b of t.sample.beats) if (b.icon) assert.ok(iconById(b.icon), `${t.id} icon ${b.icon}`);
    assert.ok(t.script.length >= 4 && templateScript(t).split('\n').length === t.script.length, `${t.id} script`);
    assert.ok(t.look.titleLook === 'headline' && t.look.chapterLabel, `${t.id} headline and card label`);
    // Its preview plays a headline, animations and graphics (cards, big words or icons).
    const { timeline, totalSec, shots } = previewTimeline(t);
    const caps = timeline.tracks[1].clips;
    assert.ok(caps.some((c) => c.role === 'title') && caps.some((c) => c.role === 'cta'), `${t.id} title and ending`);
    assert.ok(caps.some((c) => ['chapter', 'big', 'icon'].includes(c.role)), `${t.id} graphics`);
    assert.ok(timeline.tracks[2].clips.length >= 1, `${t.id} animations`);
    assert.ok(totalSec > 8 && totalSec < 25 && shots.length >= 3, `${t.id} length ${totalSec}`);
    assert.ok(posterSec(t) > 0 && posterSec(t) < totalSec);
    // Every frame draws without a gap in the data.
    for (let f = 0; f < F(totalSec); f += 7) overlaysAt(timeline, f, R30);
  }
});

test('templates: the look, the colour, and a look card for the Make screen', () => {
  const t = templateById('fit-myth');
  assert.equal(templateById('nope'), null);
  const mine = templateLook(t, { brandAccent: '#123456' });
  assert.equal(mine.accent, undefined, 'your brand colour stays');
  assert.equal(mine.chapterLabel, 'MYTH VS FACT');
  assert.equal(mine.template, 'fit-myth');
  assert.ok(templateLook(t).accent, 'without a brand colour, the template brings its own');
  const card = lookFromTemplate(t);
  assert.equal(card.id, 'tpl:fit-myth');
  assert.equal(card.template, 'fit-myth');
  assert.equal(card.formatId, 'list');
  assert.equal(card.look.captionStyle, 'bold');
  assert.equal(chapterLabel({ chapterLabel: 'Myth vs fact' }), 'MYTH VS FACT');
  assert.equal(chapterLabel({}), 'IN THIS VIDEO');
  const it = [{ role: 'chapter', text: 'Cardio burns fat', n: 1, of: 2, chip: 'MYTH', t: 1, dur: 2 }];
  assert.notEqual(frameKey(it, { chapterLabel: 'A' }), frameKey(it, { chapterLabel: 'B' }), 'the label is part of the frame');
});

test('templates: hears “Myth: …” and “Fact: …” in what you said', () => {
  const t = templateById('fit-myth');
  const beats = findBeats([
    cap('Fitness myths you still believe', 0.2),
    cap('Myth: cardio burns the most fat', 3.5),
    cap('Fact: muscle burns more', 6.5),
    cap('fat all day long', 8.5),
    cap('This is not a myth', 11),
  ], t);
  assert.deepEqual(beats.map((b) => b.marker.chip), ['MYTH', 'FACT']);
  // Whisper often hears the word as a sentence of its own ("Myth." then the claim).
  const split = findBeats([cap('Myth.', 2.1, 0.3), cap('Cardio burns the most', 2.3, 1.8), cap('fat.', 4.1, 0.3), cap('Fact.', 4.5, 0.2), cap('Muscle burns more', 4.7, 1.5)], t);
  assert.deepEqual(split.map((b) => [b.marker.chip, b.text]), [['MYTH', 'Cardio burns the most fat'], ['FACT', 'Muscle burns more']]);
  assert.equal(split[0].ends, F(4.1) + F(0.3));
  // Said under the opening title: its card comes when the title is gone.
  const under = applyTemplate(edit([cap('Myth.', 2.1, 0.3), cap('Cardio burns the most fat', 2.3, 2.2), cap('Fact.', 6, 0.3), cap('Muscle burns more fat', 6.3, 2)]), t, R30).timeline;
  const uc = under.tracks.find((x) => x.id === 'captions').clips.filter((c) => c.role === 'chapter');
  assert.deepEqual(uc.map((c) => [c.chip, c.start]), [['MYTH', F(3)], ['FACT', F(6)]]);
  assert.equal(beats[0].text, 'Cardio burns the most fat');
  assert.match(beats[1].text, /^Muscle burns more/);
  // One is not a structure: nothing.
  assert.deepEqual(findBeats([cap('Myth: cardio burns the most fat', 3)], t), []);
  // A template without spoken beats listens for none.
  assert.deepEqual(findBeats([cap('Myth: a', 3), cap('Fact: b c', 6)], templateById('mot-truth')), []);
});

test('templates: myth vs fact puts its cards, the cross and tick, and Follow on the edit', () => {
  const t = templateById('fit-myth');
  const mine = { id: 'mine', addon: 'wow', start: F(12), duration: F(1.5) };
  const before = edit([cap('Myth: cardio burns the most fat', 4), cap('Fact: muscle burns more fat all day', 8), cap('Big words here', 9)], { fx: [mine] });
  before.tracks[2].clips.push({ id: 'b', role: 'big', text: 'MUSCLE | WINS', start: F(8.5), duration: F(1.5) });
  const { timeline, added } = applyTemplate(before, t, R30);
  const caps = timeline.tracks.find((x) => x.id === 'captions').clips;
  const cards = caps.filter((c) => c.role === 'chapter');
  assert.deepEqual(cards.map((c) => c.chip), ['MYTH', 'FACT']);
  assert.equal(cards[0].text, 'Cardio burns the most fat');
  assert.equal(cards[0].start, F(4));
  assert.ok(cards[0].start + cards[0].duration <= cards[1].start, 'the cards don’t overlap');
  assert.ok(!caps.some((c) => c.role === 'big'), 'big words under a card give way');
  const fx = timeline.tracks.find((x) => x.id === 'fx').clips;
  assert.deepEqual(fx.filter((c) => c.template).map((c) => c.addon), ['cross', 'check', 'follow']);
  assert.equal(fx.find((c) => c.addon === 'follow').start, F(18), 'Follow comes with the call to action');
  assert.ok(fx.some((c) => c.id === 'mine'), 'an animation you placed stays');
  assert.equal(added.cards, 2);
  assert.equal(added.animations, 3);
  assert.equal(before.tracks[2].clips.filter((c) => c.role === 'chapter').length, 0, 'the edit passed in is not changed');
  // Again: the same, nothing doubled.
  const again = applyTemplate(timeline, t, R30).timeline;
  assert.equal(again.tracks.find((x) => x.id === 'captions').clips.filter((c) => c.role === 'chapter').length, 2);
  assert.equal(again.tracks.find((x) => x.id === 'fx').clips.length, 4);
  // The cards are saved with the edit (their chip too).
  const snap = renderableSnapshot(timeline, { rate: R30, aspect: '9:16' });
  const snapCards = snap.tracks.find((x) => x.id === 'captions').clips.filter((c) => c.role === 'chapter');
  assert.deepEqual(snapCards.map((c) => c.chip), ['MYTH', 'FACT']);
});

test('templates: counted points get the chip and the point animation, a 3-2-1 leads in', () => {
  const chapters = [
    { id: 'k1', role: 'chapter', text: 'Goblet squats', start: F(6), duration: F(2.2) },
    { id: 'k2', role: 'chapter', text: 'Reverse lunges', start: F(10), duration: F(2.2) },
  ];
  const work = applyTemplate(edit([cap('First goblet squats', 6)], { chapters }), templateById('fit-workout'), R30).timeline;
  const cards = work.tracks.find((x) => x.id === 'captions').clips.filter((c) => c.role === 'chapter');
  assert.deepEqual(cards.map((c) => c.chip), ['MOVE', 'MOVE']);
  const fx = work.tracks.find((x) => x.id === 'fx').clips;
  const cd = fx.find((c) => c.addon === 'countdown');
  assert.ok(cd && cd.start + cd.duration <= F(6) && cd.start >= F(3), 'the 3-2-1 counts down into the first move, after the title');
  const mis = applyTemplate(edit([], { chapters, cta: false }), templateById('fit-mistakes'), R30).timeline;
  const mfx = mis.tracks.find((x) => x.id === 'fx').clips;
  assert.equal(mfx.filter((c) => c.addon === 'cross').length, 2, 'a cross on each mistake');
  const follow = mfx.find((c) => c.addon === 'follow');
  assert.ok(follow && follow.start + follow.duration === F(20), 'without a call to action card, Follow ends the video');
  // A chip you set yourself stays.
  const own = applyTemplate(edit([], { chapters: [{ ...chapters[0], chip: 'LEGS' }, chapters[1]] }), templateById('fit-workout'), R30).timeline;
  assert.deepEqual(own.tracks.find((x) => x.id === 'captions').clips.filter((c) => c.role === 'chapter').map((c) => c.chip), ['LEGS', 'MOVE']);
});
