// Shots aimed at the person and the slow push-in: the same maths in the app and the worker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aimFraming, pushScale, pushRect, shotFraming, placeRect, FOCUS_AT } from '../js/time.js';
import { focusFrom, focusTimes } from '../js/face.js';

test('a landscape shot in a vertical frame is aimed at the face, as far as the picture reaches', () => {
  // A 1920x1080 picture filling a 1080x1920 frame: 3413 px wide, so it can pan across.
  const f = aimFraming(1920, 1080, 1080, 1920, { fit: 'fill' }, { x: 0.3, y: 0.5 });
  const r = placeRect(1920, 1080, 1080, 1920, f);
  assert.ok(Math.abs(r.x + 0.3 * r.w - FOCUS_AT.x * 1080) < 2, `face at ${r.x + 0.3 * r.w}`);
  // A face at the very edge: the pan stops at the edge (no black).
  const edge = aimFraming(1920, 1080, 1080, 1920, { fit: 'fill' }, { x: 0.02, y: 0.5 });
  assert.equal(edge.panX, -1);
  // A pan you set yourself is kept; fit (bars) isn't panned.
  assert.equal(aimFraming(1920, 1080, 1080, 1920, { fit: 'fill', panX: 0.4 }, { x: 0.3, y: 0.5 }).panX, 0.4);
  assert.equal(aimFraming(1920, 1080, 1080, 1920, { fit: 'fit' }, { x: 0.3, y: 0.5 }).panX, 0);
  // A vertical picture in a vertical frame only moves on a close shot.
  assert.equal(aimFraming(1080, 1920, 1080, 1920, { fit: 'fill' }, { x: 0.35, y: 0.3 }).panX, 0);
  const close = aimFraming(1080, 1920, 1080, 1920, { fit: 'fill', zoom: 1.2 }, { x: 0.35, y: 0.3 });
  assert.ok(close.panX < 0 && close.panY < 0, JSON.stringify(close));
});

test('the push-in eases from 1 to 1 + push and keeps the face where it is', () => {
  assert.equal(pushScale(0.05, 0), 1);
  assert.equal(pushScale(0.05, 1), 1.05);
  assert.ok(pushScale(0.05, 0.1) < 1.005 && Math.abs(pushScale(0.05, 0.5) - 1.025) < 1e-9);
  const r = { x: 0, y: 0, w: 1080, h: 1920 };
  const p = { x: 400, y: 700 };
  const out = pushRect(r, 1.05, p);
  // The point stays put; the picture still covers the frame.
  const fx = (p.x - r.x) / r.w;
  assert.ok(Math.abs(out.x + fx * out.w - p.x) < 1e-9);
  assert.ok(out.x <= 0 && out.y <= 0 && out.x + out.w >= 1080 && out.y + out.h >= 1920);
  assert.deepEqual(pushRect(r, 1, p), r);
});

test('shot framing: aimed, with the push toward the face; none on fit', () => {
  const asset = { width: 1080, height: 1920, focus: { x: 0.4, y: 0.35 } };
  const s = shotFraming('fill', { zoom: 1.2, push: 0.05 }, asset, 1080, 1920);
  assert.equal(s.push, 0.05);
  assert.ok(s.point.x > 0.3 && s.point.x < 0.6 && s.point.y > 0.3 && s.point.y < 0.5, JSON.stringify(s.point));
  assert.equal(shotFraming('fit', { push: 0.05 }, asset, 1080, 1920).push, 0);
  // No face found: centred, the push goes to the middle.
  assert.deepEqual(shotFraming('fill', { push: 0.05 }, { width: 1080, height: 1920, focus: null }, 1080, 1920).point, { x: 0.5, y: 0.5 });
});

test('the face focus: the usual place of the biggest face, none when nobody is there', () => {
  const face = (x, y, w = 0.3, h = 0.2) => [{ x, y, w, h }];
  const f = focusFrom([face(0.3, 0.2), face(0.32, 0.22), [], face(0.31, 0.21), [{ x: 0.8, y: 0.8, w: 0.05, h: 0.05 }, { x: 0.3, y: 0.2, w: 0.3, h: 0.2 }]]);
  assert.ok(Math.abs(f.x - 0.46) < 0.02 && Math.abs(f.y - 0.31) < 0.02, JSON.stringify(f));
  assert.equal(f.frames, 4);
  assert.equal(focusFrom([[], [], face(0.3, 0.2), [], []]), null);
  assert.equal(focusFrom([]), null);
  assert.deepEqual(focusTimes(16, 4), [2, 6, 10, 14]);
});

test('split screen: only in tall frames, your face centred in your half', async () => {
  const { isSplit, splitHeight, splitTop } = await import('../js/time.js');
  assert.equal(isSplit({ layout: 'split' }, 1080, 1920), true);
  assert.equal(isSplit({ layout: 'split' }, 1920, 1080), false);
  assert.equal(isSplit({ layout: 'split' }, 1080, 1080), false);
  assert.equal(isSplit({}, 1080, 1920), false);
  assert.equal(splitHeight(1920), 960);
  // Face at 0.42 of the frame: the half runs 806-480 → 326…1286, face in its middle.
  const y = splitTop({ y: 0.42 }, 1920);
  assert.ok(Math.abs(y + 480 - 0.42 * 1920) <= 2, String(y));
  assert.equal(y % 2, 0);
  // Never past the frame's edges.
  assert.equal(splitTop({ y: 0.02 }, 1920), 0);
  assert.equal(splitTop({ y: 0.99 }, 1920), 960);
});
