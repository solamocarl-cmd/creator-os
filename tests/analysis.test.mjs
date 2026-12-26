// How the editor reads what was said: fillers, stutters, repeats, restarts and recaps (in English,
// Tagalog and Taglish), which lines carry the message, and what the video is about.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planCut } from '../js/editplan.js';
import { goalById, lineKind, leansOnPrevious } from '../js/goals.js';
import { findRetakes, findRedundantWords, phrases, phraseKeys } from '../js/words.js';

// Words timed like speech: a short gap after a comma, a pause between sentences.
function speak(text) {
  const out = [];
  let t = 0.3;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const d = 0.12 + Math.min(0.4, w.length * 0.045);
    out.push({ w, s: +t.toFixed(2), e: +(t + d).toFixed(2) });
    t += d + (/[.!?]$/.test(w) ? 0.75 : /,$/.test(w) ? 0.28 : 0.06);
  }
  return out;
}
const cutsIn = (text) => findRedundantWords(speak(text)).map((c) => `${c.kind}: ${c.text}`);
const plan = (text, goal, targetSec) => {
  const words = speak(text);
  const retakes = findRetakes(words);
  return { words, retakes, p: planCut(words, { goal: goalById(goal), targetSec, minSilenceSec: 0.4, hookStrategy: 'loudest', durationSec: words.at(-1).e + 0.5, remove: retakes.map((r) => ({ ...r, reason: r.kind })) }) };
};
const played = (p) => p.segments.flatMap((s) => s.words.map((w) => w.w)).join(' ');

test('Tagalog and Taglish lines are read for what they are', () => {
  assert.equal(lineKind('Hello guys, welcome back sa channel ko.'), 'intro');
  assert.equal(lineKind('Ngayon, pag-uusapan natin yung tatlong tips para pumayat.'), 'announce');
  assert.equal(lineKind('Wait, ulitin ko.'), 'stall');
  assert.equal(lineKind('Yun lang muna for today.'), 'outro');
  assert.equal(lineKind('Salamat sa panonood!'), 'outro');
  assert.equal(lineKind('I-follow niyo ako para sa more fitness tips.'), 'cta');
  assert.equal(lineKind('So yeah, those are the three mistakes.'), 'outro');
  assert.equal(lineKind('Yan yung tatlong tips ko.'), 'outro');
  assert.equal(lineKind('Those are the reasons I quit sugar and never looked back.'), 'body');
  assert.equal(lineKind('Kaya mo yan.'), 'body');
  // "Kaya" as "so" leans on the line before; "kaya mo" ("you can") stands alone.
  assert.equal(leansOnPrevious('Kaya huwag mong ikumpara ang sarili mo.'), true);
  assert.equal(leansOnPrevious('Kaya mo yan.'), false);
  // A stumble that is cut anyway doesn't make a line lean.
  assert.equal(leansOnPrevious('Tapos, ano, parang, yung nakikita mo sa social media.'), false);
});

test('fillers, stutters and repeats inside a line, in Taglish too', () => {
  assert.deepEqual(cutsIn('Ano, yung una, yung unang dapat mong gawin, bawasan mo yung sugar.'), ['filler: Ano', 'repeat: yung una']);
  assert.deepEqual(cutsIn('Simple lang pero effective, diba?'), ['filler: diba']);
  assert.deepEqual(cutsIn('Isa, isang bagay lang ang kailangan mo.'), ['stutter: Isa']);
  assert.deepEqual(cutsIn('Mistake number two is is going too heavy.'), ['stutter: is']);
  // Not fillers: "alam mo ba" is a question, "what it is is" is how people talk.
  assert.deepEqual(cutsIn('Alam mo ba na ang sugar ang kalaban?'), []);
  assert.deepEqual(cutsIn('What it is is a habit.'), []);
});

test('a recap of a point already made is cut, the first time stays', () => {
  const { p } = plan('Huwag mong ikumpara yung chapter one mo sa chapter twenty ng iba. Tuloy lang. Ulitin ko, huwag mong ikumpara yung chapter one mo sa chapter twenty ng iba.', 'inspire', 60);
  assert.ok(p.dropped.some((d) => /^Ulitin ko/.test(d.text) && d.reason === 'repeat'), JSON.stringify(p.dropped));
  assert.match(played(p), /^Huwag mong ikumpara/);
  // A recap that sums up points made across lines.
  const { p: q } = plan('First, cut sugar. Second, walk ten thousand steps every day. Like I said, cutting sugar and walking every day matter most.', 'teach', 60);
  assert.ok(q.dropped.some((d) => /^Like I said/.test(d.text)), JSON.stringify(q.dropped));
});

test('a short punchline survives when the post is trimmed to length', () => {
  const text = 'Alam mo, minsan pakiramdam mo ang bagal ng progress mo. Pero hindi ibig sabihin nun na hindi ka gumagalaw. '
    + 'Every single day na pinili mong bumangon, panalo ka na. Yung nakikita mo sa social media, akala mo ang bilis nila. '
    + 'Pero hindi mo nakikita yung mga taon na pinaghirapan nila. Kaya huwag mong ikumpara yung chapter one mo sa chapter twenty ng iba. '
    + 'Consistency over intensity. Kaya mo yan. Comment ka ng kaya ko kung kailangan mo to ngayon.';
  const { p } = plan(text, 'inspire', 30);
  assert.match(played(p), /Consistency over intensity\./);
  assert.match(played(p), /Comment ka/);
  assert.ok(p.dropped.some((d) => d.reason === 'length'), 'something was trimmed for length');
  assert.equal(p.focus.goal, goalById('inspire').label);
  assert.ok(p.focus.message && !/^Comment/.test(p.focus.message.text), 'the message is never the call to action');
});

test('the edit names what the video is about and its main message', () => {
  const text = 'Hey guys, welcome back to my channel. Sugar is the biggest reason you are not losing belly fat. '
    + 'The first thing you need to do is cut sugar. Second, walk ten thousand steps every day. Thanks for watching.';
  const { p } = plan(text, 'teach', 30);
  assert.deepEqual(p.focus.about, ['sugar']);
  assert.match(p.focus.message.text, /^Sugar is the biggest reason/);
  assert.ok(p.wordCuts && typeof p.wordCuts.filler === 'number');
  assert.ok(p.dropped.some((d) => d.reason === 'intro') && p.dropped.some((d) => d.reason === 'outro'));
});

test('captions light the words that carry the point, not Tagalog function words', () => {
  const words = speak('Ang sugar ang pinakamalaking kalaban mo pag gusto mong pumayat. Matulog ka ng at least seven hours. Kumain ka ng one gram per pound.');
  const keys = phrases(words).flatMap((ph) => phraseKeys(ph.words, {}).keys.map((i) => ph.words[i].w.toLowerCase().replace(/[^a-z0-9-]/g, '')));
  for (const k of ['sugar', 'seven', 'gram']) assert.ok(keys.includes(k), `${k} in ${keys}`);
  for (const k of ['ang', 'mo', 'mong', 'pag', 'ka', 'ng']) assert.ok(!keys.includes(k), `${k} lit: ${keys}`);
});
