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

/**
 * Grades RGBA pixels in place (ImageData.data). Returns the same array.
 * One 32-bit read and write per pixel and integer rounding: the same arithmetic as
 * L = 0.2126 r + 0.7152 g + 0.0722 b; byte(L + s (r - L)), so the same result, faster.
 */
export function gradePixels(data, p) {
  const q = pictureOf({ picture: p });
  if (isNeutral(q)) return data;
  const [lr, lg, lb] = pictureLuts(q);
  const s = q.saturation;
  const sat = Math.abs(s - 1) > 1e-6;
  const n = data.length >> 2;
  const aligned = data.byteOffset % 4 === 0;
  if (!aligned || !LITTLE) {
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
  const px = new Uint32Array(data.buffer, data.byteOffset, n);
  if (!sat) {
    for (let i = 0; i < n; i++) {
      const v = px[i];
      px[i] = (v & 0xff000000) | (lb[(v >>> 16) & 255] << 16) | (lg[(v >>> 8) & 255] << 8) | lr[v & 255];
    }
    return data;
  }
  // (x + 0.5) | 0 is Math.round(x) for 0 < x < 255.
  for (let i = 0; i < n; i++) {
    const v = px[i];
    const r = v & 255;
    const g = (v >>> 8) & 255;
    const b = (v >>> 16) & 255;
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let x = L + s * (r - L);
    const R = x <= 0 ? 0 : x >= 255 ? 255 : (x + 0.5) | 0;
    x = L + s * (g - L);
    const G2 = x <= 0 ? 0 : x >= 255 ? 255 : (x + 0.5) | 0;
    x = L + s * (b - L);
    const B = x <= 0 ? 0 : x >= 255 ? 255 : (x + 0.5) | 0;
    px[i] = (v & 0xff000000) | (lb[B] << 16) | (lg[G2] << 8) | lr[R];
  }
  return data;
}

const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/**
 * Grades a 2D canvas context's whole frame (W×H) in place. On the graphics chip (WebGL2) when
 * there is one: the same tables, rounding and order as gradePixels, so the same picture, about
 * 20 times faster (reading every pixel back into JavaScript took ~20 ms a frame at 1080×1920,
 * most of a render's time and enough to make the preview stutter). gpu: false forces the
 * JavaScript way.
 */
export function gradeCanvas(ctx, W, H, p, { gpu = null } = {}) {
  const q = pictureOf({ picture: p });
  if (isNeutral(q)) return;
  if ((gpu ?? useGpu(W, H)) && gradeOnGpu(ctx, W, H, q)) return;
  gradeOnCpu(ctx, W, H, q);
}

function gradeOnCpu(ctx, W, H, q) {
  const img = ctx.getImageData(0, 0, W, H);
  gradePixels(img.data, q);
  ctx.putImageData(img, 0, 0);
}

// Which way is faster on this device, decided once: a graphics chip drawn in software
// (SwiftShader, llvmpipe: no real GPU) never is; a real one is timed against the CPU on a
// full frame, a few rounds each, the first time a finish is drawn.
let FASTER = null;
function useGpu(W, H) {
  if (FASTER) return FASTER === 'gpu';
  FASTER = 'cpu';
  const g = grader(W, H);
  if (!g) return false;
  try {
    const ext = g.gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(g.gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : g.gl.RENDERER) || '');
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) return false;
    const c = new OffscreenCanvas(W, H).getContext('2d', { alpha: false });
    c.fillStyle = '#806040';
    c.fillRect(0, 0, W, H);
    const q = pictureOf({ picture: { contrast: 1.08, saturation: 1.08, warmth: 0.05 } });
    const time = (fn) => {
      const t = performance.now();
      for (let i = 0; i < 3; i++) {
        fn();
        c.getImageData(0, 0, 1, 1);
      }
      return performance.now() - t;
    };
    gradeOnGpu(c, W, H, q);
    const gpuMs = time(() => gradeOnGpu(c, W, H, q));
    const cpuMs = time(() => gradeOnCpu(c, W, H, q));
    FASTER = gpuMs < cpuMs ? 'gpu' : 'cpu';
  } catch {
    FASTER = 'cpu';
  }
  return FASTER === 'gpu';
}

