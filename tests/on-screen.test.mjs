import test from 'node:test';
import assert from 'node:assert/strict';
import { scenesByRules } from '../js/scenes.js';
import { captionsFromTranscripts } from '../js/words.js';

// Words said one after another, 0.3 s each with 0.05 s between.
function said(text, from = 0) {
  let t = from;
  return text.split(' ').map((w) => { const x = { w, s: t, e: t + 0.3 }; t += 0.35; return x; });
}

test('a page shows every word said while it is up', () => {
  const heard = [
    ...said('I train every morning before work.', 0),
    ...said('How do you stay consistent?', 3), ...said('You just show up.', 4.8),
    ...said('Whether you lose or you win, keep going every day.', 8),
    ...said('Follow for more.', 13),
  ];
  const pages = scenesByRules(heard, { total: 16 });
  assert.ok(pages.length >= 1, 'a page is made');
  for (const p of pages) {
    const under = heard.filter((w) => (w.s + w.e) / 2 > p.at && (w.s + w.e) / 2 < p.at + p.dur);
    const shown = p.text.split(' ');
    for (const w of under) assert.ok(shown.includes(w.w), `“${w.w}” is said under the page “${p.text}” and is on it`);
  }
});

test('the words said under the end card keep their captions', () => {
  const rate = { num: 30, den: 1 };
  const words = said('Stay with it. Keep going because you become better along the way.', 0.2);
  const end = Math.ceil((words[words.length - 1].e + 0.3) * 30);
  const timeline = { tracks: [
    { id: 'main', clips: [{ id: 'c1', assetId: 'a1', srcIn: 0, srcOut: end, start: 0, duration: end }] },
    { id: 'captions', clips: [
      { id: 'cta', role: 'cta', title: 'Call to action', text: 'Follow for more', start: end - 60, duration: 60 },
      { id: 'pg', role: 'scene', scene: 'statement', text: 'Stay with it.', start: 0, duration: 40 },
    ] },
  ] };
  const caps = captionsFromTranscripts(timeline, rate, new Map([['a1', { id: 'a1', rate }]]), new Map([['a1', words]]));
  const shown = caps.flatMap((c) => c.words.map((x) => x.w));
  assert.deepEqual(shown, words.map((w) => w.w), 'every word has a caption, once and in order');
});
