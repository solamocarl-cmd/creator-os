// Results: how each post did (views, watch time, likes, shares, saves you type in from the
// app's insights), and what works for you: which series, styles, kinds of hook, lengths and
// posting times get more views and are watched longer. Pure: tests/results.test.mjs.

import { hookKind } from './headlines.js';
import { SERIES } from './series.js';

export const FIELDS = [
  ['views', 'Views'],
  ['avgWatchSec', 'Average watch time (s)'],
  ['likes', 'Likes'],
  ['comments', 'Comments'],
  ['shares', 'Shares'],
  ['saves', 'Saves'],
];

/** Cleans what was typed into a results record ({ views, … } as numbers, at) or null. */
export function cleanResults(input, at = new Date().toISOString()) {
  const out = {};
  for (const [k] of FIELDS) {
    const raw = String(input?.[k] ?? '').replace(/[\s,]/g, '').toLowerCase();
    if (!raw) continue;
    // 1.2k, 3m: how the apps show big numbers.
    const m = raw.match(/^(\d+(?:\.\d+)?)([km]?)$/);
    if (!m) continue;
    const n = Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
    if (Number.isFinite(n) && n >= 0) out[k] = k === 'avgWatchSec' ? Math.round(n * 10) / 10 : Math.round(n);
  }
  if (out.views == null) return null;
  return { ...out, at };
}

/** How much of the video was watched on average (0..1), or null. */
export function watchShare(post) {
  const r = post?.results;
  if (!r?.avgWatchSec || !post.durationSec) return null;
  return Math.min(1, r.avgWatchSec / post.durationSec);
}

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const lengthBucket = (sec) => (sec <= 20 ? 'Up to 20 s' : sec <= 35 ? '21–35 s' : sec <= 50 ? '36–50 s' : 'Over 50 s');
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const timeBucket = (d) => {
  const h = d.getHours();
  return h < 11 ? 'mornings' : h < 16 ? 'afternoons' : h < 21 ? 'evenings' : 'late at night';
};

// The ways posts are compared, with how each group is named.
const DIMENSIONS = [
  ['series', 'Series', (p, names) => (p.seriesId ? names.get(p.seriesId) || p.seriesId : null)],
  ['hook', 'Kind of hook', (p) => hookKind(p.edit?.headline)],
  ['style', 'Editing style', (p) => p.edit?.style || null],
  ['length', 'Length', (p) => (p.durationSec ? lengthBucket(p.durationSec) : null)],
  ['day', 'Day posted', (p) => (p.postedAt ? DAYS[new Date(p.postedAt).getDay()] : null)],
  ['time', 'Time posted', (p) => (p.postedAt ? timeBucket(new Date(p.postedAt)) : null)],
];

/**
 * What works for you. posts: all posts (those with results count). seriesNames: extra
 * [id, label] for your own series. Returns { count, need, usualViews, usualWatch, lines:
 * [{ dim, group, text, lift, n }], groups: { [dim]: [{ group, n, views, watch }] } }.
 * Needs 4 posts with results; a group needs 2 posts to be compared.
 */
export function insights(posts, { seriesNames = [] } = {}) {
  const done = (posts || []).filter((p) => p.results?.views != null);
  const need = Math.max(0, 4 - done.length);
  const usualViews = median(done.map((p) => p.results.views));
  const usualWatch = median(done.map(watchShare));
  const out = { count: done.length, need, usualViews, usualWatch, lines: [], groups: {} };
  if (need) return out;
  const names = new Map([...SERIES.map((s) => [s.id, s.label]), ...seriesNames]);
  for (const [dim, label, key] of DIMENSIONS) {
    const by = new Map();
    for (const p of done) {
      const g = key(p, names);
      if (!g) continue;
      if (!by.has(g)) by.set(g, []);
      by.get(g).push(p);
    }
    const groups = [...by].map(([group, ps]) => ({ group, n: ps.length, views: median(ps.map((p) => p.results.views)), watch: median(ps.map(watchShare)) }))
      .sort((a, b) => b.views - a.views);
    out.groups[dim] = groups;
    const fair = groups.filter((g) => g.n >= 2);
    if (fair.length < 2 || !usualViews) continue;
    const best = fair[0];
    const lift = best.views / usualViews;
    if (lift < 1.15) continue;
    const watch = best.watch != null && usualWatch != null && best.watch > usualWatch + 0.05 ? `, and people watch ${Math.round(best.watch * 100)}% of them (usually ${Math.round(usualWatch * 100)}%)` : '';
    const what = dim === 'hook' ? `Hooks with ${best.group}` : dim === 'series' ? `Your “${best.group}” posts` : dim === 'style' ? `Posts in the “${best.group}” style` : dim === 'length' ? `Posts of ${best.group.toLowerCase()}` : dim === 'day' ? `Posts on ${best.group}` : `Posts in the ${best.group}`;
    out.lines.push({ dim, label, group: best.group, n: best.n, lift: Math.round(lift * 10) / 10, text: `${what} get ${lift >= 1.95 ? `${Math.round(lift * 10) / 10}×` : `${Math.round((lift - 1) * 100)}% more than`} your usual views${watch}. From ${best.n} posts.` });
  }
  out.lines.sort((a, b) => b.lift - a.lift);
  return out;
}

/** Short number for a count: 1,234 → 1.2k. */
export function shortCount(n) {
  if (n == null) return '';
  if (n >= 1e6) return `${Math.round(n / 1e5) / 10}m`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${Math.round(n / 100) / 10}k`;
  return String(n);
}
