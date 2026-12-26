import test from 'node:test';
import assert from 'node:assert/strict';
import { pickSegments, hookScore, localCaption, keywords, weekProgress, weekStreak, weekStart, reminderIcs, hardDayPlan, formatDna, promptOfTheDay, shortTitle } from '../js/posts.js';
import { generateSuggestions } from '../js/blueprint.js';

// Words from timed sentences, evenly spaced.
function talk(lines) {
  const out = [];
  for (const [text, s, e] of lines) {
    const ws = text.split(' ');
    const d = (e - s) / ws.length;
    ws.forEach((w, i) => out.push({ w, s: +(s + i * d).toFixed(2), e: +(s + (i + 1) * d - 0.05).toFixed(2) }));
  }
  return out;
}

test('hookScore prefers questions, numbers and "you" over filler openings', () => {
  assert.ok(hookScore('Why do your videos stop getting views?') > hookScore('So yeah, anyway, that was it.'));
  assert.ok(hookScore('Three mistakes beginners make with lighting.') > hookScore('And then we went home.'));
});

test('pickSegments: whole sentences, no overlap, no retakes, strongest openers, in order', () => {
  const lines = [];
  let t = 0;
  const say = (text, len) => {
    lines.push([text, t, t + len]);
    t += len + 0.4;
  };
  // Part 1 (weak opener), part 2 (strong), part 3 (strong), part 4 (weak), each ~40 s.
  say('So um I was thinking about stuff today.', 4);
  for (let i = 0; i < 9; i++) say(`This is filler sentence number ${i} about my morning.`, 4);
  say('Why do your videos stop getting views after a week?', 4);
  for (let i = 0; i < 9; i++) say(`Here is detail ${i} on the way the algorithm tests a post.`, 4);
  say('Three mistakes you make with lighting every single day.', 4);
  for (let i = 0; i < 9; i++) say(`Light point ${i} explains the window and the lamp.`, 4);
  say('And then yeah we went home after that.', 4);
  for (let i = 0; i < 9; i++) say(`Ending sentence ${i} wraps the day up.`, 4);
  const words = talk(lines);
  const segs = pickSegments(words, { count: 2, targetSec: 40 });
  assert.equal(segs.length, 2);
  assert.match(segs[0].firstLine, /^Why do your videos/);
  assert.match(segs[1].firstLine, /^Three mistakes/);
  assert.ok(segs[0].end <= segs[1].start, 'no overlap');
  for (const s of segs) assert.ok(s.end - s.start >= 30 && s.end - s.start <= 60, `${s.start}–${s.end}`);
  // A retake range is left out of every part.
  const skip = [{ start: segs[0].start, end: segs[0].start + 4 }];
  const again = pickSegments(words, { count: 4, targetSec: 40, skip });
  assert.ok(again.every((s) => s.start >= skip[0].end || s.end <= skip[0].start));
});

test('a blueprint for a range only uses that part of the recording', () => {
  const R = { num: 30, den: 1 };
  const words = talk([
    ['Hello there this is the start.', 0.5, 3],
    ['Why do your videos stop getting views?', 20.5, 23.5],
    ['Because the first second is boring.', 24, 27],
    ['Fix the first second and they grow.', 27.5, 31],
    ['Okay bye now everyone.', 50, 52],
  ]);
  const { suggestions, summary } = generateSuggestions({
    project: { id: 'p', rate: R, aspect: '9:16' }, source: { id: 's', title: 'Long', durationSec: 60, rate: R }, transcript: words,
    sourceMeasures: { hasAudio: true, silences: [], loudest: { start: 50, end: 52 } },
    dna: { targetLengthSec: 30, brollEverySec: 0, titleCard: false, hookStrategy: 'loudest' }, direction: 'dna', brief: '', range: { start: 20.4, end: 31.2 },
  });
  const shots = suggestions.filter((s) => s.track === 'main');
  assert.ok(shots.length >= 1);
  for (const s of shots) {
    assert.ok(s.srcIn / 30 >= 20.3 && s.srcOut / 30 <= 31.3, `shot ${s.srcIn / 30}–${s.srcOut / 30} outside the range`);
  }
  assert.ok(!suggestions.some((s) => s.title === 'Hook'), 'the loudest moment outside the range is not used as a hook');
  assert.deepEqual(summary.range, { start: 20.4, end: 31.2 });
});

