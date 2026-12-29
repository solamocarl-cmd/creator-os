const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// The friendlier bits: the Studio guide, the "?" help sheet, drop-anywhere with its
// "What is this file?" question, toasts with a next step, the room's props, and phone nav.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const assets = (page) => page.evaluate(async () => (await (await import('./js/db.js')).all('assets')).map((a) => ({ title: a.title, role: a.role })));

// Fires dragenter/dragover (and drop unless hover) on an element, carrying a fixture file.
async function dropFile(page, selector, { fixture, name, type, hover = false }) {
  await page.evaluate(async ({ selector, fixture, name, type, hover }) => {
    const el = document.querySelector(selector);
    const r = el.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.items.add(new File([await (await fetch(fixture)).blob()], name, { type }));
    const o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: dt };
    el.dispatchEvent(new DragEvent('dragenter', o));
    el.dispatchEvent(new DragEvent('dragover', o));
    if (!hover) el.dispatchEvent(new DragEvent('drop', o));
  }, { selector, fixture, name, type, hover });
}

// Finds a canvas point whose hover target matches, by sweeping the canvas.
async function findOnCanvas(page, want) {
  return page.evaluate((want) => {
    const c = document.querySelector('.studio-canvas');
    const r = c.getBoundingClientRect();
    for (let y = 0.05; y < 0.98; y += 0.01) {
      for (let x = 0.02; x < 0.98; x += 0.005) {
        // Whole pixels: a click's coordinates are rounded, a pointer move's aren't.
        const at = { bubbles: true, clientX: Math.round(r.left + x * r.width), clientY: Math.round(r.top + y * r.height) };
        c.dispatchEvent(new PointerEvent('pointermove', at));
        if (c.dataset.under === want) return { x: at.clientX, y: at.clientY };
      }
    }
    return null;
  }, want);
}

