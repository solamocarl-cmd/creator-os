const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// "Sound but a black picture": a phone's HEVC video in a browser that can't decode HEVC (this
// test's Chromium can't). Checks that:
// 1. Importing it converts it to H.264 on the device, and the picture plays: frames decode,
//    the thumbnail isn't black, it stays upright, and the cut at 3.0 s is still at 3.0 s.
// 2. A video saved by an older version (sound only, black thumbnail) is spotted, and the
//    Footage Library, the preview, the timeline and the Render Queue offer to convert it.
// 3. After converting, the timeline preview shows the picture and "Render MP4 here" works.
// 4. With automatic conversion on (the default), an old black-picture video converts on its
//    own when the app opens: the timeline preview shows the progress, then the picture,
//    with nothing clicked. Once the service worker runs, the page is cross-origin isolated
//    and the multi-thread converter does it.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

// In the page: does the stored file of an asset show pictures, and how bright is frame t?
const inspect = (page, assetId, times = []) => page.evaluate(async ({ assetId, times }) => {
  const store = await import('./js/store.js');
  const { elementShowsPicture } = await import('./js/convert.js');
  const M = await import('./js/vendor/mediabunny.js');
  const a = await store.get('assets', assetId);
  const rec = await store.get('blobs', a.blobId);
  const plays = await elementShowsPicture(rec.blob);
  const input = new M.Input({ source: new M.BlobSource(rec.blob), formats: M.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const out = { asset: a, plays, codec: await track.getCodec(), canDecode: await track.canDecode(), frames: [] };
  const base = await track.getFirstTimestamp();
  const sink = new M.CanvasSink(track, { width: 54, height: 96, fit: 'fill' });
  for (const t of times) {
    const w = await sink.getCanvas(base + t);
    const d = w.canvas.getContext('2d').getImageData(0, 0, 54, 96).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    // A coarse fingerprint: mean colour of the top and bottom halves.
    const half = (y0) => { let r = 0, g = 0, b = 0, n = 0; for (let y = y0; y < y0 + 48; y++) for (let x = 0; x < 54; x++) { const k = (y * 54 + x) * 4; r += d[k]; g += d[k + 1]; b += d[k + 2]; n++; } return [r / n, g / n, b / n]; };
    out.frames.push({ t, ts: w.timestamp - base, mean: sum / (d.length / 4) / 3, top: half(0), bottom: half(48) });
  }
  input.dispose();
  if (a.thumbFrameId) {
    const f = await store.get('frames', a.thumbFrameId);
    const bmp = await createImageBitmap(f.blob);
    const c = new OffscreenCanvas(32, 32);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0, 32, 32);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    out.thumbMean = s / 1024 / 3;
    out.thumbSize = [f.width, f.height];
  }
  return out;
}, { assetId, times });

const dist = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / 3;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });

  // The browser itself: sound but no picture for the original.
  const orig = await page.evaluate(async () => {
    const { needsConversion } = await import('./js/convert.js');
    const blob = await (await fetch('tests/e2e/fixtures/phone-hevc.mov')).blob();
    return needsConversion(blob);
  });
  check(orig.convert && orig.codec === 'hevc', `this browser can't show the HEVC picture (${orig.reason})`);

  // 1. Import: converted on the way in.
  await page.selectOption('#import-role', 'source');
  const t0 = Date.now();
  await page.setInputFiles('#footage-file', path.join(FIX, 'phone-hevc.mov'));
  await page.waitForSelector('.import-msg:has-text("Converting")', { timeout: 30000 });
  log('progress shows:', await page.textContent('.import-msg'));
  await page.waitForSelector('.card h3:has-text("phone-hevc")', { timeout: 120000 });
  const importMs = Date.now() - t0;
  const id1 = await page.evaluate(async () => (await (await import('./js/store.js')).listAssets()).find((a) => a.title === 'phone-hevc').id);
  const r1 = await inspect(page, id1, [1.0, 2.95, 3.05, 5.0]);
  const a1 = r1.asset;
  log('imported:', JSON.stringify({ codec: a1.codec, w: a1.width, h: a1.height, dur: a1.durationSec, rate: a1.rate, from: a1.convertedFrom, ms: importMs }));
  check(r1.codec === 'avc' && r1.canDecode, `stored as H.264 that this browser decodes (${r1.codec})`);
  check(r1.plays.plays, 'a <video> element shows its picture (frames decode)');
  check(a1.convertedFrom?.codec === 'hevc' && a1.convertedFrom.filename === 'phone-hevc.mov', 'it remembers it was converted from HEVC');
  check(a1.width === 540 && a1.height === 960, `upright, like on the phone (${a1.width}×${a1.height})`);
  check(Math.abs(a1.durationSec - 6) < 0.1 && a1.rate.num / a1.rate.den === 30 && !a1.rateEstimated, `same length and exact frame rate (${a1.durationSec.toFixed(3)} s, ${a1.rate.num}/${a1.rate.den})`);
  check(!a1.previewUnsupported && a1.hasAudio, 'previews, and has its sound');
  check(r1.thumbMean > 40, `the thumbnail isn't black (mean ${r1.thumbMean?.toFixed(1)})`);
  check(r1.frames.every((f) => f.mean > 40), `frames have a picture (${r1.frames.map((f) => f.mean.toFixed(0)).join(', ')})`);
  const [f1, before, after, f5] = r1.frames;
  check(dist(f1.top, before.top) < 25 && dist(after.top, f5.top) < 25 && dist(before.top, after.top) > 25,
    `the cut is still between 2.95 s and 3.05 s (before→after differ by ${dist(before.top, after.top).toFixed(1)})`);
  const meta = await page.textContent('.card:has(h3:has-text("phone-hevc")) .mono');
  check(/converted from HEVC\/H\.265/.test(meta), `the card says so: "${meta}"`);
  check(await page.locator('.black-picture').count() === 0, 'no black-picture notice for it');

  // Measured cut lands on 3.0 s exactly.
  const cuts = await page.evaluate(async ({ id }) => {
    const store = await import('./js/store.js');
    const { analyzeAsset } = await import('./js/media.js');
    const r = await analyzeAsset(await store.get('assets', id));
    return (r.cutDetails || []).map((c) => c.t);
  }, { id: id1 });
  check(cuts.length === 1 && Math.abs(cuts[0] - 3.0) < 0.001, `the cut detector finds the cut at 3.000 s (${cuts.join(', ')})`);

  // 2. A video saved by v2.8 and before: sound only, no size, no thumbnail. Automatic
  // conversion is switched off here, to check the notices and the button.
  const oldVideo = (title, file = 'phone-hevc.mov', durationSec = 6) => page.evaluate(async ({ title, file, durationSec }) => {
    const db = await import('./js/db.js');
    const blob = await (await fetch(`tests/e2e/fixtures/${file}`)).blob();
    const blobId = db.uid('blob');
    await db.put('blobs', { id: blobId, blob });
    const a = { id: db.uid('asset'), title, filename: `${title}.mov`, mime: 'video/quicktime', kind: 'video', size: blob.size, role: 'source', tags: [], description: '', blobId, createdAt: db.now(), updatedAt: db.now(), status: 'indexed', durationSec, width: 0, height: 0, rate: { num: 30, den: 1 }, rateEstimated: true, rateUnknown: true, codec: 'hevc', hasAudio: true };
    await db.put('assets', a);
    return a.id;
  }, { title, file, durationSec });
  await page.evaluate(() => import('./js/store.js').then((s) => s.setMeta('autoConvert', false)));
  const id2 = await page.evaluate(async () => {
    const db = await import('./js/db.js');
    const blob = await (await fetch('tests/e2e/fixtures/phone-hevc.mov')).blob();
    const blobId = db.uid('blob');
    await db.put('blobs', { id: blobId, blob });
    const a = { id: db.uid('asset'), title: '3 things i knew', filename: '3 things i knew.mov', mime: 'video/quicktime', kind: 'video', size: blob.size, role: 'source', tags: [], description: '', blobId, createdAt: db.now(), updatedAt: db.now(), status: 'indexed', durationSec: 6, width: 0, height: 0, rate: { num: 30, den: 1 }, rateEstimated: true, rateUnknown: true, codec: 'hevc', hasAudio: true };
    await db.put('assets', a);
    await db.put('analyses', { assetId: a.id, shotCount: 1, silences: [], cuts: [], method: 'old' });
    return a.id;
  });
  // A project that uses it.
  const projectFor = (id, title) => page.evaluate(async ({ id, title }) => {
    const store = await import('./js/store.js');
    const a = await store.get('assets', id);
    const p = await store.createProject({ title, aspect: '9:16', rate: a.rate });
    const tl = await store.getTimeline(p.id);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Intro', assetId: id, srcIn: 30, srcOut: 120, start: 0, duration: 90, zoom: 1, volume: 1 });
    await store.saveTimeline(tl);
    return p.id;
  }, { id, title });
  const projectId = await page.evaluate(async ({ id }) => {
    const store = await import('./js/store.js');
    const a = await store.get('assets', id);
    const p = await store.createProject({ title: 'Phone talk', aspect: '9:16', rate: a.rate });
    const tl = await store.getTimeline(p.id);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Intro', assetId: id, srcIn: 30, srcOut: 120, start: 0, duration: 90, zoom: 1, volume: 1 });
    await store.saveTimeline(tl);
    return p.id;
  }, { id: id2 });
  await page.goto(URL + '#studio');
  await page.goto(URL + '#footage');
  await page.waitForSelector('.card h3:has-text("3 things i knew")');
  const note = page.locator('#view > div > .black-picture');
  check(await note.count() === 1, 'the library shows a notice about the black picture');
  check(/“3 things i knew” shows a black picture/.test(await note.textContent()), 'it names the video');
  const card = page.locator('.card:has(h3:has-text("3 things i knew"))');
  check(/black picture in this browser/.test(await card.locator('.mono').textContent()), 'its card says why');
  await page.screenshot({ path: path.join(S, 'convert-notice.png') });

  // The preview offers it too.
  await card.getByRole('button', { name: 'Preview' }).click();
  await page.waitForSelector('dialog .black-picture');
  check(true, 'the preview explains the black picture and offers to convert');
  await page.screenshot({ path: path.join(S, 'convert-preview.png') });
  await page.click('dialog .dlg-foot .btn');

  // The timeline and the Render Queue offer it.
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.black-picture:has-text("in this preview")');
  check(true, 'the timeline says its preview would be black and offers to convert');
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row .black-picture');
  await page.getByRole('button', { name: 'Render MP4 here' }).first().click();
  await page.waitForSelector('dialog .black-picture');
  check(true, '"Render MP4 here" asks to convert first instead of rendering black');
  await page.click('dialog .dlg-foot .btn');

  // Convert from the Footage card.
  await page.goto(URL + '#footage');
  await page.waitForSelector('.card h3:has-text("3 things i knew")');
  await page.locator('.card:has(h3:has-text("3 things i knew"))').getByRole('button', { name: 'Convert so it plays' }).click();
  await page.waitForFunction(() => document.querySelector('.card:has(h3) .mono') && [...document.querySelectorAll('.card')].some((c) => /3 things i knew/.test(c.textContent) && /converted from HEVC/.test(c.textContent)), null, { timeout: 120000 });
  const r2 = await inspect(page, id2, [1.0, 5.0]);
  const a2 = r2.asset;
  check(r2.plays.plays && r2.codec === 'avc', 'converted in place: the same video now plays');
  check(a2.id === id2 && a2.width === 540 && a2.height === 960 && a2.thumbFrameId && r2.thumbMean > 40, `same id, real size and a thumbnail (${a2.width}×${a2.height}, thumb mean ${r2.thumbMean?.toFixed(0)})`);
  check(!a2.mediaId, 'sync will upload the converted file');
  const ana = await page.evaluate((id) => import('./js/store.js').then((s) => s.get('analyses', id)), id2);
  check(ana.method !== 'old' && ana.cutDetails?.length === 1 && Math.abs(ana.cutDetails[0].t - 3) < 0.001, `its measurements were redone from the real picture (cut at ${ana.cutDetails?.[0]?.t})`);
  const oldBlobs = await page.evaluate(async () => (await (await import('./js/db.js')).all('blobs')).length);
  check(oldBlobs === 2, `the unplayable copy was removed (${oldBlobs} files stored)`);
  check(await page.locator('.black-picture').count() === 0, 'the notice is gone');
  await page.screenshot({ path: path.join(S, 'convert-done.png') });

  // 3. The timeline preview shows the picture now, and the render works.
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  check(await page.locator('.black-picture').count() === 0, 'no notice on the timeline');
  await page.waitForTimeout(800);
  const canvasMean = await page.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  });
  check(canvasMean > 40, `the timeline preview shows the picture (mean ${canvasMean.toFixed(1)})`);
  await page.screenshot({ path: path.join(S, 'convert-timeline.png') });
  const rendered = await page.evaluate(async ({ projectId }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 54, height: 96, fit: 'fill' });
    const w = await sink.getCanvas(1.0);
    const d = w.canvas.getContext('2d').getImageData(0, 0, 54, 96).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    input.dispose();
    return { verified: out.report.verified, mean: s / (d.length / 4) / 3 };
  }, { projectId });
  check(rendered.verified && rendered.mean > 40, `"Render MP4 here" makes a verified MP4 with a picture (mean ${rendered.mean.toFixed(1)})`);

  // 4. Automatic: nothing clicked.
  await page.evaluate(() => import('./js/store.js').then((s) => s.setMeta('autoConvert', true)));
  const id3 = await oldVideo('hard day take', 'phone-hevc-tall.mp4', 15);
  const project3 = await projectFor(id3, 'Hard day');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto(URL + '#today');
  await page.reload(); // a new page load, now through the service worker
  await page.waitForSelector('#today-week');
  const iso = await page.evaluate(() => ({ iso: crossOriginIsolated, sab: typeof SharedArrayBuffer !== 'undefined', controlled: !!navigator.serviceWorker.controller }));
  check(iso.controlled && iso.iso && iso.sab, `the service worker makes the page cross-origin isolated, for the fast converter (${JSON.stringify(iso)})`);
  // Open the timeline while it converts in the background.
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), project3);
  await page.waitForSelector('.preview-canvas');
  const t4 = Date.now();
  await page.waitForSelector('.black-picture:has-text("being converted")', { timeout: 15000 });
  check(true, 'the timeline says the video is being converted and the picture will appear by itself');
  const canvasLight = () => page.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] + d[i + 1] + d[i + 2];
      s += v;
      if (v > 300) lit++;
    }
    return { mean: s / (d.length / 4) / 3, lit: lit / (d.length / 4) };
  });
  const during = await canvasLight();
  check(during.lit > 0.002 && during.mean < 40, `while converting, the preview shows the progress instead of plain black (${(during.lit * 100).toFixed(2)}% lit)`);
  await page.waitForFunction(() => /\d+%/.test(document.querySelector('.black-picture .convert-status')?.textContent || ''), null, { timeout: 30000 });
  log('notice shows:', await page.textContent('.black-picture .convert-status'));
  await page.screenshot({ path: path.join(S, 'convert-auto-progress.png') });
  await page.waitForFunction(() => {
    const c = document.querySelector('.preview-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3 > 40;
  }, null, { timeout: 120000, polling: 250 });
  const autoMs = Date.now() - t4;
  const after4 = await canvasLight();
  check(after4.mean > 40, `then the picture appears in the preview by itself, no reload, no click (mean ${after4.mean.toFixed(1)}, ${(autoMs / 1000).toFixed(1)} s)`);
  await page.waitForSelector('.black-picture.is-done', { timeout: 5000 });
  check(true, 'the notice says it is converted');
  await page.screenshot({ path: path.join(S, 'convert-auto-done.png') });
  const a3 = await page.evaluate((id) => import('./js/store.js').then((s) => s.get('assets', id)), id3);
  check(a3.codec === 'avc' && a3.width === 1080 && a3.height === 1920 && a3.convertedFrom?.codec === 'hevc', `stored as H.264, upright (${a3.codec} ${a3.width}×${a3.height})`);
  // Playing works with the new file.
  await page.click('.transport .btn');
  await page.waitForTimeout(1200);
  await page.click('.transport .btn');
  check((await canvasLight()).mean > 40, 'it plays with the picture');

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : `No page errors. All conversion checks passed (import with conversion: ${(importMs / 1000).toFixed(1)} s).`);
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
