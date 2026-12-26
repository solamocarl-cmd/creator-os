// Series: the same kind of post again and again, made the same way. One tap sets the format,
// length, editing style, music and the line it ends on, and numbers the episodes. Three to
// start with (fitness, motivation, life advice); save your own from the choices you make.

import { getMeta, setMeta } from './store.js';
import { all } from './db.js';

export const SERIES = [
  { id: 'fitness', label: 'Fitness tip', emoji: '💪', formatId: 'tip', lengthSec: 30, styleId: 'creator-explainer', sound: 'upbeat', action: 'Follow for more fitness tips', hint: 'One move, mistake or habit. Fast, upbeat, ends on a follow.' },
  { id: 'motivation', label: 'Motivation', emoji: '🔥', formatId: 'motivate', lengthSec: 30, styleId: 'creator-explainer', sound: 'cinematic', action: 'Save this for the hard days', hint: 'One push for a hard day. A slow build, ends on a save.' },
  { id: 'advice', label: 'Life advice', emoji: '🧭', formatId: 'motivate', lengthSec: 45, styleId: 'creator-explainer', sound: 'gentle', action: 'Follow for more life advice', hint: 'Something you learned. Calm and personal, ends on a follow.' },
];

const KEYS = ['formatId', 'lengthSec', 'styleId', 'sound', 'action'];

/** Your series: the three built in, then the ones you saved. */
export async function listSeries() {
  const mine = (await getMeta('series', [])) || [];
  return [...SERIES, ...mine.map((s) => ({ ...s, mine: true }))];
}

/** Saves the choices you made as a series of your own (or updates the one with this name). */
export async function saveSeries(label, choices) {
  const name = String(label || '').trim().slice(0, 40);
  if (!name) throw new Error('Give the series a name.');
  const mine = (await getMeta('series', [])) || [];
  const id = `my-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'series'}`;
  const s = { id, label: name, emoji: '⭐', hint: 'Your own series.', ...Object.fromEntries(KEYS.map((k) => [k, choices[k] ?? null])) };
  await setMeta('series', [...mine.filter((x) => x.id !== id), s]);
  return s;
}

export async function deleteSeries(id) {
  const mine = (await getMeta('series', [])) || [];
  await setMeta('series', mine.filter((x) => x.id !== id));
}

/** The next episode number of a series (posts made in it so far, plus one). */
export async function nextEpisode(seriesId, posts = null) {
  if (!seriesId) return null;
  posts ||= await all('posts');
  return posts.filter((p) => p.seriesId === seriesId).length + 1;
}
