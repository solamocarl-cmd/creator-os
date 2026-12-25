import test from 'node:test';
import assert from 'node:assert/strict';
import { headlinePhrase, headlineOptions } from '../js/headlines.js';

test('a headline is a whole phrase: never cut off, never ending on a small word', () => {
  assert.equal(headlinePhrase('So this is a video editor, I don’t know if you can copy it'), 'This is a video editor');
  assert.equal(headlinePhrase('Madali lang intindi ng user interface, almost click and drag lang lahat.'), 'Madali lang intindi ng user interface');
  // Long with no comma: cut back to a strong word, not "the" / "ng".
  const h = headlinePhrase('Three mistakes that people make at the gym every single day of the week');
  assert.ok(h && !/\b(the|at|of)$/i.test(h) && h.split(' ').length <= 8, h);
  assert.equal(headlinePhrase('um'), null);
  assert.ok(!/…/.test(headlinePhrase('This is the longest sentence anyone has ever said about squats and lunges and more')));
});

test('three headlines, the hooks first, in the language you speak', () => {
  const said = [
    'Okay so today we are at the gym.',
    'Huwag mong gawin itong tatlong mali sa squat.',
    'You are losing gains every day.',
    'Here is the fix.',
  ];
  const opts = headlineOptions(said);
  assert.equal(opts.length, 3);
  assert.match(opts[0].text, /^Huwag mong gawin itong tatlong mali|^You are losing gains every day/);
  assert.ok(opts.every((o) => o.text && o.why && !/…$/.test(o.text)));
  // Different from each other.
  assert.equal(new Set(opts.map((o) => o.text.toLowerCase())).size, 3);
  assert.deepEqual(headlineOptions([]), []);
  // Sentences as words.js gives them; a greeting is never the headline; one sentence only.
  const objs = headlineOptions([{ text: 'Hi, welcome back to the channel.' }, { text: 'Today I am walking downtown.' }, { text: 'This is the best view on the skyline.' }]);
  assert.equal(objs[0].text, 'This is the best view on the skyline');
  assert.ok(objs.every((o) => typeof o.text === 'string' && !/object/.test(o.text)));
  assert.equal(objs[objs.length - 1].text, 'Welcome back to the channel');
  assert.equal(headlinePhrase('Welcome back to the channel. Today I’m…'), 'Welcome back to the channel');
});
