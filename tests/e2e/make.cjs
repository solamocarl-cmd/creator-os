const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
// The one simple path, on a phone: drop a video, pick a look (or copy a video you like), it
// edits itself, watch it, try another look, make the video.
//   npm run serve, then node tests/e2e/make.cjs
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'make');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

// Picks a look card wherever it is (the suggested ones, or under “See all looks”).
async function pickLook(page, id) {
  if (!(await page.isVisible(`.look-card[data-look="${id}"]`))) {
    if (await page.isHidden('#make-all')) await page.click('#make-all-btn');
    await page.waitForSelector(`#make-all .look-card[data-look="${id}"]`, { state: 'visible', timeout: 10000 });
  }
  await page.click(`.look-card[data-look="${id}"] >> visible=true`);
  await page.waitForSelector(`.look-card[data-look="${id}"].is-on`, { timeout: 5000 });
}

async function choose(page, button, file) {
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click(button)]);
  await ch.setFiles(file);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });

  // 1. The app opens on Make.
  await page.goto(URL);
  await page.waitForSelector('#make-drop');
  check(/Make a video/.test(await page.textContent('#view h1')), 'the app opens on “Make a video”');
  const nav = await page.$$eval('.nav-item', (els) => els.map((e) => e.dataset.nav));
  check(nav.join(',') === 'make,templates,today,projects,more', `five tabs: ${nav.join(', ')}`);
  check(await page.locator('.nav-item[data-nav="make"].active').count() === 1, 'Make is the active tab');
  check(await page.isDisabled('#make-go') && /Add your video first/.test(await page.textContent('#make-go-why')), 'Edit my video says why it can’t start yet');
  check(await page.locator('#make-suggested .look-card').count() === 3, 'three looks are suggested before there is a video');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 1, `no sideways scrolling on a phone (${wide} px)`);
  await page.screenshot({ path: path.join(S, '1-empty.png'), fullPage: true });

  // 2. Your video.
  await choose(page, '#make-drop', path.join(F, 'speech.mp4'));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 60000 });
  check(/speech/.test(await page.textContent('#make-chosen')), 'the video is added and shown');
  check(!(await page.isDisabled('#make-go')), 'Edit my video can start');
  const lit = await page.$eval('#make-suggested .look-card canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n / (d.length / 4);
  });
  check(lit > 0.3, `each look shows a picture of what it does (${Math.round(lit * 100)}% lit)`);

  // 3. Copy a video you like.
  await choose(page, '#make-copy', path.join(F, 'reference.mp4'));
  await page.waitForFunction(() => /Copied|Couldn’t/.test(document.querySelector('#make-copy-status')?.textContent || ''), null, { timeout: 120000 });
  const copied = await page.textContent('#make-copy-status');
  log('copy:', copied);
  check(/^Copied/.test(copied), 'a video you like is copied into a look');
  await page.waitForSelector('#make-mine .look-card.is-on', { timeout: 5000 }).catch(() => {});
  check(await page.locator('#make-mine .look-card.is-on').count() === 1, 'and that look is picked');

  // 4. Pick a look, edit.
  await pickLook(page, 'fitness').catch(() => {});
  check(await page.locator('.look-card[data-look="fitness"].is-on').count() === 1, 'tapping a look picks it');
  await page.click('.choice[data-length="15"]');
  await page.waitForSelector('.choice[data-length="15"].is-on', { timeout: 5000 });
  check(/Fitness tip look, 15 s/.test(await page.textContent('#make-go-why')), `the button says what it will do (${await page.textContent('#make-go-why')})`);
  await page.screenshot({ path: path.join(S, '2-ready.png'), fullPage: true });
  const t0 = Date.now();
  await page.click('#make-go');
  await page.waitForSelector('#make-progress:not([hidden]) .make-stage', { timeout: 10000 });
  check(await page.locator('#make-progress .make-stage').count() === 4, 'progress shows four plain steps');
  await page.waitForSelector('#watch', { timeout: 600000 });
  const first = Date.now() - t0;
  log(`first edit: ${(first / 1000).toFixed(1)} s`);
  check(!!(await page.$('#watch-play')) && !!(await page.$('#watch-make')), 'the edit is ready to watch, with “make the video”');
  const proj1 = await page.$eval('#watch', (e) => e.dataset.project);
  const look1 = await page.evaluate(async (id) => (await (await import('./js/db.js')).get('projects', id)).look, proj1);
  check(look1.captionStyle === 'fitness' && look1.editStyle === 'creator-explainer', `the edit is in the Fitness look (${look1.captionStyle}, ${look1.editStyle})`);
  await page.screenshot({ path: path.join(S, '3-watch.png'), fullPage: true });

  // 5. Try another look: faster, the video is already listened to.
  await page.click('#make-another-look');
  await pickLook(page, 'minimal');
  const t1 = Date.now();
  await page.click('#make-go');
  await page.waitForFunction((old) => document.querySelector('#watch')?.dataset.project && document.querySelector('#watch').dataset.project !== old, proj1, { timeout: 600000 });
  const second = Date.now() - t1;
  log(`another look: ${(second / 1000).toFixed(1)} s`);
  check(second < first * 0.7, 'another look is quicker than the first edit');
  const proj2 = await page.$eval('#watch', (e) => e.dataset.project);
  const look2 = await page.evaluate(async (id) => (await (await import('./js/db.js')).get('projects', id)).look, proj2);
  check(look2.editStyle === 'glass-ui' && look2.captionStyle === 'boxed', `and it is in the new look, its own style and captions (${look2.editStyle}, ${look2.captionStyle})`);

  // 6. Make the video.
  await page.click('#watch-make');
  await page.waitForSelector('#make-results .post-card', { timeout: 600000 });
  const card = await page.textContent('#make-results');
  check(/Download|Share|Save/i.test(card), 'the finished video can be downloaded or shared');
  const vid = await page.$eval('#make-results video', (v) => v.src).catch(() => null);
  check(!!vid, 'and it plays right there');
  await page.screenshot({ path: path.join(S, '4-done.png'), fullPage: true });

  // 7. More holds everything else.
  await page.click('.nav-item[data-nav="more"]');
  await page.waitForSelector('.more-grid');
  const tools = await page.$$eval('.more-item', (els) => els.map((e) => e.dataset.tool));
  check(['today', 'projects', 'quick', 'footage', 'reference', 'dna', 'studio', 'render', 'settings'].every((t) => tools.includes(t)), 'More lists every other tool');

  await browser.close();
  if (errors.length) {
    console.log('ERRORS:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('No page errors. All make checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
