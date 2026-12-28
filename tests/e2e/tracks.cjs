const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Editing on the tracks the way a phone editor does it:
// 1. The playhead stays in the middle; swiping the tracks moves through the video; zoom in/out
//    and Fit change the scale and keep the playhead where it was.
// 2. Shots show their pictures and their sound.
// 3. Tap a clip to pick it: it gets handles. Drag the end handle to trim (the rest of the edit
//    moves up), drag the start handle (the shot stays in place), and a trim snaps to the playhead.
// 4. Drag a caption to move it; drag a shot to another place in the order (its caption goes with it).
// 5. Split at the playhead (button and S key), Duplicate, Delete (and the Delete key), Undo.
// 6. The same on a phone-sized screen, with touch.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'tracks');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 400) => page.waitForTimeout(ms);

async function setup(page) {
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Tracks', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const f = (s) => Math.round(s * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push(
      { id: 'shot1', title: 'One', assetId: a.id, srcIn: 0, srcOut: f(4), start: 0, duration: f(4), zoom: 1, volume: 1 },
      { id: 'shot2', title: 'Two', assetId: a.id, srcIn: f(5), srcOut: f(9), start: f(4), duration: f(4), zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap1', text: 'first line', start: f(0.5), duration: f(1.5), zoom: 1 },
      { id: 'cap2', text: 'second shot', start: f(5), duration: f(1.5), zoom: 1 });
    await store.saveTimeline(tl);
    return { projectId: p.id, fps };
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.tv .clip-main', { timeout: 15000 });
  await settle(page, 600);
  return { projectId, fps };
}

const state = (page) => page.evaluate(async () => {
  const store = await import('./js/store.js');
  const p = (await store.listProjects()).find((x) => x.title === 'Tracks');
  const tl = await store.getTimeline(p.id);
  const pick = (id) => tl.tracks.find((t) => t.id === id).clips.map((c) => ({ id: c.id, start: c.start, duration: c.duration, srcIn: c.srcIn, srcOut: c.srcOut, text: c.text }));
  return { main: pick('main'), caps: pick('captions') };
});
const frameNow = (page) => page.evaluate(() => Number(document.querySelector('.scrub').value));
const box = (page, sel) => page.locator(sel).first().boundingBox();
async function drag(page, from, dx, { touch = false } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + (dx * i) / steps, from.y);
  await page.mouse.up();
  await settle(page, 500);
}

