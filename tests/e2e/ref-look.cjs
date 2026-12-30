const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Reference Lab, free: "What the app sees in it" for a video file (styled.mp4, with known
// captions, headline, punch-in, flashes, music and whooshes): the checklist, the proof frames
// with the text boxed, the style match by its look (not only its pace), Copy this edit with
// its look, the reading kept for next time, and no request to any AI.
//   npm run serve, then node tests/e2e/ref-look.cjs
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'ref-look');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  let ai = 0;
  await ctx.route(/anthropic\.com/, (r) => { ai++; r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-upload', { state: 'attached' });
  await page.setInputFiles('#ref-upload', path.join(F, 'styled.mp4'));
  await page.waitForFunction(() => document.querySelector('#ref-asset').value !== '', null, { timeout: 60000 });
  await page.setInputFiles('#src-upload', path.join(F, 'speech.mp4'));
  await page.waitForFunction(() => document.querySelector('#src-asset').value !== '', null, { timeout: 60000 });
  await page.click('#measure-btn');
  await page.waitForSelector('#ref-look', { timeout: 180000 });
  const t0 = Date.now();
  await page.waitForSelector('#ref-look .look-row', { timeout: 120000 });
  log('read in', Date.now() - t0, 'ms:', await page.textContent('#ref-look-status'));
  const rows = await page.$$eval('#ref-look .look-row', (els) => Object.fromEntries(els.map((e) => [e.dataset.row, { found: e.classList.contains('is-found'), text: e.textContent }])));
  for (const [k, v] of Object.entries(rows)) log(k, v.found ? '✓' : '–', v.text);
  check(rows.captions?.found && /in the middle/.test(rows.captions.text), 'captions found, in the middle (where the test video has them)');
  check(rows.headline?.found, 'headline found');
  check(rows.zooms?.found, 'zoom-ins found');
  check(rows.transitions?.found && /White flash/.test(rows.transitions.text), 'flash transitions found');
  check(rows.music?.found && /bpm/.test(rows.music.text), 'music found, with its tempo');
  check(rows.sfx?.found, 'sound effects found');
  check(/Found \d of 7/.test(await page.textContent('#ref-look-status')), 'says how many things it found');
  await page.waitForFunction(() => document.querySelectorAll('#ref-look-proofs canvas').length >= 2, null, { timeout: 30000 });
  const proofs = await page.$$eval('#ref-look-proofs figure', (els) => els.map((e) => e.textContent));
  log('proof frames', proofs.join(' | '));
  check(proofs.length >= 2, 'proof frames with the text boxed');
  // The boxes are drawn where the reader found text: a pink pixel on the caption box's edge.
  const pink = await page.evaluate(async () => {
    const { get } = await import('./js/db.js');
    const id = document.querySelector('#ref-asset').value;
    const a = await get('analyses', id);
    const p = a.look.captions.proof[0];
    const c = [...document.querySelectorAll('#ref-look-proofs canvas')].find((cv) => cv.getAttribute('aria-label').includes(`${p.sec.toFixed(1)} s`));
    if (!c) return null;
    const g = c.getContext('2d');
    const [r, gg, b] = g.getImageData(Math.round(p.x0 * c.width - 4), Math.round(((p.y0 + p.y1) / 2) * c.height), 1, 1).data;
    return { r, g: gg, b, y: (p.y0 + p.y1) / 2 };
  });
  log('caption box edge', JSON.stringify(pink));
  check(pink && pink.r > 200 && pink.g < 120 && pink.b > 150 && pink.y > 0.5 && pink.y < 0.9, 'the caption box is drawn on the frame where the captions are');
  await page.screenshot({ path: path.join(S, 'ref-look.png'), fullPage: true });
  await page.waitForTimeout(500);
  await (await page.$('#ref-look')).screenshot({ path: path.join(S, 'ref-look-panel.png') });

  // The style match now uses the look.
  const match = await page.textContent('#style-match');
  log('match', match.replace(/\s+/g, ' ').slice(0, 300));
  check(/by its pace and its look/.test(match) && /In its frames and sound/.test(match), 'the style match says it used the look');
  const top = await page.$eval('#style-match li', (li) => li.dataset.style);
  check(top !== 'mini-doc' && top !== 'silent-vlog', `the closest style has captions and zooms like it (${top})`);

  // Copy this edit takes its look.
  await page.$eval('#copy-style', (d) => { d.open = true; });
  await page.waitForSelector('#copy-look');
  check(/flash transitions/.test(await page.textContent('#copy-look')), 'Copy this edit shows its look');
  await page.fill('#copy-name', 'Lab copy');
  await page.click('#copy-save');
  await page.waitForFunction(() => /Saved/.test(document.querySelector('#copy-status').textContent));
  const saved = await page.evaluate(async () => {
    const { myStyles } = await import('./js/screens/styles-ui.js');
    return (await myStyles()).find((s) => s.name === 'Lab copy');
  });
  log('saved', JSON.stringify({ tr: saved?.recipe.transitions, y: saved?.recipe.look.captionY, by: saved?.watchedBy, sfx: saved?.recipe.sfx }));
  check(saved?.recipe.transitions?.kind === 'flash' && saved.watchedBy === 'app' && saved.recipe.sfx, 'the saved style has its flashes, sound effects and look');

  // Next time, the reading is kept: no second read.
  await page.goto(URL + '#today');
  await page.goto(URL + '#reference');
  await page.click('#measure-btn');
  await page.waitForSelector('#ref-look .look-row', { timeout: 30000 });
  check(/read \d/.test(await page.textContent('#ref-look-status')), 'the saved reading is shown again without reading it again');

  check(ai === 0, `nothing sent to any AI (${ai})`);
  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'Reference look: all checks passed');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
