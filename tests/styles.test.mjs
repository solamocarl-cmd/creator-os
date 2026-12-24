// The editing style library (edit-styles.js) and how the review judges an edit by a style.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDIT_STYLES, STYLE_GROUPS, styleById, styleDoes, styleLook, matchStyles, punchTimes } from '../js/edit-styles.js';
import { reviewEdit, applyFix, spokenWords } from '../js/review.js';
import { CAPTION_STYLES } from '../js/look.js';
import { MOODS } from '../js/soundtrack.js';
import { PICTURE_RANGE } from '../js/picture.js';
import { newTimeline, getTrack, clipEnd, checkTimeline } from '../js/timeline.js';

const R = { num: 30, den: 1 };
const project = { id: 'p1', title: 'Leg day', rate: R, aspect: '9:16', goal: { id: 'teach', action: 'Follow for more' } };
const assets = new Map([['a1', { id: 'a1', title: 'take', rate: R, durationSec: 20, blobId: 'b1', role: 'source', width: 1080, height: 1920 }]]);
// Talking from 0.1 s to about 13 s, a sentence every 6 words, one 1.0 s pause.
const text = 'Most people ruin leg day fast. They never squat deep enough. Here is the fix today. Go deep and slow now. Keep your chest up high. Push through your heels hard. Breathe out at the top.';
let t = 0.1;
const words = text.split(' ').map((w, i) => {
  const o = { w, s: +t.toFixed(2), e: +(t + 0.25).toFixed(2) };
  t += 0.33 + (i === 17 ? 1.0 : 0);
  return o;
});
const transcripts = new Map([['a1', words]]);
const lastSec = words.at(-1).e;
const timeline = () => {
  const tl = newTimeline('p1');
  const n = Math.round((lastSec + 0.3) * 30);
  getTrack(tl, 'main').clips.push({ id: 'm1', title: 'Take', assetId: 'a1', srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
  return tl;
};

test('the library: 15 styles in 3 groups, every recipe uses what the app has', () => {
  assert.equal(EDIT_STYLES.length, 15);
  assert.equal(new Set(EDIT_STYLES.map((s) => s.id)).size, 15);
  for (const [g] of STYLE_GROUPS) assert.equal(EDIT_STYLES.filter((s) => s.group === g).length, 5);
  const styles = CAPTION_STYLES.map(([id]) => id);
  const moods = MOODS.map((m) => m.id);
  for (const s of EDIT_STYLES) {
    const r = s.recipe;
    assert.ok(styles.includes(r.look.captionStyle), `${s.id} caption style`);
    assert.ok(moods.includes(r.mood), `${s.id} mood`);
    for (const [k, [lo, hi]] of Object.entries(PICTURE_RANGE)) assert.ok(r.look.picture[k] >= lo && r.look.picture[k] <= hi, `${s.id} ${k}`);
    assert.ok(r.look.captionSize >= 0.7 && r.look.captionSize <= 1.4);
    assert.ok(r.maxShotSec > 0 && (r.punchSec === null || r.punchSec <= r.maxShotSec));
    assert.ok(s.yours.length && s.what && styleDoes(s).length >= 4, `${s.id} says what it does and what's yours`);
    assert.equal(styleLook(s).editStyle, s.id);
  }
  assert.match(styleDoes(styleById('fast-retention')).join(' | '), /Cuts every breath.*Punches in about every 2.5 s/);
  assert.match(styleDoes(styleById('silent-vlog')).join(' | '), /Keeps your pauses/);
});

test('a measured reference is matched to the closest styles', () => {
  const fast = matchStyles({ avgShotSec: 1.6, medianShotSec: 1.4, activeRatio: 0.95 });
  assert.equal(fast[0].style.id, 'fast-retention');
  assert.ok(fast[0].score > 90 && /1\.5 s/.test(fast[0].why), fast[0].why);
  const quiet = matchStyles({ avgShotSec: 3, medianShotSec: 2.6, activeRatio: 0.2 });
  assert.ok(['silent-vlog', 'retro-film'].includes(quiet[0].style.id), quiet[0].style.id);
  const amv = matchStyles({ avgShotSec: 0.5, medianShotSec: 0.4, activeRatio: 0.6 });
  assert.equal(amv[0].style.id, 'amv');
  assert.deepEqual(matchStyles(null), []);
});

test('punch-ins land between words, about as often as asked', () => {
  const at = punchTimes(words, lastSec, 2.5);
  assert.ok(at.length >= 4, `${at.length}`);
  for (const a of at) assert.ok(!words.some((w) => w.s < a && w.e > a), `${a} is mid-word`);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] > 1.4 && at[i] - at[i - 1] < 3.8, `${at[i - 1]} → ${at[i]}`);
  assert.deepEqual(punchTimes(words, 3, 2.5), []);
});

