const { chromium } = require('playwright');
const path = require('path');
// How fast the editor opens a Quick Post edit, and how smoothly its preview plays (frames
// drawn per second), on a real recording. node tests/e2e/editor-speed.cjs <video> (npm run serve)
const URL = process.env.APP_URL || 'http://localhost:8000/';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/^https:\/\/(?!localhost|huggingface|cdn-lfs|cas-)/, (r) => r.abort());
  // Count composited frames: every frame starts with a black fill of the whole canvas.
  await ctx.addInitScript(() => {
    self.__frames = 0;
    const orig = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
      if (x === 0 && y === 0 && w === this.canvas.width && h === this.canvas.height && this.fillStyle === '#000000') self.__frames++;
      return orig.call(this, x, y, w, h);
    };
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(URL + '#quick');
  await page.waitForSelector('#quick-file');
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#quick-file')]);
  await ch.setFiles(path.resolve(process.argv[2]));
  await page.waitForSelector('.quick-chosen', { timeout: 120000 });
  const id = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const { makePost } = await import('./js/autopilot.js');
    const src = (await all('assets')).find((a) => a.kind === 'video');
    const r = await makePost(src, { formatId: 'tip', lengthSec: 15, watchFirst: true });
    return r.projectId;
  });
  for (let i = 0; i < 2; i++) {
    await page.goto(URL + '#today');
    await page.waitForSelector('#view:not([aria-busy])');
    const t0 = Date.now();
    await page.evaluate(async (pid) => { const { state } = await import('./js/state.js'); state.openProject ? state.openProject(pid, 'timeline') : ((state.projectId = pid), (location.hash = '#project')); }, id);
    await page.waitForFunction(() => document.title.startsWith('Project') && document.querySelector('#view:not([aria-busy]) canvas'), null, { timeout: 60000, polling: 20 });
    const open = Date.now() - t0;
    await page.waitForTimeout(1500);
    const f0 = await page.evaluate(() => self.__frames);
    await page.keyboard.press('Space');
    const t1 = Date.now();
    await page.waitForTimeout(4000);
    const f1 = await page.evaluate(() => self.__frames);
    await page.keyboard.press('Space');
    console.log(`open ${i + 1}: ${open} ms; preview plays at ${((f1 - f0) / ((Date.now() - t1) / 1000)).toFixed(1)} frames a second`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
