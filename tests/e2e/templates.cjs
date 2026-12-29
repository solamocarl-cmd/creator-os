const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
// Templates: the formats for fitness, motivation and life advice, each with a preview that
// plays its motion graphics. Browse and filter them, watch one bigger, play them over your own
// video, use one with a recording (a real edit of a "myth… fact…" recording), record with its
// script, and put one on a video you already made. Wide, then on a phone.
//   npm run serve, then node tests/e2e/templates.cjs
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'templates');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 300) => page.waitForTimeout(ms);

// A fingerprint of what a canvas shows, and how much of it is lit.
const look = (page, sel) => page.$eval(sel, (c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0;
  let lit = 0;
  for (let i = 0; i < d.length; i += 4 * 97) h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) lit++;
  return { h, lit: lit / (d.length / 4) };
});
const db = (page, store, key) => page.evaluate(async ({ store, key }) => (await import('./js/db.js')).get(store, key), { store, key });

async function browse(page, tag, phone) {
  await page.goto(`${URL}#templates`);
  await page.waitForSelector('.tpl-card');
  check(await page.locator('.nav-item[data-nav="templates"]').count() === 1, `${tag}: Templates is in the navigation`);
  check(await page.locator('.nav-item[data-nav="templates"].active').count() === 1, `${tag}: and active`);
  const n = await page.locator('.tpl-card').count();
  check(n >= 10, `${tag}: ${n} templates`);
  for (const [niche, min] of [['fitness', 4], ['motivation', 3], ['advice', 3]]) {
    await page.click(`.tpl-tabs [data-niche="${niche}"]`);
    await settle(page, 200);
    const shown = await page.$$eval('.tpl-card', (cs) => cs.map((c) => c.dataset.niche));
    check(shown.length >= min && shown.every((x) => x === niche), `${tag}: the ${niche} tab shows ${shown.length} ${niche} templates`);
  }
  await page.click('.tpl-tabs [data-niche="all"]');
  await page.waitForFunction((n) => document.querySelectorAll('.tpl-card').length === n, n);
  const lists = await page.$$eval('.tpl-card .tpl-motion', (ls) => ls.map((l) => l.children.length));
  check(lists.every((k) => k >= 4), `${tag}: each lists its motion graphics (${Math.min(...lists)}–${Math.max(...lists)} each)`);
  // The first preview plays: its picture changes and has something in it.
  const first = '.tpl-card:first-child .tpl-canvas';
  await page.locator(first).scrollIntoViewIfNeeded();
  await settle(page, 700);
  const a = await look(page, first);
  await settle(page, 900);
  const b = await look(page, first);
  check(a.h !== b.h, `${tag}: the preview plays by itself`);
  check(b.lit > 0.04, `${tag}: and shows its graphics (${Math.round(b.lit * 100)}% bright)`);
  if (phone) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, `${tag}: no sideways scrolling (${wide} px)`);
  }
  await page.screenshot({ path: path.join(S, `${tag}-grid.png`) });

  // Watch bigger: plays, pauses, scrubs, shows what to say.
  await page.click('.tpl-card[data-template="fit-myth"] .tpl-screen');
  await page.waitForSelector('#tpl-watch[open]');
  await settle(page, 600);
  const w1 = await look(page, '.tpl-big-canvas');
  await settle(page, 700);
  const w2 = await look(page, '.tpl-big-canvas');
  check(w1.h !== w2.h, `${tag}: the big preview plays`);
  await page.click('#tpl-big-play');
  await settle(page, 150);
  const p1 = await look(page, '.tpl-big-canvas');
  await settle(page, 600);
  const p2 = await look(page, '.tpl-big-canvas');
  check(p1.h === p2.h && /Play/.test(await page.textContent('#tpl-big-play')), `${tag}: Pause stops it`);
  // To the fact card: the green tick is there.
  await page.$eval('#tpl-big-scrub', (el) => { el.value = '440'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await settle(page, 300);
  const green = await page.$eval('.tpl-big-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 150 && d[i] < 120 && d[i + 2] < 140) n++;
    return n / (d.length / 4);
  });
  check(green > 0.002, `${tag}: scrubbing to the fact shows its tick (${(green * 100).toFixed(2)}% green)`);
  check(/\d+\.\d \/ \d+\.\d s/.test(await page.textContent('#tpl-big-time')), `${tag}: the time is shown`);
  check(await page.locator('#tpl-script li').count() >= 4, `${tag}: what to say is listed`);
  await page.screenshot({ path: path.join(S, `${tag}-watch.png`) });
  if (phone) {
    const fits = await page.$eval('#tpl-watch', (d) => d.getBoundingClientRect().right <= innerWidth + 1);
    check(fits, `${tag}: the big preview fits the phone`);
  }
  await page.click('#tpl-close');
  check(await page.locator('#tpl-watch').count() === 0, `${tag}: it closes`);
}

