import test from 'node:test';
import assert from 'node:assert/strict';
import { planCut, LEAD_SEC } from '../js/editplan.js';
import { goalById, lineKind, leansOnPrevious } from '../js/goals.js';
import { findRetakes } from '../js/words.js';
import { generateSuggestions } from '../js/blueprint.js';

// Word timings for a list of sentences: 0.3 s a word, `pause` seconds between sentences.
function say(lines, pause = 0.7) {
  const out = [];
  let t = 0.4;
  for (const line of lines) {
    for (const w of line.split(' ')) {
      out.push({ w, s: +t.toFixed(2), e: +(t + 0.26).toFixed(2) });
      t += 0.3;
    }
    t += pause;
  }
  return out;
}

const TIP = [
  'Hey guys, welcome back to the channel.',
  'So, um, today I wanted to talk about coffee.',
  'Most people ruin their coffee because the water is too hot.',
  'By the way, my cat is sitting right here.',
  'The trick is to let the kettle rest for one minute.',
  'Then pour slowly in circles so the grounds bloom.',
  'Follow me for more coffee tips.',
  'Second, grind your beans right before you brew.',
  "That's it for today, see you next time.",
];

test('goal vocabulary: kinds of lines', () => {
  assert.equal(lineKind('Hey guys, welcome back to the channel.'), 'intro');
  assert.equal(lineKind("That's it for today, see you next time."), 'outro');
  assert.equal(lineKind('Follow me for more coffee tips.'), 'cta');
  assert.equal(lineKind('By the way, my cat is sitting right here.'), 'aside');
  assert.equal(lineKind('Wait, let me start again.'), 'stall');
  assert.equal(lineKind('The trick is to let the kettle rest.'), 'body');
  assert.equal(leansOnPrevious('And then it boiled over.'), true);
  assert.equal(leansOnPrevious("That's why it tastes bitter."), true);
  assert.equal(leansOnPrevious('This is the best view of the skyline.'), false);
});

test('teach: greeting, aside and sign-off go, the hook is the problem, the call to action is last', () => {
  const words = say(TIP);
  const p = planCut(words, { goal: goalById('teach'), brief: 'coffee tips', targetSec: 60, minSilenceSec: 0.5, durationSec: 40 });
  const dropped = Object.fromEntries(p.dropped.map((d) => [d.text, d.reason]));
  assert.equal(dropped['Hey guys, welcome back to the channel.'], 'intro');
  assert.equal(dropped["That's it for today, see you next time."], 'outro');
  assert.equal(dropped['By the way, my cat is sitting right here.'], 'aside');
  assert.equal(dropped['So, um, today I wanted to talk about coffee.'], 'intro', 'announcing the topic is cut');
  assert.equal(p.kept.at(-1).kind, 'cta', 'the call to action plays last');
  assert.equal(p.endsOn.kind, 'cta');
  // The video opens on the problem, not on "Second, …" (a list item is never the opening).
  assert.match(p.kept[0].text, /ruin their coffee/);
  assert.ok(!p.hook || !/^Second/.test(p.hook.text));
});

test('length: whole sentences only, close to the target, never a cut inside a word', () => {
  const words = say(TIP);
  for (const targetSec of [8, 12, 20]) {
    const p = planCut(words, { goal: goalById('teach'), brief: 'coffee', targetSec, minSilenceSec: 0.5, durationSec: 40 });
    assert.ok(p.estSec <= targetSec * 1.25, `${targetSec}: ${p.estSec.toFixed(1)} s`);
    if (targetSec < 15) assert.ok(p.dropped.some((d) => d.reason === 'length'));
    // Every kept line is complete (only fillers removed); every dropped line is fully gone.
    const played = new Set(p.segments.flatMap((s) => s.words.map((w) => w.s)));
    for (const k of p.kept) {
      const ws = words.filter((w) => w.s >= k.start - 1e-6 && w.e <= k.end + 1e-6 && !/^(so,?|um,?|uh,?)$/i.test(w.w));
      for (const w of ws) assert.ok(played.has(w.s), `${targetSec}: “${w.w}” of a kept line is missing`);
    }
    for (const d of p.dropped) for (const w of words.filter((x) => x.s >= d.start && x.e <= d.end)) assert.ok(!played.has(w.s), `“${w.w}” of a dropped line plays`);
    for (const s of p.segments) {
      for (const w of words) {
        assert.ok(!(s.start > w.s + 1e-6 && s.start < w.e - 1e-6), `cut in at ${s.start} inside “${w.w}”`);
        assert.ok(!(s.end > w.s + 1e-6 && s.end < w.e - 1e-6), `cut out at ${s.end} inside “${w.w}”`);
      }
      // Air is kept before the first word.
      assert.ok(s.words[0].s - s.start >= Math.min(LEAD_SEC, 0.2) - 1e-6 || s.start === 0);
    }
  }
});

