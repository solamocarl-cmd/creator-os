// Finishing touches for the picture: brightness, contrast, saturation and warmth. The same
// maths runs in the preview and the in-browser render (a pass over the frame's pixels) and in
// the FFmpeg worker (colorchannelmixer + lutrgb), so all three show the same picture. It is
// applied to the whole frame after the footage is placed and before captions are drawn, so
// captions and cards keep their exact colours. Pure (Node tests).
//
// For each pixel (8-bit RGB):
//   1. saturation s, keeping brightness: c' = L + s·(c − L), L = 0.2126R + 0.7152G + 0.0722B,
//      rounded and clamped to 0..255;
//   2. per channel: c'' = (c'·g − 127.5)·k + 127.5 + 255·b, rounded and clamped, where k is
//      contrast, b brightness and g the warmth gain (red 1 + 0.15w, green 1, blue 1 − 0.15w).

export const DEFAULT_PICTURE = { brightness: 0, contrast: 1, saturation: 1, warmth: 0 };

// The sliders' ranges (what is stored), and a few ready finishes.
export const PICTURE_RANGE = {
  brightness: [-0.25, 0.25],
  contrast: [0.6, 1.5],
  saturation: [0, 2],
  warmth: [-1, 1],
};
export const PICTURE_PRESETS = [
  ['natural', 'Natural', { ...DEFAULT_PICTURE }],
  ['pop', 'Pop', { brightness: 0.01, contrast: 1.1, saturation: 1.15, warmth: 0.1 }],
  ['warm', 'Warm', { brightness: 0.02, contrast: 1.04, saturation: 1.05, warmth: 0.5 }],
  ['cool', 'Cool', { brightness: 0, contrast: 1.06, saturation: 0.95, warmth: -0.45 }],
  ['moody', 'Moody', { brightness: -0.04, contrast: 1.18, saturation: 0.8, warmth: -0.1 }],
  ['bw', 'Black & white', { brightness: 0, contrast: 1.15, saturation: 0, warmth: 0 }],
];

const clamp = (v, [a, b]) => Math.max(a, Math.min(b, v));
const r3 = (x) => Math.round(x * 1000) / 1000;

// A look's picture settings, cleaned up (missing or out-of-range values fixed).
export function pictureOf(look) {
  const p = look?.picture || {};
  const out = {};
  for (const k of Object.keys(DEFAULT_PICTURE)) {
    const v = Number(p[k]);
    out[k] = Number.isFinite(v) ? r3(clamp(v, PICTURE_RANGE[k])) : DEFAULT_PICTURE[k];
  }
  return out;
}

export function isNeutral(p) {
  return Object.keys(DEFAULT_PICTURE).every((k) => Math.abs((p?.[k] ?? DEFAULT_PICTURE[k]) - DEFAULT_PICTURE[k]) < 1e-6);
}

const gains = (w) => [1 + 0.15 * w, 1, 1 - 0.15 * w];

// The per-channel curves as 256-entry tables (r, g, b).
export function pictureLuts(p) {
  const q = pictureOf({ picture: p });
  return gains(q.warmth).map((g) => {
    const t = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) t[v] = Math.max(0, Math.min(255, Math.round((v * g - 127.5) * q.contrast + 127.5 + 255 * q.brightness)));
    return t;
  });
}

const byte = (x) => (x <= 0 ? 0 : x >= 255 ? 255 : Math.round(x));

/** Grades RGBA pixels in place (ImageData.data). Returns the same array. */
export function gradePixels(data, p) {
  const q = pictureOf({ picture: p });
  if (isNeutral(q)) return data;
  const [lr, lg, lb] = pictureLuts(q);
  const s = q.saturation;
  const sat = Math.abs(s - 1) > 1e-6;
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    if (sat) {
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = byte(L + s * (r - L));
      g = byte(L + s * (g - L));
      b = byte(L + s * (b - L));
    }
    data[i] = lr[r];
    data[i + 1] = lg[g];
    data[i + 2] = lb[b];
  }
  return data;
}

/** Grades a 2D canvas context's whole frame (W×H) in place. */
export function gradeCanvas(ctx, W, H, p) {
  if (isNeutral(pictureOf({ picture: p }))) return;
  const img = ctx.getImageData(0, 0, W, H);
  gradePixels(img.data, p);
  ctx.putImageData(img, 0, 0);
}

/**
 * The same grade as an FFmpeg filter chain (input and output yuv420p), or '' when neutral.
 */
export function pictureFilter(p) {
  const q = pictureOf({ picture: p });
  if (isNeutral(q)) return '';
  const f = (x) => Number(x.toFixed(6));
  const parts = ['format=rgb24'];
  const s = q.saturation;
  if (Math.abs(s - 1) > 1e-6) {
    const L = [0.2126, 0.7152, 0.0722];
    const row = (c) => L.map((l, j) => f((1 - s) * l + (j === c ? s : 0)));
    const names = ['r', 'g', 'b'];
    const opts = [];
    for (let c = 0; c < 3; c++) row(c).forEach((v, j) => opts.push(`${names[c]}${names[j]}=${v}`));
    parts.push(`colorchannelmixer=${opts.join(':')}`);
  }
  const [gr, gg, gb] = gains(q.warmth);
  const curve = (g) => `clip(round((val*${f(g)}-127.5)*${f(q.contrast)}+127.5+${f(255 * q.brightness)})\\,0\\,255)`;
  parts.push(`lutrgb=r='${curve(gr)}':g='${curve(gg)}':b='${curve(gb)}'`);
  parts.push('format=yuv420p');
  return parts.join(',');
}

// A short description, for the review and the panel ("Contrast +10%, warmer").
export function describePicture(p) {
  const q = pictureOf({ picture: p });
  if (isNeutral(q)) return 'As shot';
  const out = [];
  const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  if (q.brightness) out.push(`brightness ${pct(q.brightness)}`);
  if (q.contrast !== 1) out.push(`contrast ${pct(q.contrast - 1)}`);
  if (q.saturation === 0) out.push('black and white');
  else if (q.saturation !== 1) out.push(`colour ${pct(q.saturation - 1)}`);
  if (q.warmth) out.push(q.warmth > 0 ? 'warmer' : 'cooler');
  const s = out.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