async function wide() {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await browse(page, 'wide', false);

  // Use with my video: Make opens with the template, its script, and the look picked.
  await page.click('.tpl-card[data-template="fit-myth"] .tpl-use');
  await page.waitForSelector('#make-template:not([hidden])');
  check(/Myth vs fact/.test(await page.textContent('#make-template')), 'Make shows the template');
  check(await page.locator('#make-template .tpl-script li').count() >= 4, 'with what to say');
  check(await page.locator('.look-card[data-look="tpl:fit-myth"].is-on').count() === 1, 'and its look is picked');
  // Record with the script: the teleprompter has it.
  await page.click('#make-record');
  await page.waitForSelector('.rec-dialog[open] .rec-script');
  check(/Myth: ___/.test(await page.inputValue('.rec-script')), 'recording here puts its script on the teleprompter');
  await page.click('.rec-close');
  await page.waitForSelector('.rec-dialog', { state: 'detached' }).catch(() => {});

  // A recording that follows the script, edited with the template.
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
  await ch.setFiles(path.join(F, 'myth.mp4'));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 60000 });
  check(/Myth vs fact/.test(await page.textContent('#make-go-why')), `the button says the template (${await page.textContent('#make-go-why')})`);
  await page.click('#make-go');
  await page.waitForSelector('#watch', { timeout: 600000 });
  const pid = await page.$eval('#watch', (e) => e.dataset.project);
  const proj = await db(page, 'projects', pid);
  check(proj.template === 'fit-myth' && proj.look.template === 'fit-myth', 'the video is made with the template');
  check(proj.look.chapterLabel === 'MYTH VS FACT' && proj.look.captionStyle === 'bold' && proj.look.titleLook === 'headline', `in its look (${proj.look.captionStyle}, ${proj.look.chapterLabel})`);
  const tl = await db(page, 'timelines', pid);
  const cards = tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => c.role === 'chapter');
  log('cards:', cards.map((c) => `${c.chip}: ${c.text}`).join(' | '));
  log('tracks:', tl.tracks.map((t) => `${t.id}:${t.clips.length}`).join(' '), 'transcript:', (await db(page, 'transcripts', (await db(page, 'assets', tl.tracks.find((t) => t.id === 'main').clips[0]?.assetId))?.id))?.text?.slice(0, 200));
  log('captions:', tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => c.role !== 'chapter').slice(0, 8).map((c) => `${c.role || 'cap'}@${(c.start / 30).toFixed(1)}+${(c.duration / 30).toFixed(1)} ${c.text}`).join(' | '));
  check(cards.filter((c) => c.chip === 'MYTH').length >= 1 && cards.filter((c) => c.chip === 'FACT').length >= 1, `it heard “myth” and “fact”: ${cards.length} cards`);
  const fx = tl.tracks.find((t) => t.id === 'fx').clips.map((c) => c.addon);
  log('animations:', fx.join(', '));
  check(fx.includes('cross') && fx.includes('check'), 'a cross on the myth, a tick on the fact');
  check(fx.includes('follow'), 'and Follow at the end');
  // Watch the edit to its first MYTH card: the card and its red cross are drawn over the video.
  const myth = cards.find((c) => c.chip === 'MYTH');
  const rate = proj.rate.num / proj.rate.den;
  const at = myth.start / rate + 0.9;
  await page.click('#watch-play');
  await page.waitForFunction((at) => {
    const m = /^(\d+):(\d+):(\d+):(\d+)/.exec(document.querySelector('#watch-time')?.textContent || '');
    return m && (+m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 30) >= at;
  }, at, { timeout: 60000 });
  await page.click('#watch-play');
  await settle(page, 200);
  const shown = await page.evaluate(async ({ pid, at }) => {
    const { overlaysAt } = await import('./js/look.js');
    const { get } = await import('./js/db.js');
    const p = await get('projects', pid);
    const t = await get('timelines', pid);
    return overlaysAt(t, Math.round(at * p.rate.num / p.rate.den), p.rate).map((o) => o.role === 'addon' ? `addon:${o.addon || o.id}` : `${o.role}:${o.chip || ''}`);
  }, { pid, at });
  await page.locator('#watch-canvas').screenshot({ path: path.join(S, 'wide-made-myth.png') });
  log(`watched to ${at.toFixed(1)} s:`, shown.join(', '));
  check(shown.includes('chapter:MYTH') && shown.some((x) => /cross/.test(x)), 'watching the edit, the myth card shows with its cross');
  await page.screenshot({ path: path.join(S, 'wide-made.png'), fullPage: true });

  // Previews over your own video.
  await page.goto(`${URL}#templates`);
  await page.waitForSelector('.tpl-card');
  const stand = await look(page, '.tpl-card:first-child .tpl-canvas');
  const opts = await page.$$eval('#tpl-bg option', (os) => os.map((o) => o.value).filter(Boolean));
  check(opts.length >= 1, 'your video can be the preview’s picture');
  await page.selectOption('#tpl-bg', opts[0]);
  await settle(page, 1500);
  const onMine = await look(page, '.tpl-card:first-child .tpl-canvas');
  check(onMine.h !== stand.h, 'the previews play over it');
  await page.screenshot({ path: path.join(S, 'wide-on-my-video.png') });

  // Put a template on a video you already made.
  await page.selectOption('.tpl-card[data-template="mot-truth"] .tpl-onto', pid);
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Hard truth template/.test(t.textContent)), null, { timeout: 15000 })
    .catch(async (e) => { log('toasts:', await page.$$eval('.toast', (ts) => ts.map((t) => t.textContent))); throw e; });
  const p2 = await db(page, 'projects', pid);
  check(p2.template === 'mot-truth' && p2.look.captionStyle === 'motivation' && p2.look.chapterLabel === 'HARD TRUTH', 'a video you made takes another template');
  const tl2 = await db(page, 'timelines', pid);
  const fx2 = tl2.tracks.find((t) => t.id === 'fx').clips.map((c) => c.addon);
  check(fx2.includes('like') && !fx2.includes('follow'), `its own animations replace the old template’s (${fx2.join(', ')})`);
  const versions = await page.evaluate(async (id) => (await (await import('./js/store.js')).listTimelineVersions(id)).map((v) => v.note), pid);
  // (Saved as it was; when that edit is already a version, that one is it.)
  const kept = await page.evaluate(async (id) => (await (await import('./js/store.js')).listTimelineVersions(id)).map((v) => (v.timeline.tracks.find((t) => t.id === 'fx')?.clips || []).map((c) => c.addon).join(',')), pid);
  check(kept.some((a) => a.includes('follow') && !a.includes('like')), `the edit before it is kept as a version (${versions.length} versions)`);
  await browser.close();
}

async function phone() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await browse(page, 'phone', true);
  const navW = await page.$$eval('.nav-item', (els) => els.map((e) => e.getBoundingClientRect().width));
  check(navW.length === 5 && navW.every((w) => w >= 70), `five tabs fit the phone (${navW.map(Math.round).join(', ')} px)`);
  await browser.close();
}

(async () => {
  for (const run of [wide, phone]) {
    try {
      await run();
    } catch (e) {
      errors.push(`crashed: ${e.message}\n${e.stack}`);
    }
  }
  console.log(errors.length ? `\n${errors.length} problem(s):\n- ${errors.join('\n- ')}` : '\nAll template checks passed.');
  process.exit(errors.length ? 1 : 0);
})();
