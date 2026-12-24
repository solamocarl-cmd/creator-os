const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Full flow in a real browser: import, measure, blueprint, review, timeline, QA,
// package export, worker render, browser render, report import, Editing DNA, mobile overflow.
// Needs: tests/e2e/make-fixtures.sh run once, the app served (npm run serve), Playwright.
const ROOT = path.resolve(__dirname, '..', '..');
const S = path.join(__dirname, 'out');
const FX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(S, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(URL + '#studio');
  await page.waitForSelector('.studio-canvas');
  log('studio loaded');

  // Footage
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'broll');
  await page.setInputFiles('#footage-file', path.join(FX, 'city-broll.webm'));
  await page.waitForSelector('.card h3:text("city-broll")', { timeout: 30000 });
  await page.setInputFiles('#footage-file', path.join(FX, 'music.m4a'));
  await page.waitForSelector('.card h3:text("music")', { timeout: 30000 });
  // tag the broll
  const brollCard = page.locator('.card', { has: page.locator('h3:text("city-broll")') });
  await brollCard.getByRole('button', { name: 'Edit' }).click();
  await page.fill('#ed-tags', 'city, night, lights');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForSelector('.card .chip:text("lights")');
  const meta = await brollCard.locator('.mono').textContent();
  log('broll meta:', meta);

  // Reference Lab
  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-upload', { state: 'attached' });
  await page.setInputFiles('#ref-upload', path.join(FX, 'reference.mp4'));
  await page.waitForFunction(() => document.querySelector('#ref-asset').value !== '', null, { timeout: 30000 });
  await page.setInputFiles('#src-upload', path.join(FX, 'talk2.mp4'));
  await page.waitForFunction(() => document.querySelector('#src-asset').value !== '', null, { timeout: 30000 });
  const t0 = Date.now();
  await page.click('#measure-btn');
  await page.waitForSelector('#create-bp', { timeout: 180000 });
  log(`measured in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const stats = await page.$$eval('.panel .stat', (els) => els.map((e) => e.innerText.replace(/\n/g, ' ')));
  log('stats:', stats.join(' | '));
  await page.screenshot({ path: path.join(SHOTS, 'reference.png'), fullPage: true });

  await page.fill('#brief', 'City lights tonight\nnight lights and city');
  // What the video is for: the call to action becomes the end card.
  await page.selectOption('#bp-goal-id', 'teach');
  if (!(await page.isVisible('#bp-goal-action'))) throw new Error('the call-to-action box should show for a goal');
  await page.fill('#bp-goal-action', 'Follow for more city walks');
  await page.click('#create-bp');
  await page.waitForSelector('.suggestions .sugg', { timeout: 30000 });
  const ctaText = await page.locator('.sugg', { has: page.locator('.sugg-title:text-is("Call to action")') }).locator('textarea').inputValue();
  if (!/Follow for more city walks/.test(ctaText)) throw new Error(`end card should carry the goal's call to action: ${ctaText}`);
  log('goal: call to action card from the goal');
  const nSugg = await page.locator('.sugg').count();
  log('suggestions:', nSugg);
  await page.screenshot({ path: path.join(SHOTS, 'blueprint.png'), fullPage: true });

  // Reject the second shot, edit a caption, approve the rest
  const shot2 = page.locator('.sugg', { has: page.locator('.sugg-title:text-is("Shot 2")') });
  if (await shot2.count()) await shot2.getByRole('button', { name: 'Reject' }).click();
  await page.getByRole('button', { name: 'Approve all pending' }).click();
  await page.waitForFunction(() => /0 pending/i.test(document.body.innerText));
  const sendBtn = page.getByRole('button', { name: /Send \d+ approved to timeline/ });
  log(await sendBtn.textContent());
  await sendBtn.click();
  await page.waitForSelector('.tl .clip', { timeout: 30000 });
  const clips = await page.$$eval('.tl .clip', (els) => els.map((e) => e.className.split(' ')[1]));
  log('clips by track:', JSON.stringify(clips.reduce((m, c) => ((m[c] = (m[c] || 0) + 1), m), {})));

  // Play preview briefly, check canvas has non-black pixels
  await page.click('.play-btn');
  await page.waitForTimeout(1500);
  await page.click('.play-btn');
  const lit = await page.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n;
  });
  log('preview lit samples:', lit, 'tc:', await page.textContent('.tc-now'));
  // Select a clip and split at playhead
  await page.locator('.clip-main').nth(1).click();
  await page.waitForSelector('.inspector h2:text("Main video clip")');
  await page.screenshot({ path: path.join(SHOTS, 'timeline.png'), fullPage: true });

  // QA tab
  await page.getByRole('tab', { name: 'QA' }).click();
  await page.waitForSelector('text=Timeline checks');
  const qa = await page.$$eval('.issue', (els) => els.map((e) => e.innerText.replace(/\n/g, ' ')));
  log('QA issues:', qa.length ? qa.join(' || ') : 'none');

  // Render queue: export with media
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.getByRole('button', { name: 'Export package with media' }).first().click(),
  ]);
  const zipPath = path.join(S, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  log('downloaded', dl.suggestedFilename(), fs.statSync(zipPath).size, 'bytes');
  const out = path.join(S, 'unz');
  fs.rmSync(out, { recursive: true, force: true });
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
  const folder = path.join(out, fs.readdirSync(out)[0]);
  log('package files:', execFileSync('find', [folder, '-type', 'f']).toString().trim().split('\n').map((f) => path.relative(folder, f)).join(', '));
  const workerOut = execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
  console.log(workerOut.replace(/\r\s+\d+%/g, ''));
  const report = fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.report.json'));
  await page.setInputFiles('#report-file', path.join(folder, 'renders', report));
  await page.waitForSelector('.chip:text-matches("Rendered v")', { timeout: 10000 });
  log('report imported');
  await page.screenshot({ path: path.join(SHOTS, 'render.png'), fullPage: true });

  // Render MP4 in the browser and check the file with FFmpeg, independently of the app.
  const renderT0 = Date.now();
  let lastProgress = '';
  const watch = setInterval(async () => {
    const m = await page.$eval('dialog[open] .dlg-body', (e) => e.innerText.replace(/\n/g, ' | ')).catch(async () => `(no dialog) toasts: ${await page.$$eval('.toast', (t) => t.map((x) => x.innerText).join(' / '))} buttons: ${await page.$$eval('button', (b) => b.filter((x) => /Render MP4/.test(x.innerText)).map((x) => x.disabled).join(','))}`);
    if (m !== lastProgress) log('render progress:', m);
    lastProgress = m;
  }, 700);
  const [mp4dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 180000 }),
    page.getByRole('button', { name: 'Render MP4 here' }).first().click(),
  ]).finally(() => clearInterval(watch));
  const mp4 = path.join(S, `browser-${mp4dl.suggestedFilename()}`);
  await mp4dl.saveAs(mp4);
  // The Exported card: the video, its facts, what next.
  await page.waitForSelector('#exported[open]', { timeout: 10000 }).catch(() => errors.push('no Exported card after the render'));
  const card = await page.textContent('#exported').catch(() => '');
  log('exported card:', card.replace(/\s+/g, ' ').slice(0, 200));
  if (!/1080×1920/.test(card) || !/Checked/.test(card) || !/Back to editing/.test(card)) errors.push(`the Exported card is missing facts: ${card.slice(0, 200)}`);
  await page.locator('#exported').screenshot({ path: path.join(SHOTS, 'exported.png') }).catch(() => {});
  await page.click('#exported .btn-primary');
  if (await page.isVisible('#exported')) errors.push('Done did not close the Exported card');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames:format=duration', '-of', 'json', mp4]).toString());
  const ebu = require('child_process').spawnSync('ffmpeg', ['-nostats', '-i', mp4, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const I = Number((ebu.match(/I:\s+(-?[\d.]+) LUFS/g) || []).pop()?.match(/-?[\d.]+/)[0]);
  const TP = Number((ebu.match(/Peak:\s+(-?[\d.]+) dBFS/g) || []).pop()?.match(/-?[\d.]+/)[0]);
  const vs = probe.streams.find((x) => x.codec_type === 'video');
  log(`browser render ${((Date.now() - renderT0) / 1000).toFixed(1)} s:`, vs.codec_name, `${vs.width}x${vs.height}`, vs.r_frame_rate, `${vs.nb_frames} frames`, `${(+probe.format.duration).toFixed(2)} s`, probe.streams.filter((x) => x.codec_type === 'audio').map((x) => x.codec_name).join(','), `I=${I} LUFS TP=${TP}`);
  if (vs.width !== 1080 || vs.height !== 1920) errors.push(`browser render size ${vs.width}x${vs.height}`);
  if (!probe.streams.some((x) => x.codec_type === 'audio')) errors.push('browser render has no audio');
  if (!(Math.abs(I + 14) <= 1)) errors.push(`browser render loudness ${I}`);
  if (!(TP <= -1)) errors.push(`browser render true peak ${TP}`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=1,scale=180:-2,tile=8x2', '-frames:v', '1', path.join(SHOTS, 'browser-render-sheet.png')]);
  await page.waitForSelector('.chip:text-matches("Rendered v")', { timeout: 10000 });

  // DNA: save a version
  await page.goto(URL + '#dna');
  await page.waitForSelector('#dna-save');
  await page.selectOption('#dna-pacing', 'fast');
  await page.fill('#dna-reason', 'Faster for Shorts');
  await page.click('#dna-save');
  await page.waitForSelector('text=Version 2');
  log('DNA v2 saved');
  await page.screenshot({ path: path.join(SHOTS, 'dna.png'), fullPage: true });

  await page.goto(URL + '#studio');
  await page.waitForSelector('.studio-canvas');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, 'studio-desktop.png') });

  // Mobile
  const m = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  const mp = await m.newPage();
  mp.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(URL + '#studio');
  await mp.waitForSelector('.studio-canvas');
  await mp.screenshot({ path: path.join(SHOTS, 'studio-mobile.png'), fullPage: true });
  for (const r of ['projects', 'footage', 'reference', 'dna', 'render']) {
    await mp.goto(URL + '#' + r);
    await mp.waitForTimeout(600);
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) errors.push(`mobile overflow on ${r}: ${overflow}px`);
  }
  await mp.screenshot({ path: path.join(SHOTS, 'render-mobile.png'), fullPage: true });

  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors.');
  await browser.close();
  if (errors.length) process.exit(1);
})().catch(async (e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
