const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Add-on animations (made with Remotion, baked into picture sheets), end to end:
// 1. The Timeline has an Animations track and, in Look & sound, a picker of every animation;
//    hovering one plays it. They take the project's accent colour (picker and preview).
// 2. Tapping one adds it at the playhead and the preview shows it where it belongs.
// 3. Drag it on the preview to move it; the inspector places, resizes, mirrors and swaps it.
// 4. “Place them for me” puts a heart on “love” and a Follow tap with the call to action.
// 5. The in-browser render shows them, and so does the FFmpeg worker (through the pictures
//    the app bakes into the package).
// 6. On a phone the picker fits without sideways scrolling.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'animations');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

// Mean colour of a box of the preview, centre (cx, cy) as fractions of the frame.
const colour = (page, cx, cy, half = 0.03) => page.$eval('.preview-canvas', (c, [cx, cy, half]) => {
  const ctx = c.getContext('2d');
  const s = Math.max(2, Math.round(Math.min(c.width, c.height) * half));
  const d = ctx.getImageData(Math.round(c.width * cx) - s, Math.round(c.height * cy) - s, s * 2, s * 2).data;
  const m = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k];
  return m.map((v) => v / (d.length / 4));
}, [cx, cy, half]);
// How different two colours are (mean of the channel differences, 0..255).
const diff = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
const fxClips = (page, projectId) => page.evaluate(async (id) => {
  const store = await import('./js/store.js');
  return (await store.getTimeline(id)).tracks.find((t) => t.id === 'fx').clips.map((c) => ({ addon: c.addon, start: c.start, duration: c.duration, x: c.x, y: c.y, size: c.size, flip: !!c.flip }));
}, projectId);
const rawColour = (mp4, t, w, h, x, y, bw, bh) => {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${w}:${h},crop=${bw}:${bh}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const m = [0, 0, 0];
  for (let i = 0; i < buf.length; i += 3) for (let k = 0; k < 3; k++) m[k] += buf[i + k];
  return m.map((v) => v / (buf.length / 3));
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', acceptDownloads: true });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Animated', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    // Pink, so the animations stand out from the fixture's yellow colour bar.
    p.look = { accent: '#FF4D8D' };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const n = Math.round((300 * a.rate.num) / a.rate.den / 30);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: 300, zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap_1', title: 'Caption', text: 'I love this', start: 0, duration: 45, auto: true, words: [{ w: 'I', a: 0, b: 0.2 }, { w: 'love', a: 0.3, b: 0.6 }, { w: 'this', a: 0.7, b: 1 }] },
      { id: 'cap_2', title: 'Call to action', role: 'cta', text: 'Follow for more', start: 200, duration: 100 },
    );
    await store.saveTimeline(tl);
    return { projectId: p.id, fps: a.rate.num / a.rate.den };
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.preview-canvas');
  await page.waitForSelector('.addon-btn');
  await settle(page);

  // 1. Track and picker.
  const labels = await page.$$eval('.tl-label', (els) => els.map((e) => e.textContent.trim()).filter(Boolean));
  check(labels.includes('Animations'), `the timeline has an Animations track (${labels.join(', ')})`);
  const buttons = await page.$$eval('.addon-btn', (b) => b.map((x) => x.dataset.addon));
  check(buttons.length === 14, `the picker offers 14 animations (${buttons.join(', ')})`);
  // The still of an animation in the picker, as its mean colour where it is painted.
  const stillColour = (id) => page.$eval(`[data-addon="${id}"] canvas.addon-still`, (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const m = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { for (let k = 0; k < 3; k++) m[k] += d[i + k]; n++; }
    return { n, rgb: m.map((v) => v / Math.max(1, n)) };
  });
  await page.waitForFunction(() => [...document.querySelectorAll('canvas.addon-still')].every((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 17) if (d[i] > 200) return true;
    return false;
  }), null, { timeout: 10000 }).catch(() => {});
  const likeStill = await stillColour('like');
  check(likeStill.n > 1000 && likeStill.rgb[0] > likeStill.rgb[2] + 60, `each button shows a still of its animation, in the accent colour (heart ${likeStill.rgb.map(Math.round)})`);
  await page.hover('[data-addon="wow"]');
  await page.waitForSelector('[data-addon="wow"].playing', { timeout: 5000 }).catch(() => {});
  check(await page.$('[data-addon="wow"].playing') !== null, 'hovering one plays it');
  await page.screenshot({ path: path.join(S, 'picker.png'), clip: await page.$eval('.look-anim', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }), fullPage: true });
  await page.mouse.move(5, 5);

  // 2. Add a heart at the playhead.
  await page.$eval('.scrub', (s) => { s.value = '60'; s.dispatchEvent(new Event('input')); });
  await settle(page);
  const spots = [[0.76, 0.4], [0.3, 0.25], [0.76, 0.68], [0.37, 0.6]];
  const base = {};
  for (const [x, y] of spots) base[`${x},${y}`] = await colour(page, x, y);
  const changed = async (x, y, half) => diff(await colour(page, x, y, half), base[`${x},${y}`]);
  await page.click('[data-addon="like"]');
  await page.waitForSelector('.clip-fx');
  await settle(page, 1200);
  let fx = await fxClips(page, projectId);
  check(fx.length === 1 && fx[0].addon === 'like' && fx[0].start === 60, `the heart is on the Animations track at the playhead (${JSON.stringify(fx)})`);
  const after = await changed(0.76, 0.4);
  check(after > 40, `the preview shows the heart where it belongs (the picture there changed by ${after.toFixed(0)})`);
  const r0 = await page.$eval('.preview-canvas', (c) => c.getBoundingClientRect().top);
  // (A pixel or two of smooth-scroll rounding is still in view.)
  check(r0 >= -2 && r0 < 900, `adding one brings the preview into view (top at ${Math.round(r0)} px)`);
  check(await page.$eval('.inspector h2', (e) => e.textContent) === 'Animations clip', 'its clip is selected in the inspector');
  await page.screenshot({ path: path.join(S, 'timeline-heart.png'), fullPage: true });

  // 2b. The animation takes the accent colour: pick Blue and the heart (and its still) turn blue.
  const heartPink = await colour(page, 0.76, 0.42, 0.012);
  await page.click('.swatch[aria-label="Blue"]');
  await settle(page, 800);
  const heartBlue = await colour(page, 0.76, 0.42, 0.012);
  check(heartPink[0] > heartPink[2] + 60 && heartBlue[2] > heartBlue[0] + 60, `the heart follows the accent colour (pink ${heartPink.map(Math.round)} → blue ${heartBlue.map(Math.round)})`);
  const blueStill = await stillColour('like');
  check(blueStill.rgb[2] > blueStill.rgb[0] + 60, `and so does its still in the picker (${blueStill.rgb.map(Math.round)})`);
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(S, 'timeline-heart-blue.png') });
  await page.click('.swatch[aria-label="Pink"]');
  await settle(page, 800);

  // 3. Drag it, then place, resize, mirror and swap it from the inspector.
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  const box = await page.$eval('.preview-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await page.mouse.move(box.x + box.w * 0.76, box.y + box.h * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.3, { steps: 6 });
  await page.mouse.move(box.x + box.w * 0.3, box.y + box.h * 0.25, { steps: 6 });
  await page.mouse.up();
  await settle(page, 700);
  fx = await fxClips(page, projectId);
  check(Math.abs(fx[0].x - 0.3) < 0.02 && Math.abs(fx[0].y - 0.25) < 0.02, `dragging it on the preview moves it (x ${fx[0].x}, y ${fx[0].y})`);
  const moved = { at: await changed(0.3, 0.25), old: await changed(0.76, 0.4) };
  check(moved.at > 40 && moved.old < 5, `the preview shows it at the new place (changed by ${moved.at.toFixed(0)} there, ${moved.old.toFixed(0)} where it was)`);
  await page.click('.spot[aria-label="Bottom right"]');
  await settle(page);
  await page.$eval('#fx-size', (s) => { s.value = '0.5'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await settle(page);
  await page.check('#fx-flip');
  await settle(page);
  fx = await fxClips(page, projectId);
  check(fx[0].x === 0.76 && fx[0].y === 0.68 && fx[0].size === 0.5 && fx[0].flip, `the inspector places, resizes and mirrors it (${JSON.stringify(fx[0])})`);
  check(await changed(0.76, 0.68) > 40, 'and the preview follows');
  await page.selectOption('#fx-kind', 'wow');
  await settle(page, 1000);
  fx = await fxClips(page, projectId);
  check(fx[0].addon === 'wow' && fx[0].x === undefined, `it can be swapped for another animation, back in that one's usual place (${fx[0].addon})`);
  await page.getByRole('button', { name: 'Remove clip' }).click();
  await settle(page);
  check((await fxClips(page, projectId)).length === 0, 'Remove clip takes it off');

  // 4. Place them for me.
  await page.click('#fx-auto');
  await settle(page, 1200);
  fx = await fxClips(page, projectId);
  const loveAt = Math.round(0.3 * fps);
  check(fx.length === 2 && fx[0].addon === 'like' && fx[0].start === loveAt && fx[1].addon === 'follow' && fx[1].start === 200, `“Place them for me”: a heart on “love”, a Follow tap with the call to action (${fx.map((c) => `${c.addon}@${c.start}`).join(', ')})`);
  log('note:', await page.textContent('#fx-status'));
  await page.$eval('.scrub', (s) => { s.value = '215'; s.dispatchEvent(new Event('input')); });
  await settle(page, 1200);
  check(await changed(0.37, 0.6, 0.02) > 40, 'the preview shows the Follow button with the call to action');
  await page.screenshot({ path: path.join(S, 'timeline-follow.png'), fullPage: true });

  // 5a. In-browser render.
  const tHeart = (loveAt + 0.8 * fps) / fps;
  // Before the tap, while the button is in the accent colour; sampled over its left half, which
  // sits on the fixture's blue bar.
  const tFollow = (200 + 0.5 * fps) / fps;
  const rendered = await page.evaluate(async ({ projectId, tHeart, tFollow }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 108, height: 192, fit: 'fill' });
    const col = async (t, cx, cy, hw, hh) => {
      const w = await sink.getCanvas(t);
      const d = w.canvas.getContext('2d').getImageData(Math.round(108 * cx) - hw, Math.round(192 * cy) - hh, hw * 2, hh * 2).data;
      const m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k];
      return m.map((v) => v / (d.length / 4));
    };
    const dif = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
    // Against the same place at 5 s, when no animation is up (the picture there doesn't move).
    const res = { verified: out.report.verified, heart: dif(await col(tHeart, 0.76, 0.4, 4, 4), await col(5.0, 0.76, 0.4, 4, 4)), follow: dif(await col(tFollow, 0.37, 0.6, 5, 2), await col(5.0, 0.37, 0.6, 5, 2)) };
    input.dispose();
    return res;
  }, { projectId, tHeart, tFollow });
  log('browser render:', JSON.stringify(rendered));
  check(rendered.verified && rendered.heart > 40 && rendered.follow > 40, `the in-browser render shows the heart and the Follow button (the picture changed by ${rendered.heart.toFixed(0)} and ${rendered.follow.toFixed(0)})`);

  // 5b. Package → FFmpeg worker.
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.getByRole('button', { name: 'Export package with media' }).first().click(),
  ]);
  const zipPath = path.join(S, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  const out = path.join(S, 'unz');
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
  const folder = path.join(out, fs.readdirSync(out)[0]);
  const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
  check(pkg.overlay && pkg.overlay.pictures > 80, `the package carries the animations as pictures (${pkg.overlay?.pictures} pictures)`);
  execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
  const mp4 = path.join(folder, 'renders', fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.mp4')));
  const w = {
    heart: diff(rawColour(mp4, tHeart, 108, 192, 78, 73, 8, 8), rawColour(mp4, 5.0, 108, 192, 78, 73, 8, 8)),
    follow: diff(rawColour(mp4, tFollow, 108, 192, 35, 113, 10, 4), rawColour(mp4, 5.0, 108, 192, 35, 113, 10, 4)),
  };
  log('worker render:', JSON.stringify(w));
  check(w.heart > 40 && w.follow > 40, `the FFmpeg worker's render shows them too (changed by ${w.heart.toFixed(0)} and ${w.follow.toFixed(0)})`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, 'worker-render-sheet.png')]);

  // 6. Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('.addon-btn');
  await settle(page);
  const sw = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw <= 0, `no sideways scrolling on a phone (${sw} px)`);
  await page.screenshot({ path: path.join(S, 'phone.png'), fullPage: true });

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All animation checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
