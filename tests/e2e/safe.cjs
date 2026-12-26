const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Relying on the app anytime, anywhere, end to end:
// 1. Settings → Safe and ready shows the four checks (protected, backup, offline, storage).
// 2. "Back up everything" downloads one .creatoros file with the projects and the video in it.
// 3. A fresh browser (a new phone) restores it: the project, its timeline and the video, whole.
// 4. Undo and redo in the editor: buttons and Ctrl+Z / Ctrl+Shift+Z.
// 5. While long work runs, leaving the page asks first; afterwards it doesn't.
// 6. An unexpected error is said out loud, not swallowed.
// 7. Offline: the app opens with no connection, and says so.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'safe');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);
const watch = (page, expected = []) => {
  page.on('pageerror', (e) => { if (!expected.some((x) => e.message.includes(x))) errors.push(`pageerror: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text()) && !expected.some((x) => m.text().includes(x))) errors.push(`console: ${m.text()}`); });
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', acceptDownloads: true });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  watch(page, ['boom: a test error']);
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const fixtureSize = fs.statSync(path.join(FIX, 'talk2.mp4')).size;
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Morning routine', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const n = Math.round(6 * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: 'protect your peace', start: 0, duration: Math.round(2 * fps) },
      { id: 'cap_2', title: 'Caption', text: 'set boundaries', start: Math.round(2 * fps), duration: Math.round(2 * fps) },
    );
    await store.saveTimeline(tl);
    return { projectId: p.id, fps };
  });

  // 1. The checks.
  await page.goto(URL + '#settings');
  await page.waitForSelector('#settings-safe .safe-row');
  const rows = await page.$$eval('#settings-safe .safe-row', (r) => r.map((x) => x.dataset.check));
  check(rows.join(',') === 'protected,backup,offline,storage', `Settings → Safe and ready shows the four checks (${rows.join(', ')})`);
  const backupTitle = await page.textContent('[data-check="backup"] h3');
  check(/No full backup yet/.test(backupTitle), `before any backup it says so (${backupTitle.trim()})`);
  const storageText = await page.textContent('[data-check="storage"]');
  check(/free/.test(storageText), `it shows how much room is left (${storageText.replace(/\s+/g, ' ').trim().slice(0, 80)})`);
  await page.screenshot({ path: path.join(S, 'settings.png'), fullPage: false, clip: await page.$eval('#settings-safe', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: Math.min(r.height, 900) }; }) });

  // 2. Back up everything.
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#safe-backup')]);
  const file = path.join(S, dl.suggestedFilename());
  await dl.saveAs(file);
  const size = fs.statSync(file).size;
  check(/^creator-os-backup-\d{4}-\d{2}-\d{2}\.creatoros$/.test(dl.suggestedFilename()) && size > fixtureSize, `“Back up everything” downloads one file with the video in it (${dl.suggestedFilename()}, ${(size / 1e6).toFixed(1)} MB; the video is ${(fixtureSize / 1e6).toFixed(1)} MB)`);
  await page.waitForFunction(() => /Backed up/.test(document.querySelector('[data-check="backup"] h3')?.textContent || ''));
  check(true, 'and then it says when you last backed up');

  // 3. A new phone restores it.
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx2.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const phone = await ctx2.newPage();
  watch(phone);
  await phone.goto(URL + '#settings');
  await phone.waitForSelector('#restore-file', { state: 'attached' });
  const sw = await phone.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw <= 0, `Safe and ready fits a phone with no sideways scrolling (${sw} px)`);
  await phone.setInputFiles('#restore-file', file);
  await phone.waitForSelector('dialog[open]');
  const ask = await phone.textContent('dialog[open]');
  check(/1 project and 1 file/.test(ask), `it says what the backup holds before restoring (${ask.replace(/\s+/g, ' ').trim().slice(0, 90)})`);
  await phone.click('dialog[open] button:has-text("Restore")');
  await phone.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Restored 1 project/.test(t.textContent)), null, { timeout: 60000 });
  const restored = await phone.evaluate(async (id) => {
    const db = await import('./js/db.js');
    const p = await db.get('projects', id);
    const tl = await db.get('timelines', id);
    const a = (await db.all('assets'))[0];
    const b = a?.blobId ? await db.get('blobs', a.blobId) : null;
    return { title: p?.title, caps: tl?.tracks.find((t) => t.id === 'captions').clips.map((c) => c.text), status: a?.status, size: b?.blob.size };
  }, projectId);
  check(restored.title === 'Morning routine' && restored.caps?.join('|') === 'protect your peace|set boundaries' && restored.size === fixtureSize && restored.status !== 'missing', `a new phone gets the project, its timeline and the whole video back (${JSON.stringify(restored)})`);
  await phone.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await phone.waitForSelector('.preview-canvas');
  await settle(phone, 1500);
  const lit = await phone.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n / (d.length / 16);
  });
  check(lit > 0.2, `and the restored video plays in the editor (${(lit * 100).toFixed(0)}% of the preview lit)`);
  await ctx2.close();

  // 4. Undo and redo.
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#tl-undo');
  check(await page.isDisabled('#tl-undo') && await page.isDisabled('#tl-redo'), 'Undo and Redo start greyed out');
  const caps = () => page.evaluate(async (id) => (await (await import('./js/db.js')).get('timelines', id)).tracks.find((t) => t.id === 'captions').clips.map((c) => c.text).join('|'), projectId);
  await page.click('.clip-captions >> nth=0');
  await page.getByRole('button', { name: 'Remove clip' }).click();
  await settle(page);
  const afterRemove = await caps();
  await page.click('#tl-undo');
  await settle(page);
  const afterUndo = await caps();
  check(afterRemove === 'set boundaries' && afterUndo === 'protect your peace|set boundaries', `Undo brings a removed caption back (${afterRemove} → ${afterUndo})`);
  await page.click('body', { position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+Shift+Z');
  await settle(page);
  const afterRedo = await caps();
  await page.keyboard.press('Control+Z');
  await settle(page);
  const afterKeyUndo = await caps();
  check(afterRedo === 'set boundaries' && afterKeyUndo === 'protect your peace|set boundaries', `Ctrl+Shift+Z redoes and Ctrl+Z undoes (${afterRedo} → ${afterKeyUndo})`);
  const saved = await page.evaluate(async (id) => (await (await import('./js/db.js')).get('timelines', id)).tracks.find((t) => t.id === 'captions').clips.length, projectId);
  check(saved === 2, 'what Undo brings back is saved, not just shown');

  // 5. Leaving while work runs.
  const leave = await page.evaluate(async () => {
    const { runJob } = await import('./js/jobs.js');
    const ask = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    let finish;
    const job = runJob({ station: 'render', type: 'test', label: 'A long render' }, () => new Promise((r) => (finish = r)));
    await new Promise((r) => setTimeout(r, 100));
    const during = ask();
    finish({ summary: 'done' });
    await job;
    return { during, after: ask() };
  });
  check(leave.during && !leave.after, `while a render runs, leaving the page asks first; afterwards it doesn't (${JSON.stringify(leave)})`);

  // 6. Unexpected errors.
  await page.evaluate(() => setTimeout(() => { throw new Error('boom: a test error'); }, 0));
  const said = await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Something went wrong: boom: a test error\. Your work is saved/.test(t.textContent)), null, { timeout: 5000 }).then(() => true, () => false);
  check(said, 'an unexpected error is said out loud (“Something went wrong… Your work is saved”)');

  // 7. Offline.
  await page.goto(URL + '#today');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const card = await page.waitForSelector('#today-safe', { timeout: 8000 }).catch(() => null);
  check(!!card, 'Today shows “Keep your work safe” while something is left to do');
  await ctx.setOffline(true);
  const toldOffline = await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /You are offline/.test(t.textContent)), null, { timeout: 5000 }).then(() => true, () => false);
  check(toldOffline, 'going offline is said, with what keeps working');
  await page.reload();
  await page.waitForSelector('.page-head h1', { timeout: 15000 });
  await page.goto(URL + '#project');
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  const opened = await page.waitForSelector('.preview-canvas', { timeout: 15000 }).then(() => true, () => false);
  check(opened, 'with no connection, the app opens and the project opens in the editor');
  await ctx.setOffline(false);

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All safety checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
