// The companion side of the app: post formats, picking the best parts of a long recording,
// writing a post caption without Claude, weekly goals and streaks, calendar reminders, and what
// to post on a day with no time. Pure functions (Node tests); no DOM, no database.

import { sentences } from './words.js';

// One-tap formats. dna: Editing DNA settings for that post only.
export const FORMATS = [
  { id: 'tip', goal: 'teach', label: 'Quick tip', hint: 'One useful thing, fast. Pauses and retakes cut, captions on.', lengthSec: 30, dna: { pacing: 'fast', hookStrategy: 'loudest', removeRetakes: true, trimSilence: true, minSilenceSec: 0.4, punchIns: true, titleCard: true } },
  { id: 'story', goal: 'story', label: 'Story', hint: 'Something that happened. A calmer pace, more of it kept.', lengthSec: 60, dna: { pacing: 'balanced', hookStrategy: 'loudest', removeRetakes: true, trimSilence: true, minSilenceSec: 0.7, punchIns: true, titleCard: true } },
  { id: 'motivate', goal: 'inspire', label: 'Motivation or advice', hint: 'A push or a lesson. Opens on the line that hits hardest, keeps the punchlines, cuts the build-up and recaps.', lengthSec: 30, dna: { pacing: 'balanced', hookStrategy: 'loudest', removeRetakes: true, trimSilence: true, minSilenceSec: 0.5, punchIns: true, titleCard: true } },
  { id: 'list', goal: 'teach', label: 'List', hint: '“3 things…” Quick cuts between points.', lengthSec: 45, dna: { pacing: 'fast', hookStrategy: 'start', removeRetakes: true, trimSilence: true, minSilenceSec: 0.4, punchIns: true, titleCard: true } },
  { id: 'promo', goal: 'sell', label: 'Promote', hint: 'A product, an offer or an event. Opens on the problem or the result, ends on what to do.', lengthSec: 30, dna: { pacing: 'fast', hookStrategy: 'loudest', removeRetakes: true, trimSilence: true, minSilenceSec: 0.4, punchIns: true, titleCard: true } },
  { id: 'tidy', goal: 'tidy', label: 'Just tidy it', hint: 'Keeps it in order. Only pauses, stumbles and retakes go.', lengthSec: 90, dna: { pacing: 'slow', hookStrategy: 'start', removeRetakes: true, trimSilence: true, minSilenceSec: 0.6, punchIns: false, titleCard: false } },
];

export const LENGTHS = [15, 30, 45, 60, 90];

export function formatById(id) {
  return FORMATS.find((f) => f.id === id) || FORMATS[0];
}

// Editing settings for one post: the format's, at the chosen length.
export function formatDna(formatId, lengthSec) {
  const f = formatById(formatId);
  return { ...f.dna, targetLengthSec: lengthSec || f.lengthSec };
}

// English and Tagalog (Taglish is both): paano = how, bakit = why, huwag = don't, totoo = true,
// sikreto = secret, mali = mistake, pinaka- = most, kailangan / dapat = need / should.
const FILLER_START = /^(so|um+|uh+|and|but|okay|ok|well|like|yeah|right|anyway|ano|eh|ah|tapos|kasi|parang|ayun)\b/i;
const HOOK_WORDS = /\b(how|why|what|stop|never|always|secret|mistake|mistakes|best|worst|nobody|don'?t|you|your|wish|truth|tried|learned|hack|easy|fast|free|first|paano|bakit|huwag|wag|sikreto|mali|pinaka\w*|totoo|kailangan|dapat|natutunan|madali|libre|walang|hindi mo|alam mo ba)\b/gi;
const NUMBER = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|isang?|dalawang?|tatlong?|apat|limang?)\b/i;

// How well a sentence works as the first line of a post (higher is better).
export function hookScore(text) {
  const t = String(text || '').trim();
  const n = t.split(/\s+/).filter(Boolean).length;
  let s = 0;
  if (/\?\s*$/.test(t)) s += 2;
  s += Math.min(3, (t.match(HOOK_WORDS) || []).length);
  if (NUMBER.test(t)) s += 1;
  if (FILLER_START.test(t)) s -= 2;
  if (n >= 4 && n <= 16) s += 1;
  if (n < 3) s -= 2;
  return s;
}

/**
 * Parts of a long recording that each make a post: runs of whole sentences, about targetSec
 * long, that don't overlap and don't include retakes. Ranked by how strong their first line is
 * and how much is said, then returned in recording order.
 * words: transcript words; skip: [{ start, end }] to leave out (retakes).
 */
