const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Split screen: a B-roll clip set to “Split screen” in the inspector shows in the top half while
// you stay in the bottom half (with an accent line between), in the preview and in the render.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

// Mean colour of a band of the preview canvas (rows y0..y1 as fractions).
const band = (page, y0, y1) => page.$eval('.preview-canvas', (c, [y0, y1]) => {
  const d = c.getContext('2d').getImageData(0, Math.floor(c.height * y0), c.width, Math.max(1, Math.floor(c.height * (y1 - y0)))).data;
  const s = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
  return s.map((x) => Math.round(x / (d.length / 4)));
}, [y0, y1]);
const diff = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  await page.selectOption('#import-role', 'broll');
  await page.setInputFiles('#footage-file', path.join(FIX, 'city-broll.webm'));
  await page.waitForSelector('.card h3:has-text("city-broll")', { timeout: 60000 });
  const projectId = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const all = await store.listAssets();
    const a = all.find((x) => x.title === 'talk2');
    const b = all.find((x) => x.title === 'city-broll');
    const p = await store.createProject({ title: 'Split', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.look = { ...(p.look || {}), accent: '#ff2d95' };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: 120, start: 0, duration: 120, zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'broll').clips.push({ id: 'clip_b', title: 'City', assetId: b.id, srcIn: 0, srcOut: 60, start: 30, duration: 60, zoom: 1, volume: 0 });
    tl.look = { ...(tl.look || {}), accent: '#ff2d95' };
    await store.saveTimeline(tl);
    return p.id;
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  await page.waitForTimeout(800);

  // Before: the B-roll covers the whole frame at 2 s.
  const seek = async (f) => {
    await page.$eval('.scrub', (s, f) => { s.value = String(f); s.dispatchEvent(new Event('input', { bubbles: true })); }, f);
    await page.waitForTimeout(900);
  };
  await seek(60);
  const full = { top: await band(page, 0.1, 0.4), bottom: await band(page, 0.6, 0.9) };
  // Your shot alone (before the B-roll).
  await seek(10);
  // The part of your shot that the bottom half shows (no face in this fixture: the middle).
  const you = await band(page, 0.35, 0.65);
  log('cover', JSON.stringify(full), 'you', JSON.stringify(you));

  // The inspector switch.
  await page.click('.clip-broll');
  await page.waitForSelector('#clip-split');
  check(!(await page.$eval('#clip-split', (x) => x.disabled)), 'a B-roll clip has a “Split screen” switch, on for 9:16');
  await page.check('#clip-split');
  await page.waitForTimeout(600);
  const saved = await page.evaluate(async (id) => (await (await import('./js/store.js')).getTimeline(id)).tracks.find((t) => t.id === 'broll').clips[0].layout, projectId);
  check(saved === 'split', `it is saved on the clip (${saved})`);
  await seek(60);
  const split = { top: await band(page, 0.1, 0.4), bottom: await band(page, 0.6, 0.9), line: await band(page, 0.497, 0.503) };
  log('split', JSON.stringify(split));
  await page.screenshot({ path: path.join(S, 'split-preview.png') });
  check(diff(split.top, full.top) < 60, 'preview: the top half still shows the B-roll');
  check(diff(split.bottom, full.bottom) > 30 && diff(split.bottom, you) < 30, 'preview: the bottom half is you again (the part around your face), not the B-roll');
  check(split.line[0] > 150 && split.line[1] < 120, `preview: an accent line between the halves (${split.line})`);
  // Undo takes it back.
  await page.click('#tl-undo');
  await page.waitForTimeout(600);
  await seek(60);
  check(diff(await band(page, 0.6, 0.9), full.bottom) < 30, 'Undo: the B-roll covers the frame again');
  await page.click('#tl-redo');
  await page.waitForTimeout(600);

  // The render.
  const r = await page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const M = await import('./js/vendor/mediabunny.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const project = await store.get('projects', id);
    const tl = await store.getTimeline(id);
    const out = await renderInBrowser({ project, timeline: tl, assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 108, height: 192, fit: 'fill' });
    const at = async (t) => {
      const c = (await sink.getCanvas(t)).canvas.getContext('2d');
      const mean = (y0, y1) => {
        const d = c.getImageData(0, y0, 108, y1 - y0).data;
        const s = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
        return s.map((x) => Math.round(x / (d.length / 4)));
      };
      return { top: mean(19, 77), bottom: mean(115, 173), line: mean(95, 97), middle: mean(67, 125) };
    };
    const res = { verified: out.report?.verified ?? out.verified, w: out.width ?? out.report?.width, h: out.height ?? out.report?.height, you: await at(0.3), split: await at(2.0) };
    input.dispose();
    return res;
  }, projectId);
  log('render', JSON.stringify(r));
  check(diff(r.split.top, full.top) < 70, 'render: B-roll in the top half');
  check(diff(r.split.bottom, r.you.middle) < 40, 'render: you in the bottom half (the part around your face)');
  check(r.split.line[0] > 150, `render: the accent line (${r.split.line})`);

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All split screen checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
