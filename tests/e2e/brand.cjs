const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Your brand on the captions, end to end:
// 1. Look & sound offers the Fitness style; picking it switches the default yellow to Volt.
// 2. Your own colour (colour picker) and your @handle: the handle tag sits top left on every
//    frame, the key words get a bar in your colour, in the Anton brand font.
// 3. "Use this look for all my new videos" saves it to the Editing DNA; a new project starts with it.
// 4. The in-browser render and the FFmpeg worker's render show the same.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'brand');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

// Your colour here is orange (#FF7A1A): the fixture's colour bars have red and yellow, not orange.
const isOrange = (r, g, b) => r > 200 && g > 85 && g < 165 && b < 80;
const orangePreview = (page, [x0, y0, x1, y1]) => page.$eval('.preview-canvas', (c, [box, src]) => {
  const ctx = c.getContext('2d');
  const [x0, y0, x1, y1] = box;
  const d = ctx.getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
  const hit = new Function(`return ${src}`)();
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (hit(d[i], d[i + 1], d[i + 2])) n++;
  return n / (d.length / 4);
}, [[x0, y0, x1, y1], isOrange.toString()]);
const orangeRaw = (mp4, t, [x0, y0, x1, y1]) => {
  const W = 216; const H = 384;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${W}:${H},crop=${Math.round(W * (x1 - x0))}:${Math.round(H * (y1 - y0))}:${Math.round(W * x0)}:${Math.round(H * y0)}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  let n = 0;
  for (let i = 0; i < buf.length; i += 3) if (isOrange(buf[i], buf[i + 1], buf[i + 2])) n++;
  return n / (buf.length / 3);
};
const CAPTION_BOX = [0.04, 0.55, 0.96, 0.85];
const HANDLE_BOX = [0.02, 0.06, 0.6, 0.15];
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const shot = async (page, name) => page.screenshot({ path: path.join(S, name), clip: await page.$eval('.preview-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }), fullPage: true });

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
    const p = await store.createProject({ title: 'Leg day', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { emojis: false };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const n = Math.round(300 / 30 * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    const F = (sec) => Math.round(sec * fps);
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: 'three sets of ten reps', start: F(2), duration: F(2.5), auto: true, kw: 1,
        words: [{ w: 'three', a: 0.05, b: 0.3, k: 1 }, { w: 'sets', a: 0.35, b: 0.6, k: 1 }, { w: 'of', a: 0.65, b: 0.75 }, { w: 'ten', a: 0.8, b: 1 }, { w: 'reps', a: 1.05, b: 1.4 }] },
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
  const look = () => page.evaluate(async (id) => (await (await import('./js/store.js')).get('projects', id)).look, projectId);

  // 1. Fitness style → Volt.
  const styles = await page.$$eval('#look-style option', (o) => o.map((x) => x.value));
  check(styles.includes('fitness'), `the Fitness caption style is offered (${styles.join(', ')})`);
  await page.selectOption('#look-style', 'fitness');
  await settle(page);
  let L = await look();
  check(L.captionStyle === 'fitness' && L.accent === '#C6FF00', `picking Fitness switches the default yellow to Volt (${L.captionStyle}, ${L.accent})`);
  check(await page.evaluate(() => document.fonts.check('40px Anton')), 'the Anton brand font is loaded (from the app, no network)');

  // 2. Your colour and your handle.
  await page.fill('#look-color', '#ff7a1a');
  await settle(page);
  await page.fill('#look-handle', '@yourname');
  await page.$eval('#look-handle', (i) => i.dispatchEvent(new Event('change')));
  await settle(page);
  L = await look();
  check(L.accent === '#FF7A1A' && L.handle === '@yourname', `your colour and your handle are saved (${L.accent}, ${L.handle})`);
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  await seek(0.5);
  const handleOnly = await orangePreview(page, HANDLE_BOX);
  const capNone = await orangePreview(page, CAPTION_BOX);
  await seek(2 + 1.6);
  const capOn = await orangePreview(page, CAPTION_BOX);
  await shot(page, 'fitness.png');
  check(handleOnly > 0.03, `your handle tag shows top left in your colour, also with no caption (${pct(handleOnly)} orange)`);
  check(capNone < 0.005 && capOn > 0.03, `the key words get a bar in your colour (${pct(capOn)} of the caption area; ${pct(capNone)} with no caption)`);
  await page.fill('#look-handle', '');
  await page.$eval('#look-handle', (i) => i.dispatchEvent(new Event('change')));
  await settle(page);
  const noHandle = await orangePreview(page, HANDLE_BOX);
  check(noHandle < 0.005, `with no handle, no tag (${pct(noHandle)} orange)`);
  await page.fill('#look-handle', '@yourname');
  await page.$eval('#look-handle', (i) => i.dispatchEvent(new Event('change')));
  await settle(page);

  // 3. Save as my brand → new projects start with it.
  await page.click('#look-brand');
  await page.waitForFunction(() => /Saved/.test(document.querySelector('#look-brand-note')?.textContent || ''));
  const fresh = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const dna = await store.activeDna();
    const p = await store.createProject({ title: 'Next video', aspect: '9:16' });
    return { dna: dna.prefs.look, look: p.look };
  });
  check(fresh.dna?.captionStyle === 'fitness' && fresh.dna?.accent === '#FF7A1A' && fresh.dna?.handle === '@yourname', `“Use this look for all my new videos” saves it to the Editing DNA (${JSON.stringify(fresh.dna)})`);
  check(fresh.look?.captionStyle === 'fitness' && fresh.look?.accent === '#FF7A1A' && fresh.look?.handle === '@yourname', 'a new project starts with your look');

  // 4a. In-browser render.
  const r = await page.evaluate(async ({ projectId, cap, hb }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 216, height: 384, fit: 'fill' });
    const orange = async (t, [x0, y0, x1, y1]) => {
      const w = await sink.getCanvas(t);
      const d = w.canvas.getContext('2d').getImageData(Math.round(216 * x0), Math.round(384 * y0), Math.round(216 * (x1 - x0)), Math.round(384 * (y1 - y0))).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 85 && d[i + 1] < 165 && d[i + 2] < 80) n++;
      return n / (d.length / 4);
    };
    const res = { verified: out.report.verified, handle: await orange(0.5, hb), none: await orange(0.5, cap), caption: await orange(3.6, cap) };
    input.dispose();
    return res;
  }, { projectId, cap: CAPTION_BOX, hb: HANDLE_BOX });
  log('browser render:', JSON.stringify(r));
  check(r.verified && r.handle > 0.03 && r.none < 0.005 && r.caption > 0.03, `the in-browser render shows your handle and your colour (${pct(r.handle)}, ${pct(r.caption)} orange)`);

  // 4b. Package → FFmpeg worker.
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const row = page.locator('.render-row', { hasText: 'Leg day' }).first();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    row.getByRole('button', { name: 'Export package with media' }).click(),
  ]);
  const zipPath = path.join(S, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  const out = path.join(S, 'unz');
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
  const folder = path.join(out, fs.readdirSync(out)[0]);
  execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
  const mp4 = path.join(folder, 'renders', fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.mp4')));
  const w = { handle: orangeRaw(mp4, 0.5, HANDLE_BOX), none: orangeRaw(mp4, 0.5, CAPTION_BOX), caption: orangeRaw(mp4, 3.6, CAPTION_BOX) };
  log('worker render:', JSON.stringify(w));
  check(w.handle > 0.03 && w.none < 0.005 && w.caption > 0.03, `the FFmpeg worker's render shows them too (${pct(w.handle)}, ${pct(w.caption)} orange)`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, 'worker-render-sheet.png')]);

  // 5. My brand: the look follows the video (fitness, life advice or motivation).
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#look-style');
  await page.selectOption('#look-style', 'brand');
  await settle(page);
  const kindFit = await page.textContent('#look-kind');
  check(/^This video: Fitness, because you talk about .*“sets”/.test(kindFit), `“My brand” on a workout video picks the fitness look (${kindFit})`);
  await page.evaluate(async ({ id, fps }) => {
    const F = (sec) => Math.round(sec * fps);
    const store = await import('./js/store.js');
    const tl = await store.getTimeline(id);
    const caps = tl.tracks.find((t) => t.id === 'captions');
    caps.clips = [{ id: 'cap_m', title: 'Caption', text: 'discipline beats motivation every day', start: F(2), duration: F(2.5), auto: true, kw: 1,
      words: [{ w: 'discipline', a: 0.6, b: 1.0, k: 1 }, { w: 'beats', a: 1.05, b: 1.3 }, { w: 'motivation', a: 1.35, b: 1.8 }, { w: 'every', a: 1.85, b: 2.0 }, { w: 'day', a: 2.05, b: 2.3 }] }];
    await store.saveTimeline(tl);
  }, { id: projectId, fps });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#look-kind');
  await settle(page, 800);
  const kindMot = await page.textContent('#look-kind');
  check(/^This video: Motivation, because you talk about “discipline”, “motivation”.*Music: cinematic/.test(kindMot), `on a motivational video it picks the motivation look and cinematic music (${kindMot})`);
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  await seek(2 + 0.3);
  const early = await orangePreview(page, [0.04, 0.45, 0.96, 0.8]);
  await seek(2 + 2.3);
  const late = await orangePreview(page, [0.04, 0.45, 0.96, 0.8]);
  await shot(page, 'motivation.png');
  check(early < 0.002 && late > 0.02, `the motivation look builds as you speak: nothing before “discipline” is said, then it glows in your colour (${pct(early)} → ${pct(late)} orange)`);
  const snd = await page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const { buildSoundtrack } = await import('./js/soundtrack-build.js');
    const p = await store.get('projects', id);
    const r = await buildSoundtrack(p, { sound: { music: 'auto', sfx: false, musicVolume: 0.25 } });
    return { mood: r.mood, why: r.why };
  }, projectId);
  check(snd.mood === 'cinematic' && /motivation look/.test(snd.why), `the soundtrack goes with it (${snd.why})`);
  // Choosing a look yourself: Life advice.
  await page.selectOption('#look-style', 'advice');
  await settle(page);
  const adviceOn = await orangePreview(page, [0.04, 0.55, 0.96, 0.85]);
  await shot(page, 'advice.png');
  check(await page.isHidden('#look-kind') && adviceOn > 0.01, `picking Life advice yourself shows it: the key word in your colour, underlined (${pct(adviceOn)} orange)`);

  // 6. Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#look-handle');
  await settle(page);
  const sw = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw <= 0, `no sideways scrolling on a phone (${sw} px)`);
  await page.locator('#look-handle').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(S, 'phone-look.png') });

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All brand checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
