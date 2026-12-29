import test from 'node:test';
import assert from 'node:assert/strict';
import { pausesFromWords, sentences, sentenceAt, nearestGap, phrases, captionsFromTranscripts, alignToSilences, transcriptMatches } from '../js/words.js';
import { generateSuggestions, suggestionsToTimeline } from '../js/blueprint.js';

// Whisper output for tests/e2e/fixtures/speech.mp4 (abridged), as produced in the browser.
const W = [
  ['Hi,', 0.34, 0.62], ['welcome', 0.94, 1.28], ['back', 1.28, 1.54], ['to', 1.54, 1.7], ['the', 1.7, 2.0], ['channel.', 2.06, 3.32],
  ['Today', 3.9, 4.1], ["I'm", 4.1, 4.56], ['walking', 4.56, 4.9], ['through', 4.9, 5.08], ['the', 5.08, 5.36], ['city', 5.36, 5.58], ['at', 5.58, 5.94], ['night.', 5.94, 6.0],
  ['The', 7.3, 7.56], ['lights', 7.56, 7.9], ['downtown', 7.9, 8.16], ['are', 8.16, 8.4], ['incredible.', 8.4, 9.52],
  ['This', 9.7, 9.82], ['is', 9.82, 10.0], ['the', 10.02, 10.32], ['best', 10.32, 10.54], ['view', 10.54, 10.74], ['of', 10.74, 10.88], ['the', 10.88, 11.18], ['skyline.', 11.18, 12.12],
  ['If', 12.5, 12.62], ['you', 12.62, 12.86], ['like', 12.86, 13.2], ['this', 13.2, 13.68], ['video,', 13.68, 13.94], ['subscribe', 14.34, 14.8], ['for', 14.8, 15.08], ['more', 15.08, 15.42], ['city', 15.42, 15.84], ['walks.', 15.84, 16.0],
].map(([w, s, e]) => ({ w, s, e }));
const SILENCES = [[2.08, 3.63], [5.93, 7.14], [11.46, 12.36], [15.99, 16.9]];

test('sentences and the sentence around a moment', () => {
  const s = sentences(W);
  assert.equal(s.length, 5);
  assert.equal(s[0].text, 'Hi, welcome back to the channel.');
  assert.equal(sentenceAt(W, 8).text, 'The lights downtown are incredible.');
});

test('pauses between words', () => {
  const p = pausesFromWords(W, 16.9, 0.3);
  assert.ok(p.some(([a, b]) => a === 6.0 && b === 7.3));
  assert.deepEqual(p[0], [0, 0.34]);
});

test('aligning to measured silences pulls words out of pauses', () => {
  const a = alignToSilences(W, SILENCES);
  const channel = a.find((x) => x.w === 'channel.');
  assert.ok(channel.e <= 2.08 && channel.e - channel.s >= 0.08, JSON.stringify(channel));
  assert.ok(a.find((x) => x.w === 'Today').s >= 3.63);
  for (const [x, y] of SILENCES) for (const w of a) assert.ok(w.e <= x + 1e-9 || w.s >= y - 1e-9, `${w.w} ${w.s}-${w.e} in ${x}-${y}`);
});

test('cuts snap to the nearest word gap', () => {
  assert.equal(nearestGap(W, 10.4, 9, 12), (10.32 + 10.32) / 2);
  assert.equal(nearestGap(W, 4.0, 3, 5), 4.1);
});

test('caption phrases', () => {
  const p = phrases(W);
  // Four words at most, or five when the fourth needs the next ("…are incredible.", "20 dollars").
  assert.ok(p.every((x) => x.text.split(' ').length <= 5));
  assert.equal(p[0].text, 'Hi,');
  assert.ok(p.some((x) => x.text === 'The lights downtown are incredible.'));
  assert.ok(!p.some((x) => /\b(the|a|are|of)$/i.test(x.text)), p.map((x) => x.text).join(' / '));
});

test('transcript search', () => {
  assert.equal(transcriptMatches(W, 'skyline')[0].text, 'This is the best view of the skyline.');
});

const R = { num: 30000, den: 1001 };
const project = { id: 'p', rate: R, aspect: '9:16' };
const source = { id: 's', title: 'Talk', durationSec: 16.9, rate: R };