test('tidy keeps every line in order; story opens on the tension', () => {
  const words = say(TIP);
  const tidy = planCut(words, { goal: goalById('tidy'), targetSec: 10, minSilenceSec: 0.5, durationSec: 40 });
  assert.equal(tidy.hook, null);
  assert.equal(tidy.kept.length, TIP.length);
  assert.deepEqual(tidy.kept.map((k) => k.i), [...tidy.kept.map((k) => k.i)].sort((a, b) => a - b));

  const story = say([
    'So last summer I went camping with my brother.',
    'We drove for six hours to the lake.',
    'That night I realized we had forgotten the tent.',
    'And then it started raining.',
    'We slept in the car and laughed all night.',
  ]);
  const p = planCut(story, { goal: goalById('story'), targetSec: 60, minSilenceSec: 0.5, durationSec: 30 });
  // The line it leans on moves with it, so nothing dangles.
  assert.equal(p.hook?.text, 'That night I realized we had forgotten the tent. And then it started raining.');
  assert.equal(p.kept[0].text, 'That night I realized we had forgotten the tent.');
  assert.equal(p.kept[1].text, 'And then it started raining.');
  // "And then it started raining." leans on the line before, so it is never the opening.
  assert.notEqual(p.hook?.text, 'And then it started raining.');
});

test('a stumble at the start of a kept line and a lone "um" are cut, the line stays', () => {
  const words = say(['Most people ruin their coffee.', 'So, um, the water is too hot.', 'Let it um rest for a minute.']);
  const p = planCut(words, { goal: goalById('teach'), targetSec: 60, minSilenceSec: 0.5, durationSec: 20 });
  assert.equal(p.kept.length, 3);
  assert.ok(p.cutWords.some((c) => /^So, um,$/.test(c.text)), JSON.stringify(p.cutWords));
  assert.ok(p.cutWords.some((c) => c.text === 'um'));
  const played = p.segments.flatMap((s) => s.words.map((w) => w.w));
  assert.ok(!played.includes('um') && !played.includes('um,'));
  assert.ok(played.includes('water') && played.includes('rest'));
});

test('retakes and Claude cuts are left out as whole lines', () => {
  const words = say([
    'The best camera for beginners is...',
    'The best camera for beginners is the one in your pocket.',
    'It is always with you.',
  ]);
  const remove = findRetakes(words).map((r) => ({ start: r.start, end: r.end, reason: r.kind, why: r.why }));
  assert.ok(remove.length >= 1);
  const p = planCut(words, { goal: goalById('teach'), targetSec: 60, minSilenceSec: 0.5, durationSec: 20, remove });
  assert.equal(p.kept[0].text.includes('pocket') || p.kept.some((k) => k.text.includes('pocket')), true);
  assert.ok(p.dropped.some((d) => d.reason === 'retake'));
});

test('blueprint: goal-driven edit with a report, no mid-sentence end, call to action card from the goal', () => {
  const R = { num: 30, den: 1 };
  const words = say(TIP);
  const { suggestions, summary } = generateSuggestions({
    project: { rate: R, aspect: '9:16' },
    source: { id: 's', title: 'Coffee', durationSec: 40, rate: R },
    transcript: words,
    sourceMeasures: null,
    dna: { targetLengthSec: 15, brollEverySec: 0, titleCard: true, ctaText: '' },
    direction: 'dna',
    brief: '',
    goal: { id: 'teach', action: 'Follow for more coffee tips' },
  });
  assert.equal(summary.goal, 'teach');
  const report = suggestions.find((s) => /^Edit: /.test(s.title));
  assert.ok(report, 'an edit report note');
  assert.match(report.instruction, /Goal: Teach something/);
  assert.match(report.instruction, /Left out “Hey guys/);
  const main = suggestions.filter((s) => s.track === 'main');
  // The problem line opens the video (the greeting and topic announcement before it are cut).
  assert.match(main[0].rationale, /ruin their coffee/);
  const total = (main.at(-1).start + main.at(-1).duration) / 30;
  assert.ok(total <= 15 * 1.25, `total ${total}`);
  // The last shot ends after the last word of a sentence.
  const lastOut = main.at(-1).srcOut / 30;
  const lastWord = words.filter((w) => w.e <= lastOut + 0.01).at(-1);
  assert.match(lastWord.w, /[.!?]$/);
  // Consecutive shots never share the same framing (no visible jump cut).
  for (let i = 2; i < main.length; i++) assert.ok(main[i].zoom !== main[i - 1].zoom, `shots ${i} and ${i + 1} have the same framing`);
  // "Follow me for more coffee tips." is said, so its captions show it and no card covers them.
  assert.equal(suggestions.find((s) => s.title === 'Call to action'), undefined);
  assert.match(report.instruction, /Ends on your call to action/);
  // Not said: the end card carries it.
  const quiet = generateSuggestions({
    project: { rate: R, aspect: '9:16' },
    source: { id: 's', title: 'Coffee', durationSec: 40, rate: R },
    transcript: say(TIP.filter((t) => !/Follow me/.test(t))),
    dna: { targetLengthSec: 15, brollEverySec: 0, titleCard: true, ctaText: '' },
    direction: 'dna',
    brief: '',
    goal: { id: 'teach', action: 'Follow for more coffee tips' },
  });
  assert.equal(quiet.suggestions.find((s) => s.title === 'Call to action')?.text, 'Follow for more coffee tips');
  const title = suggestions.find((s) => s.title === 'Title card');
  assert.ok(title && title.text.length <= 60);
});

test('words timed past the end of the video are ignored', () => {
  const words = [...say(['Here is my morning setup.']), { w: 'Thanks.', s: 18.1, e: 18.4 }];
  const p = planCut(words, { goal: goalById('tidy'), targetSec: 15, minSilenceSec: 0.5, durationSec: 4.5 });
  assert.ok(p.segments.every((s) => s.end <= 4.5 && s.start < 4.5), JSON.stringify(p.segments.map((s) => [s.start, s.end])));
});