test('Fast-paced: the review asks for its pace, and applying the style gets there in one step', () => {
  const look = { editStyle: 'fast-retention' };
  const rep = reviewEdit({ timeline: timeline(), project, assets, transcripts, look });
  const ids = rep.notes.map((n) => n.id);
  assert.ok(ids.includes('style-pace') && ids.includes('style-look') && ids.includes('pauses'), ids.join(', '));
  assert.ok(!ids.some((id) => id.startsWith('long-')), 'no separate long-shot notes when a style sets the pace');
  assert.equal(rep.style.id, 'fast-retention');
  assert.ok(rep.style.fixes.some((f) => f.kind === 'punches') && rep.style.fixes.some((f) => f.kind === 'look'));
  // A 0.45 s gap is a pause for this style (0.3 s), not for the default (0.6 s).
  const res = applyFix(rep.style.fixes, { timeline: timeline(), project, assets, transcripts });
  const main = getTrack(res.timeline, 'main').clips;
  assert.ok(main.length >= 5, `${main.length} shots`);
  assert.equal(res.lookPatch.captionStyle, 'bold');
  assert.equal(res.lookPatch.editStyle, 'fast-retention');
  assert.ok(main.some((c) => c.zoom === 1.14));
  assert.equal(checkTimeline(res.timeline, project, assets, { transcripts }).filter((i) => i.severity === 'error').length, 0);
  // No word was cut: everything said is still heard.
  assert.equal(spokenWords(res.timeline, R, assets, transcripts).length, words.length);
  const after = reviewEdit({ timeline: res.timeline, project, assets, transcripts, look: { ...look, ...res.lookPatch } });
  const ids2 = after.notes.filter((n) => n.level !== 'good').map((n) => n.id);
  assert.ok(!ids2.includes('style-pace') && !ids2.includes('style-look') && !ids2.includes('pauses'), ids2.join(', '));
  assert.ok(after.notes.some((n) => n.id === 'style-look' && n.level === 'good'));
  const longest = Math.max(...main.map((c) => c.duration)) / 30;
  assert.ok(longest <= 3.4, `longest shot ${longest} s`);
});

test('Silent vlog: pauses stay and no captions are asked for', () => {
  const rep = reviewEdit({ timeline: timeline(), project, assets, transcripts, look: { editStyle: 'silent-vlog' } });
  const ids = rep.notes.map((n) => n.id);
  assert.ok(!ids.includes('pauses') && !ids.includes('no-captions'), ids.join(', '));
  assert.ok(ids.includes('pauses-kept') && ids.includes('few-words'));
  assert.equal(rep.notes.find((n) => n.id === 'no-music')?.fix.mood, 'gentle');
});

test('a style keeps your own brand captions', () => {
  const s = styleById('fast-retention');
  assert.equal(styleLook(s, { captionStyle: 'fitness' }).captionStyle, 'fitness');
  assert.equal(styleLook(s, { captionStyle: 'boxed' }).captionStyle, 'bold');
  const rep = reviewEdit({ timeline: timeline(), project, assets, transcripts, look: { ...styleLook(s, { captionStyle: 'fitness' }) } });
  assert.equal(rep.notes.find((n) => n.id === 'style-look').level, 'good');
});

test('switching styles replaces the caption face the last style brought', () => {
  const fromRamp = styleLook(styleById('speed-ramp'));
  assert.equal(styleLook(styleById('fast-retention'), fromRamp).captionStyle, 'bold');
});