// Clicks the canvas at a page point (works even when that spot is scrolled out of view).
const clickCanvas = (page, p) => page.evaluate((p) => {
  const c = document.querySelector('.studio-canvas');
  const at = { bubbles: true, clientX: p.x, clientY: p.y };
  c.dispatchEvent(new PointerEvent('pointermove', at));
  c.dispatchEvent(new MouseEvent('click', at));
}, p);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#studio');
  await page.waitForSelector('.studio-canvas');
  await page.waitForSelector('#guide');

  // The guide starts at step 1 with a button for it.
  check(await page.locator('#guide .guide-step.is-next #guide-recording').count() === 1, 'the guide starts with "Add your recording"');
  check(/0 of 5 done/.test(await page.locator('#guide').textContent()), 'the guide shows 0 of 5 done');
  await page.screenshot({ path: path.join(S, 'friendly-guide.png') });

  // The guide button opens a file picker and adds the file as your recording.
  const chooser = page.waitForEvent('filechooser');
  await page.click('#guide-recording');
  await (await chooser).setFiles(path.join(__dirname, 'fixtures', 'talk2.mp4'));
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Added “talk2” as your recording/.test(t.textContent)), null, { timeout: 60000 });
  check((await assets(page)).some((a) => a.title === 'talk2' && a.role === 'source'), 'the guide adds the video as your recording');
  check(await page.locator('.toast .toast-action', { hasText: 'Make a blueprint' }).count() > 0, 'the toast offers the next step');
  await page.waitForFunction(() => /1 of 5 done/.test(document.querySelector('#guide')?.textContent || ''), null, { timeout: 10000 });
  check(await page.locator('#guide-reference').count() === 1, 'the guide moves on to the reference step');
  await page.locator('.guide-step.is-next button', { hasText: 'Skip this' }).click();
  await page.waitForSelector('#guide-blueprint');
  check(true, 'the optional reference step can be skipped');

  // "?" opens help for this screen; Close shuts it.
  await page.keyboard.press('?');
  await page.waitForSelector('dialog[open] >> text=Help: The Studio');
  check(true, '"?" opens help for the Studio');
  await page.screenshot({ path: path.join(S, 'friendly-help.png') });
  await page.locator('dialog[open] .btn-primary', { hasText: 'Close' }).click();
  await page.click('#help-btn');
  await page.waitForSelector('dialog[open] >> text=Help: The Studio');
  check(true, 'the ? button opens help too');
  await page.locator('dialog[open] .btn-primary', { hasText: 'Close' }).click();

  // Drop anywhere: a file dragged over the page shows the overlay; dropping asks what it is.
  await page.goto(URL + '#footage');
  await page.waitForSelector('#view h1');
  await dropFile(page, '#view h1', { fixture: 'tests/e2e/fixtures/reference.mp4', name: 'reference.mp4', type: 'video/mp4', hover: true });
  check(await page.locator('.drop-overlay.on').count() === 1, 'dragging a file over the app shows the drop overlay');
  await page.screenshot({ path: path.join(S, 'friendly-drop-overlay.png') });
  await dropFile(page, '#view h1', { fixture: 'tests/e2e/fixtures/reference.mp4', name: 'reference.mp4', type: 'video/mp4' });
  await page.waitForSelector('dialog[open] >> text=What is this file?');
  check(await page.locator('.drop-overlay.on').count() === 0, 'the overlay goes away on drop');
  const primary = await page.locator('dialog[open] .btn-primary').textContent();
  check(primary.trim() === 'B-roll', `with a recording already added, the guess is B-roll (${primary.trim()})`);
  await page.screenshot({ path: path.join(S, 'friendly-role.png') });
  await page.locator('dialog[open]').getByRole('button', { name: 'A reference' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /as a reference/.test(t.textContent)), null, { timeout: 60000 });
  check((await assets(page)).some((a) => a.title === 'reference' && a.role === 'reference'), 'the dropped file is added in the chosen role');
  await page.locator('.toast .toast-action', { hasText: 'Measure it' }).last().click();
  await page.waitForURL(/#reference/);
  check(true, 'the toast\'s Measure it opens the Reference Lab');

  // "/" focuses the footage search.
  await page.goto(URL + '#footage');
  await page.waitForSelector('#view input[type="search"]');
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('/');
  check(await page.evaluate(() => document.activeElement?.type === 'search'), '"/" focuses the search box');

  // The room's props: the lamp switches, the cat wakes, the trophies explain themselves.
  await page.goto(URL + '#studio');
  await page.waitForSelector('.studio-canvas');
  await page.waitForTimeout(500);
  const lamp = await findOnCanvas(page, 'prop:lamp');
  check(!!lamp, 'the lamp can be pointed at');
  if (lamp) {
    const was = await page.evaluate(() => localStorage.getItem('creator-os:lamp'));
    await clickCanvas(page, lamp);
    const now = await page.evaluate(() => localStorage.getItem('creator-os:lamp'));
    check(was !== now, `clicking the lamp switches it (${was} → ${now})`);
  }
  const cat = await findOnCanvas(page, 'prop:cat');
  check(!!cat, 'Byte the cat can be pointed at');
  if (cat) {
    await clickCanvas(page, cat);
    await page.waitForTimeout(150);
    await page.locator('.studio-canvas').screenshot({ path: path.join(S, 'friendly-cat.png') });
  }
  const trophies = await findOnCanvas(page, 'prop:trophies');
  check(!!trophies, 'the trophy shelf can be pointed at');
  if (trophies) {
    await clickCanvas(page, trophies);
    await page.waitForFunction(() => location.hash.startsWith('#render'), null, { timeout: 5000 });
    check(true, 'clicking the trophies opens Render');
  }

  // Phone: short nav labels, and the help button fits in the top bar.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const mp = await phone.newPage();
  mp.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(URL + '#studio');
  await mp.waitForSelector('#guide');
  const labels = await mp.$$eval('#nav .nav-short', (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent));
  check(labels.join(',') === 'Make,Templates,Today,Projects,More', `phone nav uses short labels (${labels.join(', ')})`);
  const fits = await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  check(fits, 'no sideways scrolling on a phone');
  const help = await mp.$eval('#help-btn', (b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.width > 0; });
  check(help, 'the help button is visible on a phone');
  await mp.screenshot({ path: path.join(S, 'friendly-phone.png') });
  await phone.close();

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All friendliness checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
