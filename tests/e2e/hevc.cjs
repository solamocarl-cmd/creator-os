const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Videos this browser's WebCodecs can't decode (HEVC from phones, usually).
// 1. If a <video> element can play it, "Render MP4 here" reads frames from the element and
//    the result matches a normal render.
// 2. If nothing can play it, one clear message says why and what to do (no pile of toasts).
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#render');
  await page.waitForSelector('#view h1');

  // A project with 2 s of talk2.mp4 (H.264) on the main track.
  const setup = await page.evaluate(async () => {
    const { importFiles } = await import('./js/screens/footage.js');
    const store = await import('./js/store.js');
    const blob = await (await fetch('tests/e2e/fixtures/talk2.mp4')).blob();
    const [a] = await importFiles([new File([blob], 'talk2.mp4', { type: 'video/mp4' })], 'source');
    const p = await store.createProject({ title: 'Phone clip', aspect: '9:16', rate: a.rate });
    const tl = await store.getTimeline(p.id);
    const n = 60;
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'talk2', assetId: a.id, srcIn: 30, srcOut: 30 + n, start: 0, duration: n, zoom: 1.2, volume: 1 });
    await store.saveTimeline(tl);
    return { projectId: p.id, assetId: a.id };
  });
  log('project ready', setup);

  // Renders it, optionally with WebCodecs refusing every video decode, and grabs frame 1.0 s.
  const render = (refuse) => page.evaluate(async ({ projectId, refuse }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const timeline = await store.getTimeline(projectId);
    const real = VideoDecoder.isConfigSupported;
    if (refuse) VideoDecoder.isConfigSupported = async (config) => ({ supported: false, config });
    const msgs = [];
    const t0 = performance.now();
    let out;
    try {
      out = await renderInBrowser({ project, timeline, assets: await store.assetsMap(), onProgress: (_f, m) => msgs.push(m) });
    } finally {
      VideoDecoder.isConfigSupported = real;
    }
    const ms = performance.now() - t0;
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 108, height: 192, fit: 'fill' });
    const w = await sink.getCanvas(1.0);
    const px = Array.from(w.canvas.getContext('2d').getImageData(0, 0, 108, 192).data);
    input.dispose();
    return { ms, verified: out.report.verified, checks: out.report.output, slow: msgs.some((m) => /slower way/.test(m)), px };
  }, { projectId: setup.projectId, refuse });

  const normal = await render(false);
  const fallback = await render(true);
  check(normal.verified && !normal.slow, `a normal render works (${Math.round(normal.ms)} ms)`);
  check(fallback.verified, `with WebCodecs refusing the video, the render still finishes and passes its checks (${Math.round(fallback.ms)} ms)`);
  check(fallback.slow, 'the progress message says it is reading the clip the slower way');
  let diff = 0;
  for (let i = 0; i < normal.px.length; i += 4) diff += Math.abs(normal.px[i] - fallback.px[i]) + Math.abs(normal.px[i + 1] - fallback.px[i + 1]) + Math.abs(normal.px[i + 2] - fallback.px[i + 2]);
  diff /= (normal.px.length / 4) * 3;
  check(diff < 6, `the element-read frame matches the normal one (mean difference ${diff.toFixed(2)} of 255)`);

  // Now the clip's file is HEVC, which this test browser can't play at all.
  await page.evaluate(async ({ assetId }) => {
    const store = await import('./js/store.js');
    const a = await store.get('assets', assetId);
    const rec = await store.get('blobs', a.blobId);
    rec.blob = await (await fetch('tests/e2e/fixtures/hevc.mp4')).blob();
    await store.put('blobs', rec);
  }, setup);
  await page.goto(URL + '#studio');
  await page.goto(URL + '#render');
  const btn = page.getByRole('button', { name: 'Render MP4 here' }).first();
  await btn.click();
  await page.waitForSelector('.toast-error');
  await page.waitForTimeout(400);
  await btn.click(); // pressing again doesn't stack another copy
  await page.waitForTimeout(1500);
  const toasts = await page.$$eval('.toast:not(.out)', (els) => els.map((e) => e.querySelector('.toast-text').textContent));
  log('toasts:', toasts);
  check(toasts.length === 1, `one message, not a pile (${toasts.length})`);
  check(/can't play the video in “talk2” \(HEVC\/H\.265/.test(toasts[0] || ''), 'it names the clip and the format');
  check(/Most Compatible/.test(toasts[0] || ''), 'it says how to fix it');
  const style = await page.$eval('.toast-error', (e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, color: s.color }; });
  check(style.bg === 'rgb(163, 23, 63)' && style.color === 'rgb(255, 255, 255)', `error toasts are solid and readable (${style.bg} on ${style.color})`);
  await page.screenshot({ path: path.join(S, 'hevc-message.png') });
  await page.click('.toast-error .toast-close');
  await page.waitForTimeout(400);
  check(await page.locator('.toast:not(.out)').count() === 0, 'the × closes it');

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All HEVC checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