test('localCaption: opening line, a teaser and hashtags from what was said plus your usual ones', () => {
  const text = 'So yeah. Why does your lighting look flat? Move the lamp to the side of your face. Side lighting gives shape. Lighting is cheap to fix.';
  const c = localCaption({ text, title: 'Lighting', usualTags: ['#creator', 'lighting'] });
  assert.match(c.caption.split('\n')[0], /^Why does your lighting look flat\?/);
  assert.ok(c.hashtags.includes('lighting') && c.hashtags.includes('creator'));
  assert.equal(c.hashtags.filter((t) => t.toLowerCase() === 'lighting').length, 1, 'no duplicate tags');
  assert.match(c.caption, /#lighting/);
  assert.deepEqual(keywords('the the camera camera camera lens lens about'), ['camera', 'lens'].filter((w) => w.length >= 5));
  assert.equal(shortTitle('so this is a really long opening line that keeps going and going forever and ever', 30).length <= 30, true);
});

test('weekly goal and streak count posted videos, Monday to Sunday', () => {
  const now = new Date(2026, 11, 9, 12); // Wednesday 9 Dec 2026
  assert.equal(weekStart(now).getDay(), 1);
  const post = (y, m, d) => ({ status: 'posted', postedAt: new Date(y, m, d, 10).toISOString() });
  const posts = [post(2026, 11, 7), post(2026, 11, 8), // this week: Mon, Tue
    post(2026, 10, 30), post(2026, 11, 2), post(2026, 11, 4), // last week: 3
    post(2026, 10, 24), post(2026, 10, 26), // week before: 2
    { status: 'ready', createdAt: now.toISOString() }];
  const wp = weekProgress(posts, 3, now);
  assert.deepEqual([wp.done, wp.left, wp.daysLeft, wp.met], [2, 1, 5, false]);
  assert.equal(weekStreak(posts, 3, now), 1, 'last week met, this week still in progress');
  assert.equal(weekStreak(posts, 2, now), 3, 'this week counts once it is met');
});

test('reminderIcs: a weekly repeating event on the chosen days at local time', () => {
  const ics = reminderIcs({ days: [1, 3, 5], time: '18:30', title: 'Post today', now: new Date(2026, 11, 9, 19, 0) });
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR/);
  assert.match(ics, /DTSTART:20261211T183000/, 'next one is Friday, since Wednesday 18:30 has passed');
  assert.match(ics, /BEGIN:VALARM/);
  assert.ok(ics.includes('\r\n'));
});

test('hardDayPlan: ready posts first, then unused recordings, shorts from long ones, ideas, a prompt', () => {
  const plan = hardDayPlan({
    posts: [{ id: 'p1', status: 'ready', title: 'Lighting tip', sourceAssetId: 'a3' }],
    assets: [
      { id: 'a1', role: 'source', kind: 'video', blobId: 'b', title: 'Unused talk', durationSec: 40, createdAt: '2026-12-01' },
      { id: 'a2', role: 'source', kind: 'video', blobId: 'b', title: 'Used talk', durationSec: 40, createdAt: '2026-12-02' },
      { id: 'a3', role: 'source', kind: 'video', blobId: 'b', title: 'Podcast', durationSec: 600, createdAt: '2026-11-01' },
    ],
    projects: [{ sourceAssetId: 'a2' }],
    ideas: [{ id: 'i1', text: 'Why I stopped using presets', createdAt: '2026-12-03' }],
  });
  assert.deepEqual(plan.map((x) => x.kind), ['share', 'quick', 'shorts', 'idea', 'prompt']);
  assert.equal(plan[1].id, 'a1');
  assert.match(plan[2].title, /Make 5 shorts from “Podcast”/);
  assert.ok(PROMPT_OK(plan[4].title));
});
const PROMPT_OK = (t) => typeof t === 'string' && t.length > 10;

test('formatDna: a format at a chosen length', () => {
  assert.deepEqual(formatDna('tip', 15).targetLengthSec, 15);
  assert.equal(formatDna('tidy').punchIns, false);
  assert.equal(typeof promptOfTheDay(new Date(2026, 0, 5)), 'string');
});

test('Tagalog and Taglish openers: a question or a strong word scores, a filler start does not', () => {
  assert.ok(hookScore('Bakit hindi ka pumapayat kahit nagda-diet ka?') > hookScore('Ano, tapos pumunta ako sa gym kanina'));
  assert.ok(hookScore('Ito ang pinakamalaking mali sa leg day') > hookScore('Kasi yung ano, nag-workout ako'));
  assert.ok(hookScore('Tatlong sikreto para lumakas') >= 2);
});
