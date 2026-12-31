const { chromium, devices } = require('playwright');
const path = require('path');
// Importing a large video on the Make screen finishes (it used to stop part-way).
// BIG_FILE: path to a large video (e.g. an 8-minute 1080×1920 recording, ~850 MB).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FILE = process.env.BIG_FILE;
const LIMIT = Number(process.env.BIG_LIMIT || 900) * 1000;
(async () => {
  // A browser profile on disk, like yours: a private window keeps storage in memory and
  // refuses a video this size (QuotaExceededError), which a normal window doesn't.
  const fs = require('fs');
  const dir = (fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true }), fs.mkdtempSync(path.join(__dirname, 'out', 'big-import-')));
  const ctx = await chromium.launchPersistentContext(dir, { ...devices[process.env.BIG_DEVICE || 'Desktop Chrome'] });
  const browser = { close: async () => { await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
  await ctx.route(/^https:\/\//, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (/error|warn/i.test(m.type())) console.log(`console.${m.type()}`, m.text().slice(0, 300)); });
  await page.goto(`${URL}#/make`);
  await page.waitForSelector('#make-drop', { timeout: 30000 });
  const t0 = Date.now();
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
  await ch.setFiles(FILE);
  let last = '';
  let lastChange = Date.now();
  let ok = false;
  while (Date.now() - t0 < LIMIT) {
    await page.waitForTimeout(2000);
    const st = await page.evaluate(() => ({ msg: document.querySelector('#make-importing')?.textContent || '', chosen: !document.querySelector('#make-chosen')?.hidden }));
    if (st.msg !== last) {
      console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${st.msg || '(done)'}`);
      last = st.msg;
      lastChange = Date.now();
    }
    if (st.chosen && !st.msg) { ok = true; break; }
    if (Date.now() - lastChange > 180000) { console.log('STUCK: no progress for 3 minutes'); break; }
  }
  const sec = ((Date.now() - t0) / 1000).toFixed(0);
  const asset = await page.evaluate(() => import('./js/store.js').then((s) => s.listAssets()).then((a) => a.map((x) => ({ t: x.title, d: x.durationSec, w: x.width, h: x.height, size: x.size }))));
  console.log('assets:', JSON.stringify(asset));
  console.log(ok ? `\nPASS: a ${path.basename(FILE)} imported in ${sec} s` : `\nFAIL: the import didn't finish (${sec} s)`);
  await browser.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
