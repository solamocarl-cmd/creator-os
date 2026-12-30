const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Stacked captions (Cinematic stack), end to end:
// 1. The editor offers the style; picking it draws small words over one big word, low.
// 2. The big word is grey before it is said and white (the key word: your colour) once said.
// 3. A dark film fade sits at the bottom under the words.
// 4. Over B-roll the words move to the top.
// 5. The in-browser render and the FFmpeg worker's render show the same.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'stack');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);
const pct = (x) => `${(x * 100).toFixed(1)}%`;

const LOW = [0.06, 0.55, 0.94, 0.78];
const TOP = [0.06, 0.1, 0.94, 0.34];
const BOTTOM = [0, 0.88, 1, 1];
// Pixel tests: white letters, mid-grey letters, red letters, and how dark an area is.
// (Self-contained: it also runs in the page.)
function measure(d) {
  const out = { white: 0, grey: 0, red: 0, luma: 0 };
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
    if (r > 235 && g > 235 && b > 235) out.white++;
    const hi = Math.max(r, g, b);
    if (hi > 110 && hi < 200 && hi - Math.min(r, g, b) < 45) out.grey++;
    if (r > 190 && g < 80 && b < 90) out.red++;
    out.luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  out.white /= n; out.grey /= n; out.red /= n; out.luma /= n;
  return out;
}
const SRC = measure.toString();
const previewArea = (page, box) => page.$eval('.preview-canvas', (c, [box, src]) => {
  const [x0, y0, x1, y1] = box;
  const d = c.getContext('2d').getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
  return new Function(`return ${src}`)()(d);
}, [box, SRC]);
const rawArea = (mp4, t, [x0, y0, x1, y1]) => {
  const W = 216; const H = 384;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${W}:${H},crop=${Math.round(W * (x1 - x0))}:${Math.round(H * (y1 - y0))}:${Math.round(W * x0)}:${Math.round(H * y0)}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  return measure(buf);
};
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
  await page.selectOption('#import-role', 'broll');
  await page.setInputFiles('#footage-file', path.join(FIX, 'myth.mp4'));
  await page.waitForSelector('.card h3:has-text("myth")', { timeout: 60000 });
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const all = await store.listAssets();
    const a = all.find((x) => x.title === 'talk2');
    const b = all.find((x) => x.title === 'myth');
    const p = await store.createProject({ title: 'Hard days', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { emojis: false };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const F = (sec) => Math.round(sec * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: F(10), start: 0, duration: F(10), zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'broll').clips.push({ id: 'br_1', title: 'Film', assetId: b.id, srcIn: 0, srcOut: F(2.5), start: F(6), duration: F(2.5), zoom: 1, volume: 0 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: 'and they give up', start: F(2), duration: F(2.5), auto: true, kw: 1,
        words: [{ w: 'and', a: 0.05, b: 0.2 }, { w: 'they', a: 0.25, b: 0.45 }, { w: 'give', a: 1.0, b: 1.2, k: 1 }, { w: 'up', a: 1.25, b: 1.4, k: 1 }] },
      { id: 'cap_2', title: 'Caption', text: 'right before they win', start: F(6.2), duration: F(2), auto: true,
        words: [{ w: 'right', a: 0.05, b: 0.3 }, { w: 'before', a: 0.35, b: 0.7 }, { w: 'they', a: 0.75, b: 0.9 }, { w: 'win', a: 0.95, b: 1.3 }] },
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

  // 1. Offered, picked, your colour red.
  const styles = await page.$$eval('#look-style option', (o) => o.map((x) => `${x.value}:${x.textContent}`));
  check(styles.some((s) => /^stack:Cinematic stack/.test(s)), `the Cinematic stack caption style is offered (${styles.length} styles)`);
  await page.selectOption('#look-style', 'stack');
  await settle(page);
  await page.fill('#look-color', '#e5202e');
  await settle(page);
  const L = await look();
  check(L.captionStyle === 'stack' && L.accent === '#E5202E', `picking it saves it, with your colour (${L.captionStyle}, ${L.accent})`);
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));

  // 2. Before the caption; the small words up and the big word still grey; then said, in red.
  await seek(1);
  const none = await previewArea(page, LOW);
  const noneBottom = await previewArea(page, BOTTOM);
  await seek(2 + 1.14);
  const before = await previewArea(page, LOW);
  await shot(page, 'grey.png');
  await seek(2 + 1.9);
  const said = await previewArea(page, LOW);
  const saidBottom = await previewArea(page, BOTTOM);
  await shot(page, 'said.png');
  log('preview', JSON.stringify({ none, before, said }));
  check(none.white < 0.003 && none.red < 0.002, `no caption, no letters (${pct(none.white)} white)`);
  check(before.grey > 0.01 && before.red < 0.003, `the big word is grey before it is said (${pct(before.grey)} grey, ${pct(before.red)} red)`);
  check(said.red > 0.02 && said.red > 5 * before.red, `once said, the key words are in your colour (${pct(said.red)} red)`);
  check(before.white > 0.002 && before.grey > before.red * 3, `the small words are white over it (${pct(before.white)})`);

  // 3. The film fade at the bottom.
  check(saidBottom.luma < noneBottom.luma * 0.8, `a dark fade at the bottom under the words (luma ${noneBottom.luma.toFixed(0)} → ${saidBottom.luma.toFixed(0)})`);

  // 4. Over B-roll, the words move to the top.
  await seek(6.1);
  const baseTop = await previewArea(page, TOP);
  const baseLow = await previewArea(page, LOW);
  await seek(6.2 + 1.6);
  const brTop = await previewArea(page, TOP);
  const brLow = await previewArea(page, LOW);
  await shot(page, 'over-broll.png');
  const up = brTop.white + brTop.red - baseTop.white - baseTop.red;
  const low = Math.abs(brLow.white + brLow.red - baseLow.white - baseLow.red);
  check(up > 0.03 && low < up / 4, `over B-roll the words are at the top (${pct(up)} letters at the top, ${pct(low)} low)`);

  // 5a. In-browser render.
  const r = await page.evaluate(async ({ projectId, LOW, TOP, src }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const measure = new Function(`return ${src}`)();
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 216, height: 384, fit: 'fill' });
    const at = async (t, [x0, y0, x1, y1]) => {
      const w = await sink.getCanvas(t);
      return measure(w.canvas.getContext('2d').getImageData(Math.round(216 * x0), Math.round(384 * y0), Math.round(216 * (x1 - x0)), Math.round(384 * (y1 - y0))).data);
    };
    const res = { verified: out.report.verified, before: await at(3.14, LOW), said: await at(3.9, LOW), top: await at(7.8, TOP) };
    input.dispose();
    return res;
  }, { projectId, LOW, TOP, src: SRC });
  log('browser render:', JSON.stringify(r));
  check(r.verified && r.before.grey > 0.01 && r.said.red > 0.02 && r.top.white + r.top.red > 0.03, `the in-browser render shows the grey big word, then red, then the words up top over B-roll (${pct(r.before.grey)}, ${pct(r.said.red)}, ${pct(r.top.white + r.top.red)})`);

  // 5b. Package → FFmpeg worker.
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const row = page.locator('.render-row', { hasText: 'Hard days' }).first();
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
  const w = { before: [3.02, 3.08, 3.14].map((t) => rawArea(mp4, t, LOW)).sort((x, y) => y.grey - x.grey)[0], said: rawArea(mp4, 3.9, LOW), top: rawArea(mp4, 7.8, TOP) };
  log('worker render:', JSON.stringify(w));
  check(w.before.grey > 0.01 && w.said.red > 0.02 && w.top.white + w.top.red > 0.03, `the FFmpeg worker's render shows them too (${pct(w.before.grey)}, ${pct(w.said.red)}, ${pct(w.top.white + w.top.red)})`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, 'worker-render-sheet.png')]);

  await browser.close();
  if (errors.length) {
    console.log(`\nFAILED (${errors.length}):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nPASS: stacked captions');
})().catch((e) => { console.error(e); process.exit(1); });
