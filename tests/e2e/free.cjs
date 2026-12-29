const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Free mode: no Claude key, nothing paid, nothing sent anywhere.
//  - Copy a video you like (styled.mp4, made by make-fixtures.sh with known features): the app
//    reads on this device where its captions are, their colours and highlight, its headline,
//    its punch-in zoom, its flash transitions, its music (tempo) and sound effects, and its feel.
//  - Your wishes change the copy ("captions bigger, more graphics"), and "keep my brand" puts
//    your caption look, colour and @handle on it.
//  - A video made in that style has its flashes on the cuts (in the preview's overlay), cards
//    from what you say (myth / fact), music, and the copied caption place.
//   npm run serve, then node tests/e2e/free.cjs
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'free');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const db = (page, store, key) => page.evaluate(async ({ store, key }) => (await import('./js/db.js')).get(store, key), { store, key });
const near = (a, b, d) => Number.isFinite(a) && Math.abs(a - b) <= d;
const hue = (hex) => {
  const n = parseInt(String(hex).slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx === mn) return -1;
  const d = mx - mn;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

async function copyRef(page, { wish = '', brand = false } = {}) {
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-copy');
  await page.$eval('#make-copy-mine', (d) => { d.open = true; });
  await page.setChecked('#make-keep-brand', brand);
  await page.fill('#make-wish', '');
  if (wish) await page.fill('#make-wish', wish);
  const [cc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-copy')]);
  await cc.setFiles(path.join(F, 'styled.mp4'));
  await page.waitForFunction(() => /^Copied|Couldn/.test(document.querySelector('#make-copy-status')?.textContent || ''), null, { timeout: 300000 });
  const status = await page.textContent('#make-copy-status');
  const style = await page.evaluate(async () => (await import('./js/screens/styles-ui.js')).myStyles().then((l) => l[l.length - 1]));
  return { status, style };
}

(async () => {
  if (!fs.existsSync(path.join(F, 'styled.mp4'))) throw new Error('Run tests/e2e/make-fixtures.sh first (styled.mp4 is missing).');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // Nothing may go to an AI service.
  const sent = [];
  await ctx.route('https://api.anthropic.com/**', (route) => {
    sent.push(route.request().url());
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL);
  await page.waitForSelector('.nav');

  // ---- Copy it, as it is.
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-team');
  check(/Free mode/.test(await page.textContent('#make-team')), 'Make says it edits free, on the device');
  const t0 = Date.now();
  const plain = await copyRef(page);
  log(`copy (${((Date.now() - t0) / 1000).toFixed(1)} s):`, plain.status);
  const spec = plain.style.spec || {};
  log('read:', JSON.stringify({ captions: spec.captions, camera: spec.camera, sound: spec.sound, transitions: spec.transitions?.kind, emotion: spec.emotion, picture: spec.picture?.preset }));
  check(/^Copied/.test(plain.status) && plain.style.watchedBy === 'app', 'copied by the app itself');
  const c = spec.captions || {};
  check(c.onScreen && near(c.y, 0.545 - 0.66, 0.05), `its captions' place (${c.y}, 54% down)`);
  const grey = (hex) => { const n = parseInt(String(hex).slice(1), 16); const v = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return Math.min(...v) > 225 && Math.max(...v) - Math.min(...v) < 16; };
  check(grey(c.ink), `white letters (${c.ink})`);
  check(near(hue(c.highlight), 50, 15) && c.keyWords, `the yellow key word (${c.highlight})`);
  check(c.outline === 'thick', `a thick outline (${c.outline})`);
  check(near(c.size, 1, 0.25), `about the app's caption size (${c.size})`);
  check(spec.headline?.onScreen, 'the headline at the top over the opening');
  check(spec.camera?.zoomIns !== 'none' && near(spec.camera?.zoom, 1.2, 0.06), `the punch-in zoom (${spec.camera?.zoomIns}, ${spec.camera?.zoom})`);
  check(spec.transitions?.kind === 'flash', `the flash transitions (${JSON.stringify(spec.transitions?.seen)})`);
  check(spec.sound?.music && spec.sound.music !== 'none' && near(spec.sound.bpm, 120, 6), `its music at about 120 bpm (${spec.sound?.music}, ${spec.sound?.bpm})`);
  check(spec.sound?.soundEffects === true, 'its sound effects on the cuts');
  check(['hype', 'intense', 'warm'].includes(spec.emotion), `its feel (${spec.emotion})`);
  const L = plain.style.recipe.look;
  check(near(L.captionY, c.y, 0.001) && L.titleLook === 'headline' && near(hue(L.accent), 50, 15), `the copied style has the captions (${L.captionY}, ${L.accent}) and a headline`);
  check(plain.style.recipe.transitions?.kind === 'flash' && plain.style.recipe.music !== false && plain.style.recipe.sfx === true, 'and its flashes, music and sound effects');
  check(/flash transitions/.test(plain.status) && /120 bpm/.test(plain.status), 'what it read is said');

  // ---- Keep my brand.
  await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const cur = await store.activeDna();
    await store.saveDnaVersion({ ...cur.prefs, look: { captionStyle: 'fitness', accent: '#C6FF00', handle: 'yourname' } }, 'e2e brand');
  });
  const branded = await copyRef(page, { brand: true });
  const B = branded.style.recipe.look;
  check(B.captionStyle === 'fitness' && B.accent === '#C6FF00' && B.handle === 'yourname', `keep my brand: my caption look, colour and handle (${B.captionStyle}, ${B.accent}, ${B.handle})`);
  check(near(B.captionY, c.y, 0.001) && branded.style.recipe.transitions?.kind === 'flash', 'with the reference’s layout and transitions');

  // ---- Your wishes.
  const wished = await copyRef(page, { wish: 'captions bigger, more graphics' });
  const W = wished.style;
  check(near(W.recipe.look.captionSize, (c.size || 1) + 0.15, 0.011), `captions bigger (${c.size} → ${W.recipe.look.captionSize})`);
  check(W.spec.graphics.amount === 'heavy', 'more graphics');
  check(!W.brand && near(hue(W.recipe.look.accent), 50, 15), `without keep my brand, the reference's colour (${W.recipe.look.accent})`);
  check(/Your changes: bigger captions, more graphics/.test(wished.status), 'the changes are said');

  // ---- A video in it.
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-drop');
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
  await ch.setFiles(path.join(F, 'myth.mp4'));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });
  await page.click('#make-go');
  await page.waitForSelector('#watch', { timeout: 900000 });
  const pid = await page.$eval('#watch', (e) => e.dataset.project);
  const proj = await db(page, 'projects', pid);
  const tl = await db(page, 'timelines', pid);
  const caps = tl.tracks.find((t) => t.id === 'captions').clips;
  const fx = tl.tracks.find((t) => t.id === 'fx').clips;
  const audio = tl.tracks.find((t) => t.id === 'audio').clips;
  const main = tl.tracks.find((t) => t.id === 'main').clips;
  const cards = caps.filter((x) => x.role === 'chapter');
  log('cards:', cards.map((x) => `${x.chip}: ${x.text}`).join(' / '), '| fx:', fx.map((x) => x.addon || x.transition).join(', '), '| cuts:', main.length - 1);
  log('designed:', JSON.stringify(proj.freeDesign));
  check(cards.some((x) => x.chip === 'MYTH') && cards.some((x) => x.chip === 'FACT'), 'myth and fact cards from what is said');
  check(fx.some((x) => x.addon === 'cross') && fx.some((x) => x.addon === 'check'), 'with a cross and a tick');
  const flashes = fx.filter((x) => x.transition === 'flash');
  check(flashes.length >= 1 || main.length < 3, `flashes on the cuts (${flashes.length} for ${main.length - 1} cuts)`);
  check(audio.some((x) => x.soundtrack), 'music under it');
  check(near(proj.look.captionY, W.recipe.look.captionY, 0.001) && proj.look.titleLook === 'headline', `the copied caption place and headline (${proj.look.captionY})`);
  check(sent.length === 0, `nothing went to an AI service (${sent.length})`);
  const notes = JSON.stringify(proj.quickDraft?.notes || []);
  check(/Graphics like the video you copied/.test(notes), 'the edit says what the app designed');
  if (flashes.length) {
    const f = flashes[0].start + Math.floor(flashes[0].duration / 2);
    const peak = await page.evaluate(async ({ pid, f }) => {
      const look = await import('./js/look.js');
      const db = await import('./js/db.js');
      const tl = await db.get('timelines', pid);
      const p = await db.get('projects', pid);
      const it = look.overlaysAt(tl, f, p.rate).find((x) => x.role === 'transition');
      return it ? look.transitionAlpha(it) : 0;
    }, { pid, f });
    check(peak > 0.8, `the flash is at full strength on the cut (${peak.toFixed(2)})`);
    // The editor's preview at the flash: select it on the Animations track.
    await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), pid);
    await page.waitForSelector('.preview-canvas');
    await page.waitForSelector('.clip-fx');
    await page.waitForTimeout(1200);
    const lum = () => page.$eval('.preview-canvas', (c) => {
      const d = c.getContext('2d').getImageData(Math.round(c.width * 0.15), Math.round(c.height * 0.3), Math.round(c.width * 0.1), Math.round(c.height * 0.1)).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return s / (d.length / 4);
    });
    await page.locator('.clip-fx', { hasText: 'White flash' }).first().click();
    await page.waitForTimeout(1200);
    const onFlash = await lum();
    check(/Transition/.test(await page.textContent('.inspector')) && (await page.locator('#fx-transition').count()) === 1, 'the editor shows it as a transition you can change');
    await page.screenshot({ path: path.join(S, 'flash.png') });
    check(onFlash > 215, `the preview flashes white on the cut (brightness ${onFlash.toFixed(0)})`);
    // Change it to a dip to black.
    await page.selectOption('#fx-transition', 'dip');
    await page.waitForTimeout(1200);
    const onDip = await lum();
    check(onDip < 30, `as a dip to black it goes dark (brightness ${onDip.toFixed(0)})`);
  }
  await page.screenshot({ path: path.join(S, 'made.png') });

  await browser.close();
  if (errors.length) {
    console.error(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nFree mode: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
