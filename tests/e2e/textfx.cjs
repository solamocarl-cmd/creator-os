const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Text effects that carry the message, end to end:
// 1. Look & sound has "Highlight the key words" and "Big punch text on key lines", both on.
// 2. A caption's key words get a highlighter in the accent colour; switched off, they don't.
// 3. A key line shows as punch text: its key word big; switched off, a normal caption.
// 4. The caption inspector shows the key words (tap to change them) and "Show big".
// 5. The in-browser render and the FFmpeg worker's render show the same.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'textfx');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

// The accent is pink (#FF4D8D): the fixture's colour bars have yellow and magenta, not pink.
const isPink = (r, g, b) => r > 200 && g > 40 && g < 130 && b > 90 && b < 190;
// Share of pink pixels in a box (fractions of the frame) of the preview.
const pinkPreview = (page, [x0, y0, x1, y1]) => page.$eval('.preview-canvas', (c, [box, src]) => {
  const ctx = c.getContext('2d');
  const [x0, y0, x1, y1] = box;
  const d = ctx.getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
  const pink = new Function(`return ${src}`)();
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (pink(d[i], d[i + 1], d[i + 2])) n++;
  return n / (d.length / 4);
}, [[x0, y0, x1, y1], isPink.toString()]);
const pinkRaw = (mp4, t, [x0, y0, x1, y1]) => {
  const W = 216; const H = 384;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${W}:${H},crop=${Math.round(W * (x1 - x0))}:${Math.round(H * (y1 - y0))}:${Math.round(W * x0)}:${Math.round(H * y0)}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  let n = 0;
  for (let i = 0; i < buf.length; i += 3) if (isPink(buf[i], buf[i + 1], buf[i + 2])) n++;
  return n / (buf.length / 3);
};
const CAPTION_BOX = [0.04, 0.6, 0.96, 0.8];
const pct = (x) => `${(x * 100).toFixed(1)}%`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', acceptDownloads: true });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Key words', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { accent: '#FF4D8D', emojis: false };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const n = Math.round(300 / 30 * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    const F = (sec) => Math.round(sec * fps);
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: 'the biggest mistake people', start: F(1), duration: F(2), auto: true, kw: 1,
        words: [{ w: 'the', a: 0.05, b: 0.2 }, { w: 'biggest', a: 0.25, b: 0.5, k: 1 }, { w: 'mistake', a: 0.55, b: 0.9, k: 1 }, { w: 'people', a: 0.95, b: 1.3 }] },
      { id: 'cap_2', title: 'Caption', text: 'it costs 20 dollars', start: F(5), duration: F(2.2), auto: true, kw: 1, emph: true,
        words: [{ w: 'it', a: 0.05, b: 0.2 }, { w: 'costs', a: 0.25, b: 0.5 }, { w: '20', a: 0.55, b: 0.8, k: 1 }, { w: 'dollars', a: 0.85, b: 1.2, k: 1 }] },
    );
    await store.saveTimeline(tl);
    return { projectId: p.id, fps };
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  await settle(page, 800);
  const seek = async (sec) => {
    await page.$eval('.scrub', (s, f) => { s.value = String(f); s.dispatchEvent(new Event('input')); }, Math.round(sec * fps));
    await settle(page, 500);
  };

  // 1. The switches.
  check(await page.isChecked('#look-keys') && await page.isChecked('#look-punch'), 'Look & sound: “Highlight the key words” and “Big punch text on key lines” are on');

  // 2. Highlighter.
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  await seek(1 + 1.0);
  const hiOn = await pinkPreview(page, CAPTION_BOX);
  await page.screenshot({ path: path.join(S, 'highlight.png'), clip: await page.$eval('.preview-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }), fullPage: true });
  await page.uncheck('#look-keys');
  await settle(page);
  const hiOff = await pinkPreview(page, CAPTION_BOX);
  check(hiOn > 0.02 && hiOn > hiOff * 3, `the key words get a highlighter in the accent colour (${pct(hiOn)} of the caption area pink; ${pct(hiOff)} with it off)`);
  await page.check('#look-keys');
  await settle(page);

  // 3. Punch text.
  await seek(5 + 0.3);
  const before = await pinkPreview(page, [0.04, 0.55, 0.96, 0.75]);
  await seek(5 + 1.4);
  const punchOn = await pinkPreview(page, [0.04, 0.55, 0.96, 0.75]);
  await page.screenshot({ path: path.join(S, 'punch.png'), clip: await page.$eval('.preview-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }), fullPage: true });
  await page.uncheck('#look-punch');
  await settle(page);
  const punchOff = await pinkPreview(page, [0.04, 0.55, 0.96, 0.75]);
  check(before < punchOn / 5, `before its key word is said, the punch line shows only the small words (${pct(before)} pink: the word being said)`);
  check(punchOn > 0.05 && punchOn > punchOff * 1.8, `then “20 DOLLARS” slams in big (${pct(punchOn)} pink; ${pct(punchOff)} as a normal caption)`);
  await page.check('#look-punch');
  await settle(page);

  // 4. Inspector.
  await page.click('.clip-captions >> nth=0');
  await page.waitForSelector('.kw-chip');
  const chips = await page.$$eval('.kw-chip', (b) => b.map((x) => `${x.textContent}${x.classList.contains('on') ? '*' : ''}`));
  check(chips.join(' ') === 'the biggest* mistake* people', `the inspector shows the caption's key words (${chips.join(' ')})`);
  await page.click('.kw-chip[data-i="3"]');
  await settle(page);
  await page.check('#cap-punch');
  await settle(page);
  const cap1 = await page.evaluate(async (id) => (await (await import('./js/store.js')).getTimeline(id)).tracks.find((t) => t.id === 'captions').clips.find((c) => c.id === 'cap_1'), projectId);
  check(cap1.words.filter((w) => w.k).map((w) => w.w).join(' ') === 'biggest mistake people' && cap1.emph === true, `tapping a word highlights it, and “Show big” makes it punch text (${cap1.words.filter((w) => w.k).map((w) => w.w).join(' ')}; big ${cap1.emph})`);
  await page.uncheck('#cap-punch');
  await settle(page);

  // 5a. In-browser render.
  const r = await page.evaluate(async ({ projectId, box }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 216, height: 384, fit: 'fill' });
    const pink = async (t, [x0, y0, x1, y1]) => {
      const w = await sink.getCanvas(t);
      const d = w.canvas.getContext('2d').getImageData(Math.round(216 * x0), Math.round(384 * y0), Math.round(216 * (x1 - x0)), Math.round(384 * (y1 - y0))).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 40 && d[i + 1] < 130 && d[i + 2] > 90 && d[i + 2] < 190) n++;
      return n / (d.length / 4);
    };
    const res = { verified: out.report.verified, none: await pink(0.5, box), highlight: await pink(2.0, box), punch: await pink(6.4, [0.04, 0.55, 0.96, 0.75]) };
    input.dispose();
    return res;
  }, { projectId, box: CAPTION_BOX });
  log('browser render:', JSON.stringify(r));
  check(r.verified && r.none < 0.005 && r.highlight > 0.02 && r.punch > 0.05, `the in-browser render shows the highlighter and the punch text (${pct(r.highlight)}, ${pct(r.punch)} pink; ${pct(r.none)} with no caption)`);

  // 5b. Package → FFmpeg worker.
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.getByRole('button', { name: 'Export package with media' }).first().click(),
  ]);
  const zipPath = path.join(S, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  const out = path.join(S, 'unz');
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
  const folder = path.join(out, fs.readdirSync(out)[0]);
  execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
  const mp4 = path.join(folder, 'renders', fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.mp4')));
  const w = { none: pinkRaw(mp4, 0.5, CAPTION_BOX), highlight: pinkRaw(mp4, 2.0, CAPTION_BOX), punch: pinkRaw(mp4, 6.4, [0.04, 0.55, 0.96, 0.75]) };
  log('worker render:', JSON.stringify(w));
  check(w.none < 0.005 && w.highlight > 0.02 && w.punch > 0.05, `the FFmpeg worker's render shows them too (${pct(w.highlight)}, ${pct(w.punch)} pink)`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, 'worker-render-sheet.png')]);

  // 6. Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#look-keys');
  await page.click('.clip-captions >> nth=0');
  await page.waitForSelector('.kw-chip');
  await settle(page);
  const sw = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw <= 0, `no sideways scrolling on a phone (${sw} px)`);

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All text effect checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
