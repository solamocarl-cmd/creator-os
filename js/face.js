// Where the person is in a recording: a face detector (MediaPipe's BlazeFace, vendored, runs in
// this browser) looks at a few frames, and the face's usual place is kept on the asset as
// asset.focus = { x, y, w, h, frames, of } (0..1 of the picture). Shots are aimed at it and
// push in toward it (time.js shotFraming). Downloaded once (about 14 MB), only when needed.

import { get, put, now } from './db.js';
import { grabFramesAt } from './media.js';

let detector = null;

// MediaPipe's WebAssembly prints its start-up notes ("INFO: Created TensorFlow Lite XNNPACK
// delegate for CPU.") through console.error, where they read as faults. Only those lines are
// dropped, and only while the detector starts and runs; everything else goes through.
const NOTE = /^(INFO|W\d{4}|I\d{4})[: ]|TensorFlow Lite XNNPACK|Graph successfully started/;
async function quietly(fn) {
  const real = console.error;
  console.error = (...a) => {
    if (typeof a[0] === 'string' && NOTE.test(a[0])) return;
    real.apply(console, a);
  };
  try {
    return await fn();
  } finally {
    console.error = real;
  }
}

async function loadDetector() {
  if (detector) return detector;
  detector = (async () => {
    const { FilesetResolver, FaceDetector } = await import('./vendor/mediapipe/vision.mjs');
    const files = await FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', import.meta.url).href);
    return quietly(() => FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: new URL('./vendor/mediapipe/blaze_face_short_range.tflite', import.meta.url).href, delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.5,
    }));
  })().catch((e) => {
    detector = null;
    throw e;
  });
  return detector;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/**
 * The face's usual place from the faces seen in each frame: per frame the biggest face
 * ([{ x, y, w, h }] in 0..1, x/y its top-left), then the middle of them all.
 * Returns { x, y, w, h, frames, of } (x/y the face's centre), or null when a face shows in
 * fewer than 40% of the frames (no one talking to the camera). Pure.
 */
export function focusFrom(perFrame) {
  const seen = perFrame.map((faces) => [...(faces || [])].sort((a, b) => b.w * b.h - a.w * a.h)[0]).filter(Boolean);
  if (!perFrame.length || seen.length < Math.max(1, perFrame.length * 0.4)) return null;
  const r = (v) => Math.round(v * 1000) / 1000;
  return {
    x: r(median(seen.map((f) => f.x + f.w / 2))),
    y: r(median(seen.map((f) => f.y + f.h / 2))),
    w: r(median(seen.map((f) => f.w))),
    h: r(median(seen.map((f) => f.h))),
    frames: seen.length,
    of: perFrame.length,
  };
}

/** Times to look at: spread over the recording, away from its very ends. */
export function focusTimes(durationSec, n = 8) {
  const d = Math.max(0.2, Number(durationSec) || 0);
  return Array.from({ length: n }, (_, i) => Math.round(((d * (i + 0.5)) / n) * 100) / 100);
}

/**
 * Finds where the person is in a video asset and keeps it on the asset. Returns the focus or
 * null (no face, not a video, or the detector couldn't load: shots are then centred).
 */
export async function findFocus(asset, { force = false, frames: given = null } = {}) {
  if (!asset || asset.kind !== 'video') return null;
  if (asset.focus !== undefined && !force) return asset.focus;
  // frames: pictures already taken at focusTimes (the measuring pass keeps them), else seek.
  const frames = given?.length ? given : await grabFramesAt(asset, focusTimes(asset.durationSec), 320);
  if (!frames.length) return null;
  const det = await loadDetector();
  const perFrame = [];
  for (const fr of frames) {
    const bmp = await createImageBitmap(fr.blob);
    try {
      const res = await quietly(() => det.detect(bmp));
      perFrame.push((res.detections || []).map((d) => ({
        x: d.boundingBox.originX / bmp.width,
        y: d.boundingBox.originY / bmp.height,
        w: d.boundingBox.width / bmp.width,
        h: d.boundingBox.height / bmp.height,
      })));
    } finally {
      bmp.close?.();
    }
  }
  const focus = focusFrom(perFrame);
  const cur = await get('assets', asset.id);
  if (cur) await put('assets', { ...cur, focus, focusAt: now() });
  return focus;
}