/** Which way the picture finish is drawn on this device: 'gpu', 'cpu', or null (not yet). */
export const gradeWay = () => FASTER;

// ---- The graphics-chip grade -----------------------------------------------------------------

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
// Exactly gradePixels: 8-bit values in, saturation around the same luma with the same
// rounding and clamp (byte()), then each channel through its 256-entry table.
const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_img;
uniform sampler2D u_lut;
uniform float u_s;
uniform int u_sat;
uniform int u_h;
out vec4 o;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  px.y = u_h - 1 - px.y;
  vec3 c = floor(texelFetch(u_img, px, 0).rgb * 255.0 + 0.5);
  if (u_sat == 1) {
    float L = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    c = clamp(floor(L + u_s * (c - L) + 0.5), 0.0, 255.0);
  }
  ivec3 i = ivec3(c);
  o = vec4(texelFetch(u_lut, ivec2(i.r, 0), 0).r, texelFetch(u_lut, ivec2(i.g, 0), 0).g, texelFetch(u_lut, ivec2(i.b, 0), 0).b, 1.0);
}`;

let G = null; // { canvas, gl, prog, img, lut, lutKey, u } or { broken: true }

function grader(W, H) {
  if (G?.broken) return null;
  if (!G) {
    try {
      if (typeof OffscreenCanvas === 'undefined') throw new Error('no OffscreenCanvas');
      const canvas = new OffscreenCanvas(W, H);
      const gl = canvas.getContext('webgl2', { alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('no WebGL2');
      const shader = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        return sh;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const tex = (unit) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
        for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
        return t;
      };
      const img = tex(0);
      const lut = tex(1);
      gl.uniform1i(gl.getUniformLocation(prog, 'u_img'), 0);
      gl.uniform1i(gl.getUniformLocation(prog, 'u_lut'), 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      canvas.addEventListener?.('webglcontextlost', () => (G = { broken: true }));
      G = { canvas, gl, prog, img, lut, lutKey: '', u: { s: gl.getUniformLocation(prog, 'u_s'), sat: gl.getUniformLocation(prog, 'u_sat'), h: gl.getUniformLocation(prog, 'u_h') } };
    } catch (e) {
      console.warn('Picture finish on the CPU:', e.message);
      G = { broken: true };
      return null;
    }
  }
  if (G.canvas.width !== W || G.canvas.height !== H) {
    G.canvas.width = W;
    G.canvas.height = H;
  }
  return G;
}

function gradeOnGpu(ctx, W, H, q) {
  if (ctx.canvas?.width !== W || ctx.canvas?.height !== H) return false;
  const g = grader(W, H);
  if (!g) return false;
  const { gl } = g;
  try {
    const key = `${q.brightness}|${q.contrast}|${q.warmth}`;
    if (key !== g.lutKey) {
      const [lr, lg, lb] = pictureLuts(q);
      const data = new Uint8Array(256 * 4);
      for (let v = 0; v < 256; v++) data.set([lr[v], lg[v], lb[v], 255], v * 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, g.lut);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      g.lutKey = key;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, g.img);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
    const sat = Math.abs(q.saturation - 1) > 1e-6;
    gl.uniform1f(g.u.s, q.saturation);
    gl.uniform1i(g.u.sat, sat ? 1 : 0);
    gl.uniform1i(g.u.h, H);
    gl.viewport(0, 0, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost()) throw new Error('context lost');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(g.canvas, 0, 0, W, H);
    ctx.restore();
    return true;
  } catch (e) {
    console.warn('Picture finish on the CPU:', e.message);
    G = { broken: true };
    return false;
  }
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
