import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanResults, insights, watchShare, shortCount } from '../js/results.js';
import { hookKind } from '../js/headlines.js';

test('results are read the way the apps show them', () => {
  assert.deepEqual(cleanResults({ views: '1.2k', avgWatchSec: '7.46', likes: '1,034', shares: '' }, 'T'), { views: 1200, avgWatchSec: 7.5, likes: 1034, at: 'T' });
  assert.equal(cleanResults({ views: '3m' }, 'T').views, 3000000);
  assert.equal(cleanResults({ likes: '20' }), null, 'views are needed');
  assert.equal(cleanResults({ views: 'lots' }), null);
  assert.equal(watchShare({ durationSec: 20, results: { views: 1, avgWatchSec: 15 } }), 0.75);
  assert.equal(watchShare({ durationSec: 20, results: { views: 1 } }), null);
  assert.equal(shortCount(1234), '1.2k');
  assert.equal(shortCount(45210), '45k');
  assert.equal(shortCount(2400000), '2.4m');
});

test('the kind of hook a headline is', () => {
  assert.equal(hookKind('3 mistakes at the gym'), 'a number');
  assert.equal(hookKind('Stop doing this'), 'a warning');
  assert.equal(hookKind('Huwag mong gawin ito'), 'a warning');
  assert.equal(hookKind('Why I train at night?'), 'a question');
  assert.equal(hookKind('Morning routine'), 'plain');
  assert.equal(hookKind(''), null);
});

const post = (i, { views, watch = 10, dur = 30, series = null, headline = 'Morning routine', style = 'Talking-head explainer', day = '2026-12-07T18:00:00' }) => ({
  id: `p${i}`, durationSec: dur, seriesId: series, postedAt: day, edit: { headline, style }, results: { views, avgWatchSec: watch },
});

test('what works: needs 4 posts, then names what beats your usual views', () => {
  assert.equal(insights([post(1, { views: 100 })]).need, 3);
  assert.deepEqual(insights([post(1, { views: 100 })]).lines, []);
  const posts = [
    post(1, { views: 3000, watch: 22, series: 'fitness', headline: '3 leg day mistakes' }),
    post(2, { views: 2600, watch: 21, series: 'fitness', headline: '5 moves for your back' }),
    post(3, { views: 500, series: 'motivation', headline: 'Keep going' }),
    post(4, { views: 450, series: 'motivation', headline: 'Morning thoughts' }),
    post(5, { views: 700, series: 'advice', headline: 'What I learned' }),
    { id: 'p6', durationSec: 30, results: null },
  ];
  const r = insights(posts);
  assert.equal(r.count, 5);
  assert.equal(r.usualViews, 700);
  const series = r.lines.find((l) => l.dim === 'series');
  assert.equal(series.text, 'Your “Fitness tip” posts get 4× your usual views, and people watch 72% of them (usually 33%). From 2 posts.');
  const hook = r.lines.find((l) => l.dim === 'hook');
  assert.match(hook.text, /^Hooks with a number get/);
  // Every group is listed for the table, best first.
  assert.deepEqual(r.groups.series.map((g) => g.group), ['Fitness tip', 'Life advice', 'Motivation']);
  // A group of one is not compared.
  assert.ok(!r.lines.some((l) => l.group === 'Life advice'));
});
