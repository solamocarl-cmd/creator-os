// The One word caption style (look.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { oneWord, frameKey, motion, CAPTION_STYLES } from '../js/look.js';

const it = { role: 'caption', text: 'three sets of ten', dur: 2, words: [{ w: 'three', a: 0.1, b: 0.3, k: 1 }, { w: 'sets', a: 0.4, b: 0.6 }, { w: 'of', a: 0.7, b: 0.8 }, { w: 'ten', a: 0.9, b: 1.1 }] };

test('One word shows the word being said, popping in', () => {
  assert.ok(CAPTION_STYLES.some(([id]) => id === 'word'));
  assert.equal(oneWord(it, 0).w, 'three');
  assert.equal(oneWord(it, 0.45).w, 'sets');
  assert.ok(oneWord(it, 0.45).pop < 0.5 && oneWord(it, 0.7).w === 'of');
  assert.equal(oneWord(it, 1.5).w, 'ten');
  assert.equal(oneWord({ ...it, words: null }, 1.9).w, 'ten', 'untimed: spread over the caption');
  assert.equal(motion('caption', 'word', 1, 2).scale, 1);
});

test('One word: each word and its pop is a different picture, a held word is one', () => {
  const look = { captionStyle: 'word', accent: '#FFD21F', emojis: false, keyWords: true };
  const at = (t) => frameKey([{ ...it, t }], look);
  assert.notEqual(at(0.42), at(0.62), 'the next word');
  assert.notEqual(at(0.41), at(0.47), 'the pop');
  assert.equal(at(0.62), at(0.66), 'the word held after its pop');
});
