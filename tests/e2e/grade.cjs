const { chromium } = require('playwright');
// The picture finish on the graphics chip gives the same pixels as the JavaScript way
// (picture.js gradePixels), for every ready finish and some extreme ones, and is faster.
// Needs the app served (npm run serve).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(URL + '#today');
  await page.waitForSelector('#view:not([aria-busy])');
  const r = await page.evaluate(async () => {
    const { gradeCanvas, gradeWay, pictureOf, pictureLuts, PICTURE_PRESETS } = await import('./js/picture.js');
    // The old loop, kept here as the reference the faster one must match exactly.
    const byte = (x) => (x <= 0 ? 0 : x >= 255 ? 255 : Math.round(x));
    const oldGrade = (data, p) => {
      const q = pictureOf({ picture: p });
      const [lr, lg, lb] = pictureLuts(q);
      const s = q.saturation;
      const sat = Math.abs(s - 1) > 1e-6;
      for (let i = 0; i < data.length; i += 4) {
        let r = data[i], g = data[i + 1], b = data[i + 2];
        if (sat) { const L = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = byte(L + s * (r - L)); g = byte(L + s * (g - L)); b = byte(L + s * (b - L)); }
        data[i] = lr[r]; data[i + 1] = lg[g]; data[i + 2] = lb[b];
      }
    };
    const W = 1080, H = 1920;
    const paint = (ctx) => {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#ff0040'); g.addColorStop(0.3, '#20ff80'); g.addColorStop(0.6, '#3040ff'); g.addColorStop(1, '#fff2c0');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const img = ctx.getImageData(0, 0, W, 400);
      for (let i = 0; i < img.data.length; i += 4) { const k = i / 4; img.data[i] = k % 256; img.data[i + 1] = (k * 7) % 256; img.data[i + 2] = (k * 13 + 91) % 256; img.data[i + 3] = 255; }
      ctx.putImageData(img, 0, 0);
    };
    const finishes = [...PICTURE_PRESETS.map((x) => x[2]).filter((x) => !Object.entries(x).every(([k, v]) => v === pictureOf({ picture: {} })[k])),
      { brightness: 0.01, contrast: 1.08, saturation: 1.08, warmth: 0.05 }, { saturation: 1.8 }, { saturation: 0 }, { warmth: 1, contrast: 1.4, brightness: -0.1 }, { warmth: -1, brightness: 0.2 }];
    const ctx2 = () => new OffscreenCanvas(W, H).getContext('2d', { alpha: false, willReadFrequently: true });
    const compare = (a, b) => {
      const x = a.getImageData(0, 0, W, H).data, y = b.getImageData(0, 0, W, H).data;
      let diff = 0, max = 0;
      for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (d) { diff++; if (d > max) max = d; } }
      return { off: diff / x.length, max };
    };
    const out = [];
    for (const p of finishes) {
      const ref = ctx2(), cpu = ctx2(), gpu = ctx2();
      paint(ref); paint(cpu); paint(gpu);
      const img = ref.getImageData(0, 0, W, H); oldGrade(img.data, p); ref.putImageData(img, 0, 0);
      gradeCanvas(cpu, W, H, p, { gpu: false });
      gradeCanvas(gpu, W, H, p, { gpu: true });
      out.push({ p: JSON.stringify(p), cpu: compare(ref, cpu), gpu: compare(ref, gpu) });
    }
    // Speed per frame (each followed by a read of one pixel, so the work is really done).
    const c = new OffscreenCanvas(W, H).getContext('2d', { alpha: false });
    paint(c);
    const fin = { contrast: 1.08, saturation: 1.08, warmth: 0.05 };
    const time = (fn) => { fn(); const t = performance.now(); for (let i = 0; i < 20; i++) { fn(); c.getImageData(0, 0, 1, 1); } return (performance.now() - t) / 20; };
    const oldMs = time(() => { const im = c.getImageData(0, 0, W, H); oldGrade(im.data, fin); c.putImageData(im, 0, 0); });
    const cpuMs = time(() => gradeCanvas(c, W, H, fin, { gpu: false }));
    const gpuMs = time(() => gradeCanvas(c, W, H, fin, { gpu: true }));
    const autoMs = time(() => gradeCanvas(c, W, H, fin));
    return { out, oldMs, cpuMs, gpuMs, autoMs, way: gradeWay() };
  });
  for (const x of r.out) {
    check(x.cpu.off === 0, `${x.p}: the faster JavaScript finish gives exactly the same pixels`);
    check(x.gpu.max <= 2 && x.gpu.off < 0.005, `${x.p}: the graphics chip differs on ${(x.gpu.off * 100).toFixed(3)}% of values, by at most ${x.gpu.max}`);
  }
  log(`per 1080×1920 frame: before ${r.oldMs.toFixed(1)} ms, now in JavaScript ${r.cpuMs.toFixed(1)} ms, on the graphics chip ${r.gpuMs.toFixed(1)} ms; this device uses ${r.way} (${r.autoMs.toFixed(1)} ms)`);
  check(r.cpuMs < r.oldMs * 0.9, 'the JavaScript finish is at least 10% faster than before');
  // The choice, where one way is clearly faster (timings of the same way vary by a few ms).
  const clear = Math.max(r.cpuMs, r.gpuMs) > Math.min(r.cpuMs, r.gpuMs) * 1.5;
  check(!clear || r.way === (r.gpuMs < r.cpuMs ? 'gpu' : 'cpu'), `the faster of the two is the one used (${r.way})`);
  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All picture finish checks passed.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