async function wide() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  const { fps } = await setup(page);
  const f = (s) => Math.round(s * fps);

  // 1. Middle playhead, swipe, zoom.
  const ph = await box(page, '.tv-playhead');
  const stage = await box(page, '.tv-stage');
  check(ph && Math.abs(ph.x + ph.width / 2 - (stage.x + stage.width / 2)) < 3, 'the playhead sits in the middle of the tracks');
  await page.evaluate((x) => { const v = document.querySelector('.tv-viewport'); v.scrollLeft = x; v.dispatchEvent(new Event('scroll')); }, 0);
  const z0 = await page.evaluate(() => Number(document.querySelector('#tv-zoom').value));
  await page.click('#tv-zoom-in');
  await page.click('#tv-zoom-in');
  await settle(page, 200);
  const z1 = await page.evaluate(() => Number(document.querySelector('#tv-zoom').value));
  check(z1 > z0, `zoom in makes the tracks bigger (${z0} → ${z1})`);
  await page.evaluate(() => { const v = document.querySelector('.tv-viewport'); v.scrollLeft = 400; });
  await settle(page, 300);
  const fs1 = await frameNow(page);
  check(fs1 > 0, `swiping the tracks moves the playhead (frame ${fs1})`);
  const shotW = (await box(page, '.clip-main')).width;
  await page.click('#tv-fit');
  await settle(page, 200);
  check((await box(page, '.clip-main')).width < shotW, 'Fit shows the whole video again');
  check(Math.abs((await frameNow(page)) - fs1) <= 1, 'zooming keeps the playhead where it was');

  // 2. Pictures and sound.
  await page.waitForFunction(() => document.querySelector('.clip-main .tv-strip img') && document.querySelector('.clip-main .tv-wave'), null, { timeout: 20000 }).catch(() => {});
  check(await page.$('.clip-main .tv-strip img') !== null, 'shots show their pictures along the clip');
  check(await page.$('.clip-main .tv-wave') !== null, 'shots show their sound under the pictures');
  await page.screenshot({ path: path.join(S, 'wide.png') });

  // 3. Pick, trim the end of shot 1 by about 1 s: shot 2 and its caption move up.
  await page.click('.clip-main[data-id="shot1"]');
  await settle(page, 300);
  check(await page.$('.clip-main[data-id="shot1"].selected .tv-h-out') !== null, 'a picked clip gets trim handles');
  let pps = await page.evaluate(() => { const c = document.querySelector('.clip-main[data-id="shot1"]'); return c.getBoundingClientRect().width / 4; });
  let hb = await box(page, '.clip-main[data-id="shot1"] .tv-h-out');
  await drag(page, { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, -pps * 1.0);
  let s = await state(page);
  check(Math.abs(s.main[0].duration - f(3)) <= 2 && s.main[1].start === s.main[0].duration, `trimming the end shortens the shot and the next one moves up (${s.main[0].duration} frames, next at ${s.main[1].start})`);
  check(Math.abs(s.caps[1].start - (f(5) - (f(4) - s.main[0].duration))) <= 1, 'the next shot\'s caption moves with it');
  // Start handle: the shot stays at 0, its source starts later.
  hb = await box(page, '.clip-main[data-id="shot1"] .tv-h-in');
  await drag(page, { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, pps * 0.5);
  s = await state(page);
  check(s.main[0].start === 0 && s.main[0].srcIn > 0, `trimming the start keeps the shot in place (source in ${s.main[0].srcIn})`);
  // Undo the start trim.
  await page.keyboard.press('Control+z');
  await settle(page, 400);
  s = await state(page);
  check(s.main[0].srcIn === 0, 'Undo takes a trim back');

  // 4. Move a caption by dragging it (pick it first); it snaps to the playhead.
  await page.evaluate((fr) => import('./js/screens/project.js').then(() => {}).then(() => { const sc = document.querySelector('.scrub'); sc.value = fr; sc.dispatchEvent(new Event('input')); }), f(2.5));
  await settle(page, 300);
  await page.click('.clip-captions[data-id="cap1"]');
  await settle(page, 300);
  const cb = await box(page, '.clip-captions[data-id="cap1"]');
  pps = cb.width / 1.5;
  await drag(page, { x: cb.x + cb.width / 2, y: cb.y + cb.height / 2 }, pps * 1.9);
  s = await state(page);
  const c1 = s.caps.find((c) => c.id === 'cap1');
  check(Math.abs(c1.start - f(2.4)) <= Math.round(fps * 0.35), `dragging a caption moves it (now at ${(c1.start / fps).toFixed(2)} s)`);
  // Reorder: drag shot 2 before shot 1.
  await page.click('.clip-main[data-id="shot2"]');
  await settle(page, 300);
  const sb = await box(page, '.clip-main[data-id="shot2"]');
  await drag(page, { x: sb.x + sb.width / 2, y: sb.y + 10 }, -sb.width * 1.2);
  s = await state(page);
  check(s.main[0].id === 'shot2' && s.main[0].start === 0, `dragging a shot puts it elsewhere in the order (${s.main.map((c) => c.id).join(', ')})`);
  check(s.caps.find((c) => c.id === 'cap2').start < s.main[0].duration, 'its caption goes with it');
  await page.keyboard.press('Control+z');
  await settle(page, 400);

  // 5. Split, duplicate, delete.
  await page.click('.clip-main[data-id="shot2"]');
  await settle(page, 200);
  await page.evaluate((fr) => { const sc = document.querySelector('.scrub'); sc.value = fr; sc.dispatchEvent(new Event('input')); }, f(5.5));
  await settle(page, 300);
  const before = (await state(page)).main.length;
  await page.click('#tv-split');
  await settle(page, 500);
  s = await state(page);
  check(s.main.length === before + 1, `Split cuts the shot at the playhead (${before} → ${s.main.length} shots)`);
  await page.click('#tv-duplicate');
  await settle(page, 500);
  check((await state(page)).main.length === before + 2, 'Duplicate adds a copy');
  await page.click('#tv-delete');
  await settle(page, 500);
  s = await state(page);
  check(s.main.length === before + 1 && s.main.every((c, i) => i === 0 || c.start === s.main[i - 1].start + s.main[i - 1].duration), 'Delete removes it and leaves no gap');
  await page.click('.clip-main >> nth=0');
  await settle(page, 200);
  await page.locator('.tv-viewport').focus();
  await page.keyboard.press('Delete');
  await settle(page, 500);
  check((await state(page)).main.length === before, 'the Delete key removes the picked clip');
  await page.evaluate((fr) => { const sc = document.querySelector('.scrub'); sc.value = fr; sc.dispatchEvent(new Event('input')); }, f(1));
  await settle(page, 300);
  await page.locator('.tv-viewport').focus();
  await page.keyboard.press('s');
  await settle(page, 500);
  check((await state(page)).main.length === before + 1, 'S splits the shot under the playhead');
  await page.screenshot({ path: path.join(S, 'wide-edited.png') });
  await browser.close();
}

async function phone() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const { fps } = await setup(page);
  // Scroll so the tracks sit right under the video, which stays pinned at the top.
  await page.evaluate(() => {
    const p = document.querySelector('#tl-player').getBoundingClientRect();
    const t = document.querySelector('.tv').getBoundingClientRect();
    window.scrollBy(0, t.top - p.bottom - 8);
  });
  await settle(page, 400);
  const tv = await box(page, '.tv');
  check(tv && tv.width <= 390 && tv.width > 300, `phone: the tracks fit the screen (${Math.round(tv?.width)} px)`);
  const tb = await box(page, '.tv-toolbar');
  check(tb && tb.height < 60, 'phone: the edit buttons are one row');
  // Tap picks a clip.
  const shot = await box(page, '.clip-main[data-id="shot1"]');
  log('phone hit:', await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : 'none'; }, { x: shot.x + shot.width / 2, y: shot.y + shot.height / 2 }), JSON.stringify(shot));
  await page.touchscreen.tap(shot.x + shot.width / 2, shot.y + shot.height / 2);
  await settle(page, 400);
  check(await page.$('.clip-main[data-id="shot1"].selected .tv-h-out') !== null, 'phone: a tap picks the clip and shows its handles');
  const hb = await box(page, '.clip-main[data-id="shot1"] .tv-h-out');
  const hx = hb.x + hb.width / 2;
  const hy = hb.y + hb.height / 2;
  const width0 = shot.width;
  // A touch drag on the handle (pointer events from a touch).
  await page.evaluate(async ({ hx, hy, dx }) => {
    const el = document.elementFromPoint(hx, hy);
    const ev = (type, x) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: hy, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    ev('pointerdown', hx);
    for (let i = 1; i <= 6; i++) ev('pointermove', hx + (dx * i) / 6);
    ev('pointerup', hx + dx);
  }, { hx, hy, dx: -width0 / 4 });
  await settle(page, 600);
  const s = await state(page);
  check(Math.abs(s.main[0].duration - Math.round(3 * fps)) <= 3, `phone: dragging the handle trims the shot (${(s.main[0].duration / fps).toFixed(2)} s)`);
  await page.screenshot({ path: path.join(S, 'phone.png') });
  await browser.close();
}

(async () => {
  try {
    await wide();
    await phone();
  } catch (e) {
    errors.push(`crash: ${e.stack || e.message}`);
  }
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All track editing checks passed.');
})();
