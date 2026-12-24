// Revisions (revisions.js) and safe zones (safe-zones.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRevision, revisionsInstruction } from '../js/revisions.js';
import { coverage, zonesFor, safeFix, describeHits, sampleFrames } from '../js/safe-zones.js';
import { newTimeline, getTrack } from '../js/timeline.js';

test('the app understands the common revisions, in English and Tagalog', () => {
  const cut = parseRevision({ note: 'cut this part', fromSec: 2, toSec: 3.5 });
  assert.deepEqual(cut.fixes, [{ kind: 'cut-range', fromSec: 2, toSec: 3.5 }]);
  assert.match(cut.label, /Cut 0:02\.00–0:03\.50/);
  assert.equal(parseRevision({ note: 'tanggalin mo to', fromSec: 2, toSec: 3 }).fixes[0].kind, 'cut-range');
  assert.ok(parseRevision({ note: 'cut this', fromSec: 2, toSec: 2 }).needsRange, 'a cut needs a stretch');
  assert.equal(parseRevision({ note: 'zoom in here', fromSec: 4.2 }).fixes[0].kind, 'split-punch');
  const caps = parseRevision({ note: 'captions bigger and higher', fromSec: 0 }, { look: { captionSize: 1, captionY: 0 } });
  assert.deepEqual(caps.fixes.map((f) => f.patch), [{ captionSize: 1.15 }, { captionY: -0.08 }]);
  assert.equal(parseRevision({ note: 'palakihin ang captions', fromSec: 0 }).fixes[0].patch.captionSize, 1.15);
  assert.equal(parseRevision({ note: 'make it warmer', fromSec: 0 }).fixes[0].patch.picture.warmth, 0.5);
  assert.equal(parseRevision({ note: 'title: "Stop ruining leg day"', fromSec: 0 }).fixes[0].text, 'Stop ruining leg day');
  assert.deepEqual(parseRevision({ note: 'music quieter', fromSec: 0 }, { musicClipIds: ['m'] }).fixes[0], { kind: 'volume', clipIds: ['m'], value: 0.6 });
  const pauses = [{ clipId: 'c', fromSrc: 5, toSrc: 6, at: 5.1 }, { clipId: 'c', fromSrc: 9, toSrc: 10, at: 9.2 }];
  const p = parseRevision({ note: 'remove the dead air', fromSec: 4, toSec: 6 }, { pauses });
  assert.equal(p.fixes.length, 1);
  assert.equal(p.fixes[0].items.length, 1, 'only the pause inside the marked stretch');
  const odd = parseRevision({ note: 'make the intro feel more like a movie trailer', fromSec: 0, toSec: 3 });
  assert.ok(odd.needsClaude && !odd.fixes.length);
  assert.match(revisionsInstruction([{ note: 'x', fromSec: 1, toSec: 2 }, { note: 'y', fromSec: 3 }]), /1\. from 1\.00 s to 2\.00 s.*: x\n2\. at 3\.00 s/);
});

test('safe zones: coverage counts graphics under each zone; the fix moves captions clear', () => {
  const W = 20;
  const H = 40;
  const data = new Uint8ClampedArray(W * H * 4);
  // Paint the bottom right corner (inside the buttons and description zones).
  for (let y = 30; y < 40; y++) for (let x = 18; x < 20; x++) data[(y * W + x) * 4 + 3] = 255;
  const cov = coverage(data, W, H, zonesFor('tiktok'));
  assert.equal(cov.find((c) => c.zone.id === 'top').pixels, 0);
  assert.ok(cov.find((c) => c.zone.id === 'buttons').pixels > 0 && cov.find((c) => c.zone.id === 'description').pixels > 0);
  const z = zonesFor('tiktok');
  const hits = [{ what: 'caption', zone: z[1], sec: 2 }, { what: 'caption', zone: z[2], sec: 3 }];
  const fix = safeFix(hits, { captionSize: 1, captionY: 0 });
  assert.deepEqual(fix.patch, { captionY: -0.08, captionSize: 0.95 });
  assert.deepEqual(safeFix(hits, { captionSize: 1.4 }).patch.captionSize, 1, 'from big captions straight to a size that clears the buttons');
  assert.ok(0.5 + 0.36 * 1 <= 0.86, 'narrow enough to clear the buttons');
  assert.match(describeHits(hits, 'TikTok'), /1 caption under the buttons \(from 0:02\.00\); 1 caption under the description/);
  assert.match(describeHits([], 'TikTok'), /Nothing sits under TikTok/);
  const tl = newTimeline('p');
  getTrack(tl, 'main').clips.push({ id: 'm', start: 0, duration: 300 });
  getTrack(tl, 'captions').clips.push({ id: 'c', text: 'hi', start: 30, duration: 60 });
  assert.deepEqual(sampleFrames(tl), [5, 78]);
});