export function pickSegments(words, { count = 3, targetSec = 40, minSec = 12, maxSec = 75, skip = [] } = {}) {
  const sents = sentences(words || []).filter((x) => !skip.some((r) => x.start < r.end - 0.05 && x.end > r.start + 0.05));
  const chunks = [];
  let cur = [];
  const close = () => {
    if (!cur.length) return;
    const start = cur[0].start;
    const end = cur[cur.length - 1].end;
    if (end - start >= minSec) chunks.push({ start, end, sents: cur });
    cur = [];
  };
  for (const x of sents) {
    // A long silence or a new strong opener ends a part that is already long enough.
    const prev = cur[cur.length - 1];
    const len = prev ? x.end - cur[0].start : 0;
    const had = prev ? prev.end - cur[0].start : 0;
    // A long pause after enough material is a natural break (a new topic), and so is a strong
    // opener once the part is nearly long enough.
    if (prev && (len > maxSec || (had >= minSec && x.start - prev.end > 1.2) || (had >= targetSec * 0.8 && (hookScore(x.text) >= 3 || x.start - prev.end > 2)))) close();
    cur.push(x);
    if (x.end - cur[0].start >= targetSec * 1.15) close();
  }
  close();
  const scored = chunks.map((c) => {
    const text = c.sents.map((x) => x.text).join(' ');
    const wps = text.split(/\s+/).length / Math.max(1, c.end - c.start);
    const first = c.sents[0].text;
    const score = hookScore(first) * 2 + Math.min(3, wps);
    return {
      start: c.start,
      end: c.end,
      title: shortTitle(first),
      firstLine: first,
      text,
      score: Number(score.toFixed(2)),
      why: `Starts on “${shortTitle(first, 60)}”${hookScore(first) >= 3 ? ', a strong opening line' : ''}; ${Math.round(c.end - c.start)} s, ${c.sents.length} sentence${c.sents.length === 1 ? '' : 's'}.`,
    };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, count).sort((a, b) => a.start - b.start);
}

export function shortTitle(text, max = 48) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().replace(/^(so|um|uh|okay|ok|well),?\s+/i, '');
  const cap = t.charAt(0).toUpperCase() + t.slice(1);
  if (cap.length <= max) return cap.replace(/[.,;:]$/, '');
  return `${cap.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

const STOP = new Set('about above after again against all also always am an and any are because been before being below between both but by can could did does doing down during each even every few for from further get gets getting going gonna got had has have having here hers herself himself his how into its itself just know like make more most much must myself never next now off once only other ought our ours out over own really right same says should some something still such than that thats the their theirs them themselves then there these they thing things think this those through today together too under until very want was way we well were what when where which while who whom why will with would you your yours yourself yeah okay'.split(' '));

// The words said most, for hashtags: long-ish, not filler, most frequent first.
export function keywords(text, max = 4) {
  const counts = new Map();
  for (const raw of String(text || '').toLowerCase().match(/[a-z][a-z'-]{3,}/g) || []) {
    const w = raw.replace(/'s$/, '').replace(/[^a-z]/g, '');
    if (w.length < 5 || STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([w]) => w);
}

export function normalizeTags(list) {
  const out = [];
  for (const t of list || []) {
    const tag = String(t).trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (tag && !out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}

/**
 * A post caption from what was said, without Claude: the opening line, one more line as a
 * teaser, then hashtags (keywords plus your usual ones). Returns { caption, hashtags, title }.
 */
export function localCaption({ text, title = '', usualTags = [], maxTags = 6 }) {
  const list = String(text || '').match(/[^.!?]+[.!?]?/g)?.map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 3) || [];
  const opener = list.slice().sort((a, b) => hookScore(b) - hookScore(a))[0] || title || '';
  const rest = list.find((s) => s !== opener && s.length <= 140);
  const hashtags = normalizeTags([...keywords(text, 4), ...usualTags]).slice(0, maxTags);
  const lines = [shortTitle(opener, 140), rest ? shortTitle(rest, 140) : null].filter(Boolean);
  const caption = [lines.join('\n'), hashtags.map((t) => `#${t}`).join(' ')].filter(Boolean).join('\n\n');
  return { caption, hashtags, title: shortTitle(title || opener) };
}

// ---- Weekly goal and streak -------------------------------------------------------------

