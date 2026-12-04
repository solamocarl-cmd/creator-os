const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Drag and drop onto the studio's computers: each bot takes the files its station handles,
// refuses the rest with a reason, and touch screens get a "Give a file" button instead.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
const FX = path.join(__dirname, 'fixtures');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const IDX = { reference: 0, script: 1, director: 2, scout: 3, editor: 4, render: 5, qa: 6 };

// Fires dragenter, dragover and (unless hover) drop at a computer, the way a browser does.
async function dropOn(page, station, { fixture, name, type, text, json, hover = false, at } = {}) {
  await page.evaluate(async ({ idx, fixture, name, type, text, json, hover, at }) => {
    const { monitorAnchor } = await import('./js/studio.js');
    const { STATIONS } = await import('./js/jobs.js');
    const c = document.querySelector('.studio-canvas');
    const r = c.getBoundingClientRect();
    const p = at || monitorAnchor(idx, STATIONS.length);
    const opts = (dt) => ({ bubbles: true, cancelable: true, clientX: r.left + p.x * r.width, clientY: r.top + p.y * r.height, dataTransfer: dt });
    const dt = new DataTransfer();
    if (fixture) dt.items.add(new File([await (await fetch(fixture)).blob()], name, { type }));
    if (json) dt.items.add(new File([JSON.stringify(json)], name, { type: 'application/json' }));
    if (text) dt.setData('text/uri-list', text);
    c.dispatchEvent(new DragEvent('dragenter', opts(dt)));
    c.dispatchEvent(new DragEvent('dragover', opts(dt)));
    if (!hover) c.dispatchEvent(new DragEvent('drop', opts(dt)));
  }, { idx: IDX[station], fixture, name, type, text, json, hover, at });
}
const lastToast = (page) => page.locator('.toast').last().textContent();
const assets = (page) => page.evaluate(async () => (await (await import('./js/db.js')).all('assets')).map((a) => ({ id: a.id, title: a.title, role: a.role, kind: a.kind })));
const jobs = (page) => page.evaluate(async () => (await (await import('./js/db.js')).all('jobs')).map((j) => ({ station: j.station, type: j.type, status: j.status, label: j.label })));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  // Newest route wins: block the outside world first, then stub Instagram's embed.
  await ctx.route(/^https:\/\/(?!localhost)(?!huggingface\.co)(?!cdn-lfs)(?!cas-bridge)/, (r) => r.abort());
  await ctx.route(/^https:\/\/www\.instagram\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: '<body style="background:#222"></body>' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#studio');
  await page.waitForSelector('.studio-canvas');
  await page.waitForTimeout(600);

  // Hovering a file over Lens's computer lights it up.
  await dropOn(page, 'reference', { fixture: 'tests/e2e/fixtures/reference.mp4', name: 'reference.mp4', type: 'video/mp4', hover: true });
  await page.waitForTimeout(300);
  await page.locator('.studio-canvas').screenshot({ path: path.join(S, 'studio-drag.png') });
  check(await page.evaluate(() => document.querySelector('.studio-hint-drop')?.offsetParent !== null), 'desktop hint mentions dragging files onto computers');

  // Lens: a reference video is imported and measured.
  await dropOn(page, 'reference', { fixture: 'tests/e2e/fixtures/reference.mp4', name: 'reference.mp4', type: 'video/mp4' });
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /^Lens: “reference” has \d+ shots/.test(t.textContent)), null, { timeout: 120000 });
  let A = await assets(page);
  check(A.some((a) => a.title === 'reference' && a.role === 'reference'), 'Lens imports a dropped video as a reference');
  check((await jobs(page)).some((j) => j.station === 'reference' && j.type === 'analyze' && j.status === 'succeeded'), 'Lens measured it');

  // Scout: audio becomes music; a text file is refused.
  await dropOn(page, 'scout', { fixture: 'tests/e2e/fixtures/music.m4a', name: 'music.m4a', type: 'audio/mp4' });
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /^Scout added “music”/.test(t.textContent)), null, { timeout: 60000 });
  check((await assets(page)).some((a) => a.title === 'music' && a.role === 'music'), 'Scout adds dropped audio as music');
  await dropOn(page, 'scout', { json: { hello: 1 }, name: 'notes.json' });
  await page.waitForSelector('.toast-error');
  check(/Scout takes video and audio files/.test(await page.locator('.toast-error').last().textContent()), 'Scout refuses a non-media file with a reason');

  // Reel: a backup isn't a render report; a render report for an unknown project explains itself.
  await dropOn(page, 'render', { json: { format: 'creator-os-backup', stores: {} }, name: 'backup.json' });
  await page.waitForFunction(() => /workspace backup/.test([...document.querySelectorAll('.toast-error')].at(-1)?.textContent || ''));
  check(true, 'Reel points a backup to Restore from backup');
  await dropOn(page, 'qa', { fixture: 'tests/e2e/fixtures/music.m4a', name: 'music.m4a', type: 'audio/mp4' });
  await page.waitForFunction(() => /Check takes render reports/.test([...document.querySelectorAll('.toast-error')].at(-1)?.textContent || ''));
  check(true, 'Check refuses footage and says what it takes');

  // Lens takes a link too: the tap screen opens.
  await dropOn(page, 'reference', { text: 'https://www.instagram.com/reel/C1a2B3c4D5e/' });
  await page.waitForSelector('dialog.tapper[open]');
  check(true, 'a link dropped on Lens opens the tap screen');
  await page.click('#tap-cancel');
  await dropOn(page, 'editor', { text: 'https://www.instagram.com/reel/C1a2B3c4D5e/' });
  await page.waitForFunction(() => /doesn't take links/.test([...document.querySelectorAll('.toast-error')].at(-1)?.textContent || ''));
  check(true, 'other bots point links to Lens');

  // Dropping between computers does nothing harmful; dropping off the canvas doesn't leave the app.
  await dropOn(page, 'scout', { fixture: 'tests/e2e/fixtures/music.m4a', name: 'music.m4a', type: 'audio/mp4', at: { x: 0.5, y: 0.95 } });
  const before = (await assets(page)).length;
  await page.evaluate(async () => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'x.mp4', { type: 'video/mp4' }));
    const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
    document.querySelector('.roster').dispatchEvent(ev);
    window.__strayPrevented = ev.defaultPrevented;
  });
  check(await page.evaluate(() => window.__strayPrevented), 'a stray drop on the page is caught (the browser won\'t open the file)');
  // Off the computers, the app asks what the file is; Cancel adds nothing.
  await page.waitForSelector('dialog[open] >> text=What is this file?');
  check(true, 'a drop anywhere else asks what the file is');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(300);
  check((await assets(page)).length === before, 'cancelling the question imports nothing');

  // Quill: imports the recording and starts transcribing it.
  await dropOn(page, 'script', { fixture: 'tests/e2e/fixtures/speech.mp4', name: 'speech.mp4', type: 'video/mp4' });
  // (waitForFunction would treat an async check as instantly true, so poll from here.)
  for (let i = 0; i < 200 && !(await jobs(page)).some((j) => j.station === 'script' && j.type === 'transcribe'); i++) await page.waitForTimeout(300);
  A = await assets(page);
  check(A.some((a) => a.title === 'speech' && a.role === 'source'), 'Quill imports a dropped recording as your original');
  check((await jobs(page)).some((j) => j.station === 'script' && j.type === 'transcribe'), 'Quill starts a transcription job');

  // Cue: a recording goes to the Reference Lab, ready for a blueprint.
  await dropOn(page, 'director', { fixture: 'tests/e2e/fixtures/talk2.mp4', name: 'talk2.mp4', type: 'video/mp4' });
  await page.waitForURL(/#reference/, { timeout: 60000 });
  await page.waitForSelector('#src-asset');
  const src = await page.$eval('#src-asset', (s) => s.options[s.selectedIndex].text);
  check(src === 'talk2', `Cue opens the Reference Lab with the recording chosen (${src})`);

  // Phone: no drag and drop, so the bot card offers "Give a file".
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const mp = await phone.newPage();
  mp.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(URL + '#studio');
  await mp.waitForSelector('.studio-canvas');
  check(await mp.evaluate(() => document.querySelector('.studio-hint-give')?.offsetParent !== null), 'touch hint mentions Give a file');
  // Open Scout's card by tapping Scout (wherever it is).
  const opened = await mp.evaluate(async () => {
    const c = document.querySelector('.studio-canvas');
    const r = c.getBoundingClientRect();
    for (let y = 0.25; y < 0.98; y += 0.02) {
      for (let x = 0.02; x < 0.98; x += 0.01) {
        const at = { bubbles: true, clientX: r.left + x * r.width, clientY: r.top + y * r.height };
        c.dispatchEvent(new PointerEvent('pointermove', at));
        if (!c.dataset.under?.startsWith('bot:')) continue; // only click bots: a computer would open its page
        c.dispatchEvent(new MouseEvent('click', at));
        const pop = document.querySelector('.studio-pop');
        if (pop) return pop.getAttribute('aria-label');
      }
    }
    return null;
  });
  check(!!opened, `tapping a bot opens its card (${opened})`);
  const chooser = mp.waitForEvent('filechooser');
  await mp.getByRole('button', { name: 'Give a file' }).click();
  const fc = await chooser;
  check(true, 'Give a file opens the file picker');
  const who = opened.split(',')[0];
  const ref = who === 'Lens' || who === 'Cue';
  const json = who === 'Reel' || who === 'Check';
  await fc.setFiles(path.join(FX, json ? 'music.m4a' : ref ? 'reference.mp4' : 'music.m4a'));
  await mp.waitForSelector('.toast', { timeout: 60000 });
  log(`${who} got a file:`, await lastToast(mp));
  await mp.screenshot({ path: path.join(S, 'studio-give-phone.png') });
  await phone.close();

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All drop checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