test('blueprint with a transcript: sentence hook, word cuts, captions', () => {
  const words = alignToSilences(W, SILENCES);
  const { suggestions, summary } = generateSuggestions({
    project, source, transcript: words,
    sourceMeasures: { hasAudio: true, silences: SILENCES, loudest: { start: 7.6, end: 10.6 } },
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: false }, direction: 'dna', brief: '',
  });
  assert.equal(summary.transcribed, true);
  assert.equal(summary.hook.text, 'The lights downtown are incredible.');
  const hook = suggestions.find((s) => s.title === 'Hook');
  assert.match(hook.rationale, /loudest sentence/);
  const cap = suggestions.find((s) => s.action === 'captions');
  assert.ok(cap);
  for (const s of suggestions) s.status = 'approved';
  const assets = new Map([['s', source]]);
  const tl = suggestionsToTimeline('p', suggestions, null, { captions: { projectRate: R, assets, transcripts: new Map([['s', words]]) } });
  // (Icons and big words sit on the captions track too; the captions stay under them.)
  const caps = tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => c.role !== 'icon' && c.role !== 'big');
  assert.ok(caps.length >= 8, `captions ${caps.length}`);
  assert.equal(caps[0].text, 'The lights downtown are incredible.');
  // A little air (about 0.12 s) is kept before the first word so it is not clipped.
  assert.ok(caps[0].start <= 6, `first caption at frame ${caps[0].start}`);
  // Captions never overlap each other.
  for (let i = 1; i < caps.length; i++) assert.ok(caps[i].start >= caps[i - 1].start + caps[i - 1].duration);
  // No main cut lands inside a word.
  const main = tl.tracks.find((t) => t.id === 'main').clips;
  for (const c of main) {
    const inSec = (c.srcIn * R.den) / R.num;
    assert.ok(!words.some((w) => inSec > w.s + 0.05 && inSec < w.e - 0.05), `cut at ${inSec} inside a word`);
  }
});

test('captions skip hand-made captions and stay inside their clip', () => {
  const tl = { tracks: [
    { id: 'main', clips: [{ id: 'a', assetId: 's', srcIn: 0, srcOut: 180, start: 0, duration: 180 }] },
    { id: 'broll', clips: [] },
    { id: 'captions', clips: [{ id: 'title', text: 'Title', start: 0, duration: 60 }] },
    { id: 'audio', clips: [] },
  ] };
  const caps = captionsFromTranscripts(tl, R, new Map([['s', source]]), new Map([['s', W]]));
  assert.ok(caps.every((c) => c.start >= 60 && c.start + c.duration <= 180));
});

test('the words said under the headline keep their captions (the headline sits at the top)', () => {
  const tl = { tracks: [
    { id: 'main', clips: [{ id: 'a', assetId: 's', srcIn: 0, srcOut: 180, start: 0, duration: 180 }] },
    { id: 'broll', clips: [] },
    { id: 'captions', clips: [{ id: 'title', role: 'title', text: 'Best view in town', start: 0, duration: 90 }] },
    { id: 'audio', clips: [] },
  ] };
  const caps = captionsFromTranscripts(tl, R, new Map([['s', source]]), new Map([['s', W]]));
  assert.ok(caps.some((c) => c.start < 60), 'captions while the headline shows');
});

test('blueprint follows Claude: hook, cut sentences and title, each explained', () => {
  const words = alignToSilences(W, SILENCES);
  const { suggestions, summary } = generateSuggestions({
    project, source, transcript: words,
    sourceMeasures: { hasAudio: true, silences: SILENCES, loudest: null },
    dna: { targetLengthSec: 60, brollEverySec: 0, titleCard: true }, direction: 'dna', brief: 'ignored',
    aiHook: { start: 9.7, end: 12.12, text: 'This is the best view of the skyline.', why: 'Shows the payoff first.' },
    aiCuts: [{ start: 0.34, end: 2.08, text: 'Hi, welcome back to the channel.', why: 'Generic greeting.' }],
    aiTitle: 'Best skyline view in town',
  });
  assert.equal(summary.hook.ai, true);
  assert.match(suggestions.find((s) => s.title === 'Hook').rationale, /Claude picked/);
  assert.equal(suggestions.find((s) => s.title === 'Title card').text, 'Best skyline view in town');
  assert.ok(suggestions.some((s) => /Claude cut 1 sentence/.test(s.title)));
  const shots = suggestions.filter((s) => s.track === 'main');
  const R2 = R.num / R.den;
  for (const s of shots) assert.ok(s.srcIn / R2 >= 2.0 || s.title === 'Hook', `shot ${s.title} starts at ${s.srcIn / R2}`);
});

test('cleanWords joins Tagalog hyphen pieces and stray punctuation to their word', async () => {
  const { cleanWords } = await import('../js/words.js');
  const w = cleanWords([{ w: 'i', s: 1, e: 1.1 }, { w: '-capit', s: 1.1, e: 1.4 }, { w: 'pa', s: 1.5, e: 1.6 }, { w: ',', s: 1.6, e: 1.62 }, { w: 'mag', s: 2, e: 2.1 }, { w: '-edit', s: 2.1, e: 2.4 }, { w: '-', s: 3, e: 3.1 }]);
  assert.deepEqual(w.map((x) => x.w), ['i-capit', 'pa,', 'mag-edit', '-']);
  assert.equal(w[0].e, 1.4);
  // Far apart, a dash stays its own.
  assert.deepEqual(cleanWords([{ w: 'go', s: 0, e: 0.2 }, { w: '-now', s: 1.5, e: 1.8 }]).map((x) => x.w), ['go', '-now']);
});
