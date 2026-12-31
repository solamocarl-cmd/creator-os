import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLanguage } from '../js/asr-lang.js';
import { staleTranscript, ASR_V } from '../js/ai-local.js';

// Odds measured with Whisper large turbo on real clips (rounded).
const ENGLISH = { en: 0.98, tl: 0.01, es: 0.003 };
const TAGALOG = { tl: 0.998, en: 0.001, id: 0.001 };
const MIXED = { tl: 0.95, en: 0.05 };
const ENGLISH_START = { en: 0.9, tl: 0.08, es: 0.01 };

test('Filipino-accented English is written in English', () => {
  assert.equal(pickLanguage([ENGLISH]).code, 'en');
  // Chosen "Tagalog / Taglish" but all English: still English, not Tagalog spelling.
  assert.equal(pickLanguage([ENGLISH], 'tagalog').code, 'en');
});

test('Tagalog and Taglish are written with the Tagalog token, which keeps English words', () => {
  assert.equal(pickLanguage([TAGALOG]).code, 'tl');
  assert.equal(pickLanguage([MIXED]).code, 'tl');
  // Mostly English with Tagalog in it: Tagalog, so the Tagalog isn't translated into English.
  assert.equal(pickLanguage([ENGLISH_START]).code, 'tl');
  // A long video that starts in English and turns Taglish later.
  assert.equal(pickLanguage([ENGLISH, ENGLISH, MIXED]).code, 'tl');
});

test('other languages and no reading', () => {
  assert.equal(pickLanguage([{ es: 0.9, en: 0.05 }]).code, 'es');
  assert.equal(pickLanguage([], 'tagalog').code, 'tl');
  assert.equal(pickLanguage([]).code, null);
});

test('old transcripts are heard again unless someone fixed them', () => {
  const w = [{ w: 'hi', s: 0, e: 0.3 }];
  assert.equal(staleTranscript({ words: w }), true);
  assert.equal(staleTranscript({ words: w, asrV: ASR_V }), false);
  assert.equal(staleTranscript({ words: w, checked: { by: 'claude' } }), false);
  assert.equal(staleTranscript({ words: [] }), false);
  assert.equal(staleTranscript(null), false);
});
