const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Designer edits, end to end, on a real talking-head clip:
// 1. The editor offers the five designer caption styles; each draws its key word in its own
//    colour (white, orange, red, green, light blue) where the reference has it.
// 2. Each style's frame: the rounded card on black (editorial), the blue halo (cosmic).
// 3. A page (role 'scene') covers the picture in the style's palette while it is up.
// 4. The in-browser render and the FFmpeg worker's render show the same (red serif, editorial).
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'designer');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);
const pct = (x) => `${(x * 100).toFixed(1)}%`;

const CAP_AT = 1; // the caption starts at 1 s; "discipline" is said 1.1 s in
const KEY_T = CAP_AT + 1.1 + 0.7;
const PAGE_AT = 5.5;
const PAGE_T = PAGE_AT + 1.4;
const MID = [0.05, 0.4, 0.95, 0.9];
const LEFT = [0, 0.3, 0.025, 0.7];
const TOPBAND = [0.2, 0.0, 0.8, 0.1];
const ALL = [0.08, 0.15, 0.92, 0.85];
const SUBLINE = [0.1, 0.64, 0.9, 0.76]; // the cosmic subtitle line
// Pixel classes, by colour. (Self-contained: it also runs in the page.)
function measure(d) {
  const o = { white: 0, orange: 0, red: 0, green: 0, sky: 0, black: 0, cream: 0, night: 0, blue: 0 };
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
    if (r > 230 && g > 230 && b > 230) o.white++;
    if (r > 200 && g > 110 && g < 200 && b > 60 && b < 160 && r - b > 70) o.orange++;
    if (r > 150 && g < 70 && b < 90) o.red++;
    if (g > 140 && r < 120 && b < 150 && g - r > 60) o.green++;
    if (b > 200 && r > 100 && r < 210 && g > 140 && g < 225 && b - r > 30) o.sky++;
    if (r < 14 && g < 14 && b < 14) o.black++;
    if (r > 222 && g > 216 && b > 200 && r - b > 6 && r - b < 45) o.cream++;
    if (b > 35 && b - r > 30 && b - g > 15 && r < 90) o.night++;
    o.blue += (b - r) / 255;
  }
  for (const k of Object.keys(o)) o[k] /= n;
  return o;
}
const SRC = measure.toString();
const previewArea = (page, box) => page.$eval('.preview-canvas', (c, [box, src]) => {
  const [x0, y0, x1, y1] = box;
  const d = c.getContext('2d').getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.max(1, Math.round(c.width * (x1 - x0))), Math.max(1, Math.round(c.height * (y1 - y0)))).data;
  return new Function(`return ${src}`)()(d);
}, [box, SRC]);
const rawArea = (mp4, t, [x0, y0, x1, y1]) => {
  const W = 216; const H = 384;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${W}:${H},crop=${Math.max(1, Math.round(W * (x1 - x0)))}:${Math.max(1, Math.round(H * (y1 - y0)))}:${Math.round(W * x0)}:${Math.round(H * y0)}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  return measure(buf);
};
const shot = async (page, name) => page.screenshot({ path: path.join(S, name), clip: await page.$eval('.preview-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }), fullPage: true });

// What each style shows: its key-word colour, and its page.
const STYLES = [
  { id: 'kinetic', key: (m) => m.white, keyName: 'white', page: (m) => m.black, pageName: 'a dark page' },
  { id: 'glow', key: (m) => m.orange, keyName: 'orange', page: (m) => m.cream, pageName: 'a cream paper page' },
  { id: 'serif', key: (m) => m.red, keyName: 'red', page: (m) => m.red, pageName: 'a red question page' },
  { id: 'editorial', key: (m) => m.green, keyName: 'green', page: (m) => m.black, pageName: 'a black statement page' },
  { id: 'cosmic', area: SUBLINE, key: (m) => m.sky, keyName: 'light blue', page: (m) => m.night, pageName: 'a night-sky page' },
];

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
  const { projectId, fps } = await page.evaluate(async ({ CAP_AT, PAGE_AT }) => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Discipline', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { emojis: false };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const F = (sec) => Math.round(sec * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: F(10), start: 0, duration: F(10), zoom: 1, volume: 1 });
    const said = (txt, at, key) => txt.split(' ').map((w, i) => ({ w, a: at[i], b: at[i] + 0.2, ...(w === key ? { k: 1 } : {}) }));
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: "here's how to build discipline every day", start: F(CAP_AT), duration: F(3), auto: true, kw: 1,
        words: said("here's how to build discipline every day", [0.05, 0.3, 0.55, 0.8, 1.1, 1.6, 1.9], 'discipline') },
      { id: 'scene_1', title: 'Page', role: 'scene', scene: 'question', text: 'how do I stay consistent', start: F(PAGE_AT), duration: F(2.6), kw: 1,
        words: said('how do I stay consistent', [0.1, 0.3, 0.45, 0.6, 0.85], 'consistent') },
    );
    await store.saveTimeline(tl);
    return { projectId: p.id, fps };
  }, { CAP_AT, PAGE_AT });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  await settle(page, 800);
  const seek = async (sec) => {
    await page.$eval('.scrub', (s, f) => { s.value = String(f); s.dispatchEvent(new Event('input')); }, Math.round(sec * fps));
    await settle(page, 600);
  };
  const look = () => page.evaluate(async (id) => (await (await import('./js/store.js')).get('projects', id)).look, projectId);
  const offered = await page.$$eval('#look-style option', (o) => o.map((x) => x.value));
  check(STYLES.every((s) => offered.includes(s.id)), `the editor offers the five designer styles (${offered.length} styles)`);
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));

  // A baseline: the plain bold style, before any caption.
  await page.selectOption('#look-style', 'bold');
  await settle(page);
  await seek(0.5);
  const base = { mid: await previewArea(page, MID), left: await previewArea(page, LEFT), top: await previewArea(page, TOPBAND), all: await previewArea(page, ALL) };
  await seek(KEY_T);
  const baseKey = await previewArea(page, MID);
  const baseSub = await previewArea(page, SUBLINE);

  for (const s of STYLES) {
    await page.selectOption('#look-style', s.id);
    await settle(page);
    check((await look()).captionStyle === s.id, `${s.id}: picked and saved`);
    await seek(KEY_T);
    const k = await previewArea(page, s.area || MID);
    await shot(page, `${s.id}-caption.png`);
    const gain = s.key(k) - s.key(s.area ? baseSub : baseKey);
    check(gain > 0.004, `${s.id}: the key word in ${s.keyName} (${pct(s.key(k))} vs ${pct(s.key(s.area ? baseSub : baseKey))} with bold)`);
    if (s.id === 'editorial') {
      const left = await previewArea(page, LEFT);
      check(left.black > 0.9 && base.left.black < 0.5, `editorial: the video in a rounded card on black (${pct(left.black)} black at the edge)`);
    }
    if (s.id === 'cosmic') {
      const top = await previewArea(page, TOPBAND);
      check(top.blue > base.top.blue + 0.04, `cosmic: a blue halo at the top (${top.blue.toFixed(3)} vs ${base.top.blue.toFixed(3)})`);
    }
    await seek(PAGE_T);
    const p = await previewArea(page, ALL);
    await shot(page, `${s.id}-page.png`);
    check(s.page(p) > 0.45 && s.page(p) > s.page(base.all) + 0.3, `${s.id}: ${s.pageName} covers the picture (${pct(s.page(p))})`);
  }

  // In-browser render and the FFmpeg worker, for two styles.
  for (const id of ['serif', 'editorial']) {
    const st = STYLES.find((x) => x.id === id);
    await page.goto(URL);
    await page.evaluate(async ({ projectId, id }) => {
      const store = await import('./js/store.js');
      const p = await store.get('projects', projectId);
      p.look = { ...(p.look || {}), captionStyle: id, emojis: false };
      await store.saveProject(p);
    }, { projectId, id });
    const r = await page.evaluate(async ({ projectId, MID, ALL, LEFT, KEY_T, PAGE_T, src }) => {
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
        return measure(w.canvas.getContext('2d').getImageData(Math.round(216 * x0), Math.round(384 * y0), Math.max(1, Math.round(216 * (x1 - x0))), Math.max(1, Math.round(384 * (y1 - y0)))).data);
      };
      const res = { verified: out.report.verified, key: await at(KEY_T, MID), page: await at(PAGE_T, ALL), left: await at(KEY_T, LEFT) };
      input.dispose();
      return res;
    }, { projectId, MID, ALL, LEFT, KEY_T, PAGE_T, src: SRC });
    log(`${id} browser render:`, JSON.stringify({ key: st.key(r.key), page: st.page(r.page), left: r.left.black }));
    check(r.verified && st.key(r.key) > 0.004 && st.page(r.page) > 0.45 && (id !== 'editorial' || r.left.black > 0.85), `${id}: the in-browser render shows the ${st.keyName} key word and ${st.pageName} (${pct(st.key(r.key))}, ${pct(st.page(r.page))})`);

    await page.goto(URL + '#render');
    await page.waitForSelector('.render-row');
    const row = page.locator('.render-row', { hasText: 'Discipline' }).first();
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      row.getByRole('button', { name: 'Export package with media' }).click(),
    ]);
    const dir = path.join(S, id);
    fs.mkdirSync(dir, { recursive: true });
    const zipPath = path.join(dir, dl.suggestedFilename());
    await dl.saveAs(zipPath);
    const out = path.join(dir, 'unz');
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
    const folder = path.join(out, fs.readdirSync(out)[0]);
    execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
    const mp4 = path.join(folder, 'renders', fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.mp4')));
    const w = { key: rawArea(mp4, KEY_T, MID), page: rawArea(mp4, PAGE_T, ALL), left: rawArea(mp4, KEY_T, LEFT) };
    log(`${id} worker render:`, JSON.stringify({ key: st.key(w.key), page: st.page(w.page), left: w.left.black }));
    check(st.key(w.key) > 0.004 && st.page(w.page) > 0.45 && (id !== 'editorial' || w.left.black > 0.85), `${id}: the FFmpeg worker's render shows them too (${pct(st.key(w.key))}, ${pct(st.page(w.page))})`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, `${id}-worker-sheet.png`)]);
  }

  await browser.close();
  if (errors.length) {
    console.log(`\nFAILED (${errors.length}):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nPASS: designer edits');
})().catch((e) => { console.error(e); process.exit(1); });
