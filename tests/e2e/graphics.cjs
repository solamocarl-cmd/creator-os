const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Motion graphics like the reference creators, in the editor:
// 1. An icon tile pops in on a word with a picture, over the chest; the caption steps aside.
// 2. Big words: the lead-in in white, the strong word big in the accent colour.
// 3. Pick another icon in the inspector; edit the big words (a | starts the coloured line).
// 4. + Icon at the playhead takes the icon of the word said there; + Big words takes the words.
// 5. The same on a phone-sized screen.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'graphics');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 400) => page.waitForTimeout(ms);
const ACCENT = '#2EE6C8';

async function setup(page) {
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { fps } = await page.evaluate(async (accent) => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Graphics', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { captionStyle: 'word', accent, keyWords: true };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const f = (s) => Math.round(s * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'shot1', title: 'One', assetId: a.id, srcIn: 0, srcOut: f(8), start: 0, duration: f(8), zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap1', text: 'eat more protein', start: f(0.5), duration: f(2.5), zoom: 1, auto: true, words: [{ w: 'eat', a: 0, b: 0.4 }, { w: 'more', a: 0.4, b: 0.8 }, { w: 'protein', a: 0.8, b: 1.4 }] },
      { id: 'icon1', role: 'icon', icon: 'food', text: 'protein', title: 'Icon: Food', start: f(1.2), duration: f(1.5), zoom: 1 },
      { id: 'cap2', text: 'protect your sleep', start: f(3.5), duration: f(2.5), zoom: 1, auto: true, words: [{ w: 'protect', a: 0, b: 0.5 }, { w: 'your', a: 0.5, b: 0.8 }, { w: 'sleep', a: 0.8, b: 1.3 }] },
      { id: 'big1', role: 'big', text: 'protect your | sleep', title: 'Big words', start: f(3.5), duration: f(2), zoom: 1, words: [{ w: 'protect', a: 0, b: 0.5 }, { w: 'your', a: 0.5, b: 0.8 }, { w: 'sleep', a: 0.8, b: 1.3 }] });
    await store.saveTimeline(tl);
    await import('./js/state.js').then(({ state }) => state.openProject(p.id, 'timeline'));
    return { fps };
  }, ACCENT);
  await page.waitForSelector('.tv .clip-main', { timeout: 15000 });
  await settle(page, 700);
  return { fps };
}

const seek = async (page, sec, fps) => {
  await page.$eval('.scrub', (el, f) => { el.value = String(f); el.dispatchEvent(new Event('input', { bubbles: true })); }, Math.round(sec * fps));
  await settle(page, 500);
};
// Share of pixels in a region (fractions of the canvas) that match a test.
const share = (page, [x, y, w, h], test) => page.$eval('.preview-canvas', (c, a) => {
  const d = c.getContext('2d').getImageData(Math.round(c.width * a.x), Math.round(c.height * a.y), Math.round(c.width * a.w), Math.round(c.height * a.h)).data;
  const fn = new Function('r', 'g', 'b', `return ${a.test}`);
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (fn(d[i], d[i + 1], d[i + 2])) n++;
  return n / (d.length / 4);
}, { x, y, w, h, test });
const IS_ACCENT = 'g > 150 && b > 120 && r < 140 && g - r > 60'; // #2EE6C8-ish
const IS_WHITE = 'r > 235 && g > 235 && b > 235';
const caps = (page) => page.evaluate(async () => {
  const store = await import('./js/store.js');
  const p = (await store.listProjects()).find((x) => x.title === 'Graphics');
  const tl = await store.getTimeline(p.id);
  return tl.tracks.find((t) => t.id === 'captions').clips.map((c) => ({ id: c.id, role: c.role || '', icon: c.icon || '', text: c.text, start: c.start, words: c.words?.length || 0 }));
});

