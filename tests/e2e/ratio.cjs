const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Any frame ratio while playing and editing. A landscape (16:9) recording in a project, then
// on the Timeline, next to the preview:
// 1. Every format in the list, “Match the video”, and any typed ratio (5:4, 1080x1350) resize
//    the preview at once; a ratio that is too extreme is refused with a message.
// 2. Fill (crop), Fit (whole picture, black bars) and Fit with a blurred background look
//    different in the preview, as they should.
// 3. Per clip, “Position in the frame” moves which part shows where the picture is cropped.
// 4. The render matches: size of the chosen ratio, bars or blur where the preview had them.
// 5. It is all saved: a reload keeps the format and the fit.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

// Mean brightness of a band of the preview canvas: rows [y0, y1) as fractions of its height.
const band = (page, y0, y1, x0 = 0, x1 = 1) => page.$eval('.preview-canvas', (c, [y0, y1, x0, x1]) => {
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(Math.floor(c.width * x0), Math.floor(c.height * y0), Math.max(1, Math.floor(c.width * (x1 - x0))), Math.max(1, Math.floor(c.height * (y1 - y0)))).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  return s / (d.length / 4) / 3;
}, [y0, y1, x0, x1]);
const size = (page) => page.$eval('.preview-canvas', (c) => `${c.width}x${c.height}`);
const settle = (page) => page.waitForTimeout(400);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, asset } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Wide talk', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const n = Math.min(150, Math.floor(a.durationSec * 30) - 1);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    await store.saveTimeline(tl);
    return { projectId: p.id, asset: { w: a.width, h: a.height } };
  });
  log('source', `${asset.w}x${asset.h}`);
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  await page.waitForSelector('#tl-aspect');
  await settle(page);

  // 1. Formats.
  const opts = await page.$$eval('#tl-aspect option', (o) => o.map((x) => [x.value, x.textContent]));
  log('formats:', opts.map(([, l]) => l).join(' | '));
  check(opts.length >= 12, `the format list has the common ratios, plus “Match the video” and “Any ratio” (${opts.length})`);
  check(opts.some(([v, l]) => v === 'original' && /16:9/.test(l)), 'it offers “Match the video (16:9)”');
  check(await size(page) === '360x640', `starts at 9:16 (${await size(page)})`);
  const want = { '4:5': '360x450', '1:1': '360x360', '16:9': '640x360', '21:9': '840x360', '2:3': '360x540', '1.91:1': '688x360', '9:16': '360x640' };
  for (const [k, sz] of Object.entries(want)) {
    await page.selectOption('#tl-aspect', k);
    await settle(page);
    check(await size(page) === sz, `${k}: the preview is ${await size(page)}`);
  }
  await page.selectOption('#tl-aspect', '1:1');
  await settle(page);
  check(/1:1 · 1080×1080/.test(await page.textContent('.page-head .mono')), 'the page header shows the new format and size');
  await page.screenshot({ path: path.join(S, 'ratio-square.png') });
  // Any typed ratio.
  await page.selectOption('#tl-aspect', 'custom');
  await page.fill('#tl-aspect-custom', '5:4');
  await page.press('#tl-aspect-custom', 'Enter');
  await settle(page);
  check(await size(page) === '450x360', `a typed 5:4 works (${await size(page)})`);
  await page.fill('#tl-aspect-custom', '1080x1350');
  await page.press('#tl-aspect-custom', 'Enter');
  await settle(page);
  check(await size(page) === '360x450', `a typed size 1080x1350 becomes 4:5 (${await size(page)})`);
  await page.fill('#tl-aspect-custom', '9:1');
  await page.press('#tl-aspect-custom', 'Enter');
  await settle(page);
  check(/3:1 wide to 1:3 tall/.test(await page.textContent('.aspect-picker .error-text')) && await size(page) === '360x450', 'a ratio past 3:1 is refused, with a message, and nothing changes');
  await page.selectOption('#tl-aspect', 'original');
  await settle(page);
  check(await size(page) === '640x360', `“Match the video” makes it 16:9 (${await size(page)})`);
  check(await band(page, 0, 0.1) > 30 && await band(page, 0.9, 1) > 30, 'a 16:9 video fills a 16:9 frame');

  // 2. Fit modes, in 9:16.
  await page.selectOption('#tl-aspect', '9:16');
  await settle(page);
  const fillTop = await band(page, 0, 0.12);
  const fillMid = await band(page, 0.45, 0.55);
  check(fillTop > 30, `Fill: the picture covers the frame, top to bottom (top ${fillTop.toFixed(0)})`);
  await page.screenshot({ path: path.join(S, 'ratio-fill.png') });
  await page.selectOption('#tl-fit', 'fit');
  await settle(page);
  const fitTop = await band(page, 0, 0.12);
  const fitMid = await band(page, 0.45, 0.55);
  check(fitTop < 2 && fitMid > 30, `Fit: the whole picture with black bars (top ${fitTop.toFixed(1)}, middle ${fitMid.toFixed(0)})`);
  await page.screenshot({ path: path.join(S, 'ratio-fit.png') });
  await page.selectOption('#tl-fit', 'blur');
  await settle(page);
  const blurTop = await band(page, 0, 0.12);
  check(blurTop > 8 && Math.abs((await band(page, 0.45, 0.55)) - fitMid) < 8, `Blurred background: the bars are filled with a soft copy (top ${blurTop.toFixed(0)}), the picture is the same`);
  await page.screenshot({ path: path.join(S, 'ratio-blur.png') });

  // 3. Position in the frame (Fill crops the sides of a wide video).
  await page.selectOption('#tl-fit', 'fill');
  await settle(page);
  await page.click('.clip-main');
  await page.waitForSelector('#pan-panX');
  check(!(await page.isDisabled('#pan-panX')) && await page.isDisabled('#pan-panY'), 'left–right can move (the sides are cropped), top–bottom can\'t (nothing to move)');
  const centre = await page.$eval('.preview-canvas', (c) => c.toDataURL());
  await page.$eval('#pan-panX', (el) => { el.value = '-1'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await settle(page);
  const left = await page.$eval('.preview-canvas', (c) => c.toDataURL());
  check(left !== centre, 'moving it shows a different part of the picture');
  const saved = await page.evaluate((id) => import('./js/store.js').then(async (s) => (await s.getTimeline(id)).tracks.find((t) => t.id === 'main').clips[0].panX), projectId);
  check(saved === -1, `and it is saved on the clip (panX ${saved})`);
  await page.screenshot({ path: path.join(S, 'ratio-pan.png') });

  // 4. Render matches: 4:5 with a blurred background.
  await page.selectOption('#tl-aspect', '4:5');
  await page.selectOption('#tl-fit', 'blur');
  await settle(page);
  const rendered = await page.evaluate(async ({ projectId }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const sink = new M.CanvasSink(track, { width: 108, height: 135, fit: 'fill' });
    const w = await sink.getCanvas(1.0);
    const d = w.canvas.getContext('2d').getImageData(0, 0, 108, 135).data;
    const rows = (y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 108; x++) { const k = (y * 108 + x) * 4; s += d[k] + d[k + 1] + d[k + 2]; n++; } return s / n / 3; };
    const res = { w: track.displayWidth, h: track.displayHeight, verified: out.report.verified, top: rows(0, 15), mid: rows(60, 75) };
    // And with black bars.
    project.fit = 'fit';
    const out2 = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const in2 = new M.Input({ source: new M.BlobSource(out2.blob), formats: M.ALL_FORMATS });
    const w2 = await new M.CanvasSink(await in2.getPrimaryVideoTrack(), { width: 108, height: 135, fit: 'fill' }).getCanvas(1.0);
    const d2 = w2.canvas.getContext('2d').getImageData(0, 0, 108, 15).data;
    let s2 = 0;
    for (let i = 0; i < d2.length; i += 4) s2 += d2[i] + d2[i + 1] + d2[i + 2];
    res.barTop = s2 / (d2.length / 4) / 3;
    input.dispose();
    in2.dispose();
    return res;
  }, { projectId });
  log('render:', JSON.stringify(rendered));
  check(rendered.w === 1080 && rendered.h === 1350 && rendered.verified, `the render is 4:5, 1080×1350, and verified (${rendered.w}×${rendered.h})`);
  check(rendered.top > 8 && rendered.mid > 30, `with the blurred background above and below the picture, like the preview (top ${rendered.top.toFixed(0)})`);
  check(rendered.barTop < 3, `and with Fit, black bars (top ${rendered.barTop.toFixed(1)})`);

  // 5. Saved.
  await page.reload();
  await page.waitForSelector('#tl-aspect');
  await settle(page);
  check(await page.$eval('#tl-aspect', (s) => s.value) === '4:5' && await page.$eval('#tl-fit', (s) => s.value) === 'blur' && await size(page) === '360x450', 'after a reload: still 4:5 with the blurred background');
  // The Overview has the same choices.
  await page.getByRole('tab', { name: 'Overview' }).click().catch(() => page.click('text=Overview'));
  await page.waitForSelector('#ov-aspect');
  check(await page.$eval('#ov-aspect', (s) => s.value) === '4:5' && await page.$eval('#ov-fit', (s) => s.value) === 'blur', 'the Overview shows the same format and fit');
  // Phone width: the controls fit.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#tl-aspect');
  await page.waitForTimeout(900);
  await page.locator('.frame-row').scrollIntoViewIfNeeded();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `no sideways scrolling on a phone (${overflow}px)`);
  const first = await band(page, 0.3, 0.7);
  check(first > 30, `the preview shows the picture as soon as it opens, not black (clip starts at 0:00 of its video; ${first.toFixed(0)})`);
  await page.screenshot({ path: path.join(S, 'ratio-phone.png') });

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All ratio checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
