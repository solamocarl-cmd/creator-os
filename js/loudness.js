// Loudness measurement (ITU-R BS.1770 / EBU R128) and a look-ahead peak limiter.
// Pure functions over Float32Array channels, so they run in the browser renderer and in
// Node tests, where they are checked against FFmpeg's ebur128 filter.

function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = o;
    y[i] = o;
  }
  return y;
}

// K-weighting for any sample rate (same coefficient formulas as libebur128).
export function kWeight(x, sr) {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const s1 = biquad(x, (Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  return biquad(s1, 1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
}

// Integrated loudness in LUFS, or -Infinity for silence.
export function integratedLoudness(channels, sr) {
  const weighted = channels.map((c) => kWeight(c, sr));
  const n = weighted[0].length;
  const block = Math.round(sr * 0.4);
  const step = Math.round(sr * 0.1);
  if (n < block) return -Infinity;
  // Prefix sums of squares make each 400 ms block O(1).
  const prefix = weighted.map((w) => {
    const p = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) p[i + 1] = p[i] + w[i] * w[i];
    return p;
  });
  const powers = [];
  for (let s = 0; s + block <= n; s += step) {
    let z = 0;
    for (const p of prefix) z += (p[s + block] - p[s]) / block;
    powers.push(z);
  }
  const lufs = (z) => -0.691 + 10 * Math.log10(z);
  const abs = powers.filter((z) => z > 0 && lufs(z) > -70);
  if (!abs.length) return -Infinity;
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const rel = lufs(mean(abs)) - 10;
  const gated = abs.filter((z) => lufs(z) > rel);
  return lufs(mean(gated.length ? gated : abs));
}

// True peak in dBFS, estimated with 4x oversampling (windowed-sinc interpolation).
export function truePeak(channels) {
  const taps = 12;
  const phases = [0.25, 0.5, 0.75].map((frac) => {
    const k = [];
    for (let t = -taps + 1; t <= taps; t++) {
      const x = t - frac;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (taps + 0.5));
      k.push(sinc * w);
    }
    return k;
  });
  let peak = 0;
  for (const c of channels) {
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > peak) peak = a;
    }
    // Inter-sample peaks only matter near loud samples, so interpolate only there.
    const near = peak * 0.7;
    for (let i = taps; i < c.length - taps; i++) {
      if (Math.abs(c[i]) < near && Math.abs(c[i + 1]) < near) continue;
      for (const k of phases) {
        let s = 0;
        for (let j = 0; j < k.length; j++) s += c[i - taps + 1 + j] * k[j];
        const a = Math.abs(s);
        if (a > peak) peak = a;
      }
    }
  }
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

export const dbToGain = (db) => 10 ** (db / 20);

// Look-ahead limiter: never lets a sample exceed `ceiling` (linear), with a smooth
// 5 ms attack and 80 ms release. Works in place and returns the largest reduction in dB.
export function limit(channels, sr, ceiling) {
  const n = channels[0].length;
  const L = Math.max(1, Math.round(sr * 0.005));
  const rel = Math.exp(-1 / (sr * 0.08));
  const req = new Float32Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const c of channels) m = Math.max(m, Math.abs(c[i]));
    req[i] = m > ceiling ? ceiling / m : 1;
    if (m > ceiling) any = true;
  }
  if (!any) return 0;
  // Moving minimum over [i, i + L - 1] (monotonic deque), then release, then an L-sample
  // box average over [i - L + 1, i]. Every window that covers a peak holds that peak's
  // gain or less, so the averaged gain at the peak never exceeds what it needs.
  const mm = new Float32Array(n);
  const dq = new Int32Array(n + L);
  let head = 0;
  let tail = 0;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const end = Math.min(n - 1, i + L - 1);
    for (; j <= end; j++) {
      while (tail > head && req[dq[tail - 1]] >= req[j]) tail--;
      dq[tail++] = j;
    }
    while (dq[head] < i) head++;
    mm[i] = req[dq[head]];
  }
  let prev = 1;
  for (let i = 0; i < n; i++) {
    const v = mm[i] < prev ? mm[i] : prev + (mm[i] - prev) * (1 - rel);
    mm[i] = v;
    prev = v;
  }
  let sum = 0;
  let min = 1;
  for (let i = 0; i < n; i++) {
    sum += mm[i];
    if (i >= L) sum -= mm[i - L];
    const g = sum / Math.min(L, i + 1);
    if (g < min) min = g;
    for (const c of channels) c[i] *= g;
  }
  return -20 * Math.log10(min);
}

// Bring a mix to the target loudness with the peak under the ceiling.
export function normalize(channels, sr, { target = -14, peakDb = -1.5 } = {}) {
  const before = integratedLoudness(channels, sr);
  if (!Number.isFinite(before)) return { before, after: before, gainDb: 0, limitedDb: 0, truePeak: -Infinity };
  const gainDb = target - before;
  const g = dbToGain(gainDb);
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= g;
  // Sample ceiling 0.5 dB under the true-peak target leaves room for inter-sample peaks.
  const limitedDb = limit(channels, sr, dbToGain(peakDb - 0.5));
  return { before, after: integratedLoudness(channels, sr), gainDb, limitedDb, truePeak: truePeak(channels) };
}