// Tap a clip on the tracks where you would: seek near it, bring the tracks into view, tap it.
async function tapClip(page, sel, sec, fps, phone) {
  await seek(page, sec, fps);
  await page.evaluate((phone) => {
    const t = document.querySelector('.tv').getBoundingClientRect();
    if (phone) {
      const p = document.querySelector('#tl-player').getBoundingClientRect();
      window.scrollBy(0, t.top - p.bottom - 8);
    } else window.scrollBy(0, t.top - 120);
  }, phone);
  await settle(page, 300);
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no ${sel} on the tracks`);
  const x = b.x + Math.min(b.width / 2, 20);
  const y = b.y + b.height / 2;
  // A notice (toast) at the bottom of the screen can sit over the tracks for a few seconds.
  await page.waitForFunction(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.toasts'), { x, y }, { timeout: 12000 }).catch(() => {});
  const hit = await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : 'none'; }, { x, y });
  if (phone) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await settle(page, 400);
  const picked = await page.locator('.tv .clip.selected').evaluateAll((els) => els.map((e) => e.dataset.id).join(','));
  log(`tap ${sel}: hit ${hit}, picked ${picked || 'nothing'}`);
}

async function run(browser, { phone = false } = {}) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true } : { viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  const tag = phone ? 'phone' : 'wide';
  const { fps } = await setup(page);

  // 1. The caption shows before the icon; while the icon is up, the tile shows and the caption steps aside.
  await seek(page, 0.9, fps);
  const boxBefore = await share(page, [0.3, 0.58, 0.4, 0.07], IS_WHITE);
  check(boxBefore > 0.08, `${tag}: the one-word caption shows before the icon (${boxBefore.toFixed(2)} white)`);
  await seek(page, 2.0, fps);
  await page.locator('.canvas-wrap').screenshot({ path: path.join(S, `${tag}-icon.png`) });
  const glow = await share(page, [0.3, 0.55, 0.4, 0.2], IS_ACCENT);
  const boxDuring = await share(page, [0.3, 0.58, 0.4, 0.07], IS_WHITE);
  check(glow > 0.01, `${tag}: the icon tile glows in the accent colour over the chest (${glow.toFixed(3)})`);
  check(boxDuring < boxBefore / 2, `${tag}: the caption steps aside while the icon is up (${boxDuring.toFixed(2)} white)`);
  const iconColour = await share(page, [0.4, 0.58, 0.2, 0.1], 'r > 200 && g > 120 && g < 210 && b < 120'); // the bowl (orange)
  check(iconColour > 0.02, `${tag}: the food icon is drawn (${iconColour.toFixed(3)})`);

  // 2. Big words: white lead-in, the strong word big in the accent colour.
  await seek(page, 5.0, fps);
  await page.locator('.canvas-wrap').screenshot({ path: path.join(S, `${tag}-big.png`) });
  const top = await share(page, [0.1, 0.47, 0.8, 0.06], IS_WHITE);
  const bottom = await share(page, [0.1, 0.53, 0.8, 0.1], 'g > 150 && b > 120 && r < 200 && g - r > 30');
  check(top > 0.04, `${tag}: the lead-in line is white (${top.toFixed(3)})`);
  check(bottom > 0.06, `${tag}: the strong word is big in the accent colour (${bottom.toFixed(3)})`);

  // 3. Pick another icon; edit the big words.
  check(await page.locator('.tv-lane-graphics .clip.role-icon').count() === 1 && await page.locator('.tv-lane-captions .clip.role-icon').count() === 0, `${tag}: icons and big words have their own Graphics lane`);
  check(await page.locator('.tv .clip.overlap').count() === 0, `${tag}: nothing is marked as overlapping`);
  await tapClip(page, '.tv .clip.role-icon', 1.3, fps, phone);
  await page.waitForSelector('#icon-pick', { timeout: 5000 });
  await page.selectOption('#icon-pick', 'moon');
  await settle(page, 600);
  let c = await caps(page);
  check(c.find((x) => x.id === 'icon1')?.icon === 'moon', `${tag}: picking Moon changes the icon`);
  await tapClip(page, '.tv .clip.role-big', 3.6, fps, phone);
  await page.waitForSelector('#big-help', { timeout: 5000 });
  await page.fill('#cap-text', 'protect your | sleep');
  await page.$eval('#cap-text', (el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await settle(page, 500);
  c = await caps(page);
  check(c.find((x) => x.id === 'big1')?.words === 3, `${tag}: re-typing the same words with the | keeps their timing`);

  // 4. + Icon at the playhead takes the word said there; + Big words takes the words.
  await seek(page, 1.4, fps);
  const before = (await caps(page)).length;
  await page.click('#add-icon');
  await settle(page, 600);
  c = await caps(page);
  const added = c.filter((x) => x.role === 'icon' && x.id !== 'icon1');
  check(c.length === before + 1 && added.length === 1, `${tag}: + Icon adds one icon`);
  check(added[0]?.icon === 'food' && added[0]?.text === 'protein', `${tag}: it is the icon of the word said there (${added[0]?.icon}/${added[0]?.text})`);
  await page.click('#add-big');
  await settle(page, 600);
  c = await caps(page);
  const big2 = c.find((x) => x.role === 'big' && x.id !== 'big1');
  check(big2 && /eat more \| protein/.test(big2.text), `${tag}: + Big words takes the words said there (${big2?.text})`);
  check(await page.locator('#icon-pick, #big-help').count() >= 1, `${tag}: the new graphic is picked in the inspector`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser);
    await run(browser, { phone: true });
  } catch (e) {
    errors.push(`crashed: ${e.message}`);
  }
  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nAll graphics checks passed.');
})();
