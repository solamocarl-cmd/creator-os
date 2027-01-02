const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Reference from a pasted link: TikTok with player sync (a stand-in player that posts
// TikTok-style time messages), Instagram with the manual clock, then a blueprint that
// follows the tapped pacing. Platform pages are stubbed; nothing goes to the real sites.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
const FX = path.join(__dirname, 'fixtures');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
// A pasted link opens the recorder first (to copy the whole video); tapping the cuts is its
// other choice.
async function tapInstead(p) {
  await p.waitForSelector('dialog[open] #rec-tap', { timeout: 20000 });
  await p.click('#rec-tap');
  await p.waitForSelector('dialog.tapper[open] #tap-status', { timeout: 20000 });
}

// Plays a 6 s "video" in real time, reporting like TikTok's embedded player.
const TIKTOK_PLAYER = `<!doctype html><body style="margin:0;background:#111;color:#fff;font:14px sans-serif">
<p style="padding:20px">Stand-in TikTok player</p><script>
const send = (type, value) => parent.postMessage({ type, value, 'x-tiktok-player': true }, '*');
send('onPlayerReady', {});
setTimeout(() => {
  const t0 = window.t0 = performance.now();
  send('onStateChange', 1);
  const iv = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    if (t >= 6) { clearInterval(iv); send('onCurrentTime', { currentTime: 6, duration: 6 }); send('onStateChange', 0); return; }
    send('onCurrentTime', { currentTime: t, duration: 6 });
  }, 250);
}, 400);
</script></body>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const external = [];
  // Playwright tries the newest route first, so this catch-all goes in before the stubs.
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => {
    external.push(r.request().url());
    r.abort();
  });
  await ctx.route(/^https:\/\/(www\.)?tiktok\.com\/oembed/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ title: 'Five fast cuts\n#edit', author_unique_id: 'pace.lab', embed_product_id: '7312345678901234567' }) }));
  await ctx.route(/^https:\/\/www\.tiktok\.com\/player\/v1\//, (r) => r.fulfill({ contentType: 'text/html', body: TIKTOK_PLAYER }));
  await ctx.route(/^https:\/\/www\.instagram\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: '<body style="background:#222;color:#fff">Stand-in Instagram embed</body>' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });

  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-link');

  // A bad link explains itself.
  await page.fill('#ref-link', 'https://www.youtube.com/watch?v=abc');
  await page.click('#ref-link-add');
  await page.waitForSelector('.toast-error');
  check(/TikTok, Instagram or Facebook/.test(await page.locator('.toast-error').last().textContent()), 'unsupported link gets a clear message');

  // TikTok short link, resolved by oEmbed, timed by the player's own clock.
  await page.fill('#ref-link', 'Look at this edit https://vm.tiktok.com/ZMabc123/ 🔥');
  await page.click('#ref-link-add');
  await tapInstead(page);
  const src = await page.getAttribute('.tapper-frame', 'src');
  check(src.startsWith('https://www.tiktok.com/player/v1/7312345678901234567?'), `TikTok embed uses the resolved id (${src.slice(0, 60)}…)`);
  await page.waitForFunction(() => /Synced with TikTok/.test(document.querySelector('#tap-status').textContent), null, { timeout: 5000 });
  log('synced to player');
  // Tap when the stand-in player's own playback reaches each cut.
  const player = page.frames().find((f) => /\/player\/v1\//.test(f.url()));
  for (const sec of [1.5, 3, 4.5]) {
    await player.waitForFunction((s) => window.t0 && (performance.now() - window.t0) / 1000 >= s, sec, { polling: 10 });
    await page.click('#tap-cut');
  }
  await page.keyboard.press('c'); // an accidental double tap is merged on save
  await page.waitForFunction(() => /Video ended/.test(document.querySelector('#tap-status').textContent), null, { timeout: 8000 });
  await page.screenshot({ path: path.join(S, 'tapper-tiktok.png') });
  check((await page.textContent('#tap-count')) === '4 cuts', 'four taps recorded before merging');
  await page.click('#tap-save');
  await page.waitForSelector('dialog.tapper', { state: 'detached' });
  const tk = await page.evaluate(async () => {
    const db = await import('./js/db.js');
    const a = (await db.all('assets')).find((x) => x.platform === 'tiktok');
    return { asset: a, an: await db.get('analyses', a.id) };
  });
  log('tiktok cuts', tk.an.cuts.join(', '), 'duration', tk.an.durationSec);
  check(tk.asset.title === 'Five fast cuts' && tk.asset.author === '@pace.lab', 'title and author from oEmbed');
  check(tk.an.durationSec === 6 && tk.an.clock === 'player', 'duration from the player clock');
  check(tk.an.cuts.length === 3 && [1.5, 3, 4.5].every((c, i) => Math.abs(tk.an.cuts[i] - c) < 0.45), 'tapped cuts within ±0.45 s of the real ones');
  check(Math.abs(tk.an.avgShotSec - 1.5) < 0.01, 'average shot 1.5 s');
  await page.waitForSelector('.panel-title:text("Reference profile")');
  check(await page.isVisible('#ref-retap'), 'Tap again offered for a link');
  check(/TikTok link · @pace\.lab · 0:06/.test(await page.textContent('.panel .mono')), 'profile shows the timed length');
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(S, 'reference-link.png'), fullPage: true });
  check(!(await page.isVisible('.evidence-wrap')), 'no empty evidence section for a link');
  check(!(await page.isVisible('#ref-untapped')), 'a tapped link is not called untapped');
  // A link saved with no cuts tapped: one long shot. Said plainly, with no styles matched to it.
  await page.evaluate(async (id) => {
    const db = await import('./js/db.js');
    const a = await db.get('analyses', id);
    await db.put('analyses', { ...a, cuts: [], shots: [{ start: 0, end: a.durationSec }], shotCount: 1, avgShotSec: a.durationSec, medianShotSec: a.durationSec, cutsPerMin: 0, firstCutSec: null });
    (await import('./js/state.js')).state.refId = id;
  }, tk.asset.id);
  await page.goto(URL + '#today');
  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-untapped');
  const untapped = await page.textContent('#ref-untapped');
  check(/No cuts tapped yet/.test(untapped) && /Copy a video you like/.test(untapped), 'an untapped link says nothing is copied, and how to copy the whole look');
  check((await page.locator('text=Closest editing styles').count()) === 0, 'and no 0% style matches');
  check((await page.locator('.chart-title:text("Shot lengths")').count()) === 0, 'and no one-bar shot chart');
  await page.screenshot({ path: path.join(S, 'reference-untapped.png'), fullPage: true });
  await page.evaluate(async (an) => (await import('./js/db.js')).put('analyses', an), tk.an);

  // Instagram reel, manual clock.
  await page.fill('#ref-link', 'https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=xyz');
  await page.press('#ref-link', 'Enter');
  await tapInstead(page);
  check((await page.getAttribute('.tapper-frame', 'src')) === 'https://www.instagram.com/reel/C1a2B3c4D5e/embed/', 'Instagram embed URL');
  check(await page.isVisible('#tap-start'), 'manual clock controls shown');
  await page.click('#tap-start');
  const m0 = Date.now();
  for (const sec of [1, 2]) {
    await page.waitForTimeout(m0 + sec * 1000 - Date.now());
    await page.click('#tap-cut');
  }
  await page.waitForTimeout(m0 + 3000 - Date.now());
  await page.click('#tap-end');
  await page.click('.tapper-tick >> nth=1'); // remove a tap by clicking it…
  check((await page.textContent('#tap-count')) === '1 cut', 'clicking a tick removes it');
  await page.keyboard.press('z'); // …and undo
  check((await page.textContent('#tap-count')) === '0 cuts', 'undo removes the last cut');
  await page.click('#tap-reset');
  await page.click('#tap-start');
  const m1 = Date.now();
  for (const sec of [1, 2]) {
    await page.waitForTimeout(m1 + sec * 1000 - Date.now());
    await page.click('#tap-cut');
  }
  await page.waitForTimeout(m1 + 3000 - Date.now());
  await page.click('#tap-end');
  await page.screenshot({ path: path.join(S, 'tapper-instagram.png') });
  await page.click('#tap-save');
  await page.waitForSelector('dialog.tapper', { state: 'detached' });
  const ig = await page.evaluate(async () => {
    const db = await import('./js/db.js');
    const a = (await db.all('assets')).find((x) => x.platform === 'instagram');
    return { asset: a, an: await db.get('analyses', a.id) };
  });
  log('instagram cuts', ig.an.cuts.join(', '), 'duration', ig.an.durationSec);
  check(ig.an.clock === 'manual' && Math.abs(ig.an.durationSec - 3) < 0.3 && ig.an.shotCount === 3, 'manual clock: 3 shots in about 3 s');

  // Blueprint following the Instagram reference.
  await page.setInputFiles('#src-upload', path.join(FX, 'speech.mp4'));
  await page.waitForFunction(() => document.querySelector('#src-asset').value !== '', null, { timeout: 30000 });
  check((await page.inputValue('#ref-asset')) === ig.asset.id, 'Instagram link selected as the reference');
  await page.click('#measure-btn');
  await page.waitForSelector('#create-bp', { timeout: 120000 });
  check(!(await page.isVisible('dialog.tapper')), 'measuring reuses the saved taps');
  const preview = await page.textContent('#dir-match + *, .form .muted.small').catch(() => '');
  log('direction preview', preview);
  check(/measured average shot of 1\.0s|measured average shot of 0\.9s|measured average shot of 1\.1s/.test(await page.textContent('.form')), 'blueprint aims for the tapped average shot');
  await page.click('#create-bp');
  await page.waitForSelector('.suggestions .sugg', { timeout: 60000 });
  const snap = await page.evaluate(async () => {
    const db = await import('./js/db.js');
    const bp = (await db.all('blueprints')).at(-1);
    return bp.referenceSnapshot;
  });
  check(snap && snap.avgShotSec === ig.an.avgShotSec, 'blueprint stores the tapped reference pacing');

  // Library shows link cards.
  await page.goto(URL + '#footage');
  await page.waitForSelector('.card-thumb.is-link');
  check((await page.locator('.card', { hasText: 'Open on TikTok' }).count()) === 1, 'TikTok link card in the library');
  await page.waitForTimeout(900); // let the page's entrance animation finish
  await page.screenshot({ path: path.join(S, 'footage-links.png') });

  // Phone: the tap screen fits.
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.route(/^https:\/\/(?!localhost)/, (r) => r.fulfill({ contentType: 'text/html', body: '<body style="background:#222"></body>' }));
  const mp = await phone.newPage();
  mp.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(URL + '#reference');
  await mp.waitForSelector('#ref-link');
  await mp.fill('#ref-link', 'https://www.facebook.com/somepage/videos/1234567890123456/');
  await mp.click('#ref-link-add');
  await mp.waitForSelector('dialog[open] #rec-tap', { timeout: 20000 });
  check(await mp.isVisible('#rec-cannot'), 'on a phone the recorder says it can’t record here, and offers the other ways');
  await mp.click('#rec-tap');
  await mp.waitForSelector('dialog.tapper[open] #tap-status', { timeout: 20000 });
  const fit = await mp.evaluate(() => {
    const d = document.querySelector('dialog.tapper');
    const cut = document.querySelector('#tap-cut').getBoundingClientRect();
    return { dw: d.getBoundingClientRect().width, sw: d.scrollWidth, cw: d.clientWidth, cutBottom: cut.bottom, vh: innerHeight };
  });
  log('phone tapper', JSON.stringify(fit));
  check(fit.dw <= 390 && fit.sw <= fit.cw + 1, 'tap screen fits a phone without sideways scrolling');
  check(fit.cutBottom <= fit.vh, 'CUT button visible without scrolling on a phone');
  await mp.screenshot({ path: path.join(S, 'tapper-phone.png') });
  await mp.tap('#tap-cut');
  check(/Clock running/.test(await mp.textContent('#tap-status')), 'first tap on a phone starts the clock');
  await phone.close();

  check(!external.some((u) => /tiktok|instagram|facebook/.test(u) && !/fbcdn|facebook\.com\/plugins/.test(u)), `no unexpected requests to the platforms (${external.length} other external blocked)`);
  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All link checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