// Monday 00:00 (local) of the week holding date.
export function weekStart(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

const postedAt = (p) => (p.status === 'posted' && p.postedAt ? new Date(p.postedAt) : null);

// This week's progress toward the goal. posts: [{ status, postedAt }].
export function weekProgress(posts, goal, now = new Date()) {
  const start = weekStart(now);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const done = posts.filter((p) => {
    const t = postedAt(p);
    return t && t >= start && t < end;
  }).length;
  const daysLeft = Math.max(1, Math.ceil((end - now) / 86400000));
  return { done, goal, left: Math.max(0, goal - done), daysLeft, met: done >= goal };
}

// Weeks in a row the goal was met, counting this week only once it's met (so a week in
// progress never breaks the streak).
export function weekStreak(posts, goal, now = new Date()) {
  if (!goal) return 0;
  let streak = weekProgress(posts, goal, now).met ? 1 : 0;
  const d = weekStart(now);
  for (let i = 0; i < 520; i++) {
    d.setDate(d.getDate() - 7);
    if (weekProgress(posts, goal, d).met) streak++;
    else break;
  }
  return streak;
}

// ---- Calendar reminders -----------------------------------------------------------------

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const pad = (n) => String(n).padStart(2, '0');
const icsDate = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const icsEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/**
 * A calendar file with a weekly repeating reminder on the given days at the given time
 * (local time, so it follows the phone's time zone). days: [0..6], 0 = Sunday.
 * Calendars (Google, Apple, Outlook) import it and remind you even when the app is closed.
 */
export function reminderIcs({ days, time = '18:00', title = 'Post today', note = '', url = '', now = new Date(), uid = 'creator-os' }) {
  const [hh, mm] = time.split(':').map(Number);
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (!sorted.length) throw new Error('Pick at least one day.');
  const first = new Date(now);
  first.setHours(hh, mm, 0, 0);
  for (let i = 0; i < 8 && (!sorted.includes(first.getDay()) || first <= now); i++) first.setDate(first.getDate() + 1);
  const end = new Date(first.getTime() + 15 * 60000);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Creator OS//Posting reminders//EN', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}-posting-${sorted.join('')}-${hh}${mm}`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(first)}`,
    `DTEND:${icsDate(end)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${sorted.map((d) => DAY_CODES[d]).join(',')}`,
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape([note, url].filter(Boolean).join('\n'))}`,
    url ? `URL:${url}` : null,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(title)}`, 'TRIGGER:-PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return `${lines.join('\r\n')}\r\n`;
}

// ---- What to post on a day with no time ------------------------------------------------

// Short prompts for days with nothing planned. One per day, the same all day.
export const PROMPTS = [
  'One thing I learned this week, in 20 seconds.',
  'The tool I use every day and why.',
  'A mistake I made, and what I do now instead.',
  'Answer the last question someone asked me.',
  'Behind the scenes: what my desk (or day) looks like right now.',
  'Three quick tips for beginners.',
  'Something I changed my mind about.',
  'The best advice I ever got, and who gave it to me.',
  'What I am working on this week.',
  'A small win from today.',
  'Myth vs. truth in my field.',
  'Before and after: how I used to do it, how I do it now.',
];

export function promptOfTheDay(now = new Date()) {
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  return PROMPTS[day % PROMPTS.length];
}

/**
 * Ranked things to post when short on time, quickest first.
 * input: { posts, assets, projects, ideas, now }. Returns [{ kind, minutes, title, detail, id? }].
 */
export function hardDayPlan({ posts = [], assets = [], projects = [], ideas = [], now = new Date() }) {
  const out = [];
  const ready = posts.filter((p) => p.status === 'ready');
  if (ready.length) {
    out.push({ kind: 'share', minutes: 1, id: ready[0].id, title: `Share “${ready[0].title}”`, detail: `It's made and waiting${ready.length > 1 ? `, with ${ready.length - 1} more on your shelf` : ''}. Tap Share and pick the app.` });
  }
  const used = new Set([...projects.map((p) => p.sourceAssetId), ...posts.map((p) => p.sourceAssetId)].filter(Boolean));
  const recordings = assets
    .filter((a) => a.role === 'source' && a.kind === 'video' && a.blobId && !used.has(a.id))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  for (const a of recordings.slice(0, 2)) {
    out.push({ kind: 'quick', minutes: Math.max(3, Math.round((a.durationSec || 60) / 30) + 2), id: a.id, title: `Turn “${a.title}” into a post`, detail: 'Recorded but never posted. One tap edits it, captions it and makes the video.' });
  }
  const postsFrom = new Map();
  for (const p of posts) if (p.sourceAssetId) postsFrom.set(p.sourceAssetId, (postsFrom.get(p.sourceAssetId) || 0) + 1);
  const long = assets
    .filter((a) => a.role === 'source' && a.kind === 'video' && a.blobId && (a.durationSec || 0) >= 90)
    .map((a) => ({ a, left: Math.floor(a.durationSec / 40) - (postsFrom.get(a.id) || 0) }))
    .filter((x) => x.left >= 2)
    .sort((x, y) => y.left - x.left);
  if (long.length) {
    const { a, left } = long[0];
    out.push({ kind: 'shorts', minutes: 10, id: a.id, title: `Make ${Math.min(5, left)} shorts from “${a.title}”`, detail: `It's ${Math.round(a.durationSec / 60)} min long, enough for several posts. They go on your shelf for the days ahead.` });
  }
  const idea = ideas.filter((i) => !i.usedAt).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (idea) out.push({ kind: 'idea', minutes: 8, id: idea.id, title: `Record your idea: “${shortTitle(idea.text, 50)}”`, detail: 'Read it from the teleprompter, then one tap makes the post.' });
  out.push({ kind: 'prompt', minutes: 5, title: promptOfTheDay(now), detail: 'Nothing planned? Say this to the camera in 20 seconds. Done is better than perfect.' });
  return out;
}
