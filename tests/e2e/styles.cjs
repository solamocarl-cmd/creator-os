const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// The editing style library, end to end:
// 1. The Reference Lab shows the library: 16 styles in 3 groups, each saying what the app does
//    and what is yours to do. "Make it my style" saves it to the Editing DNA; new videos start in it.
// 2. A measured reference is matched to the closest styles.
// 3. "Use on a video" puts a video in a style; on its Timeline the editor's notes judge the edit
//    by the style's pace, and "Apply the style" gets there in one step that Undo takes back.
// 4. Silent vlog keeps the pauses. No sideways scrolling on a phone.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'styles');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, assetId } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const db = await import('./js/db.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Leg day pace', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.goal = { id: 'teach', audience: '', action: 'Follow for more' };
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    await store.saveProject(p);
    const text = 'Most people ruin leg day fast. They never squat deep enough. Here is the fix today. Go deep and slow now. Keep your chest up high. Push through your heels hard. Breathe out at the top.';
    let t = 0.1;
    const words = text.split(' ').map((w, i) => {
      const o = { w, s: +t.toFixed(2), e: +(t + 0.25).toFixed(2) };
      t += 0.33 + (i === 17 ? 1.0 : 0);
      return o;
    });
    await db.put('transcripts', { assetId: a.id, words, model: 'test', createdAt: db.now() });
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const n = Math.round((words.at(-1).e + 0.3) * fps);
    tl.tracks.find((x) => x.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    await store.saveTimeline(tl);
    return { projectId: p.id, assetId: a.id };
  });

  // 1. The library.
  await page.goto(URL + '#reference');
  await page.waitForSelector('#style-library .style-card');
  check(await page.$$eval('#style-library .style-tab', (b) => b.map((x) => x.textContent).join(' | ')) === 'From your videos | Storytelling & pacing | Graphics & motion | Look, transitions & effects | Designer edits', 'your reference style first, then four groups');
  let names = [];
  for (const g of ['ref', 'story', 'graphics', 'effects', 'studio']) {
    await page.click(`#style-library [data-group="${g}"]`);
    names = names.concat(await page.$$eval('#style-grid .style-card h3', (h) => h.map((x) => x.textContent)));
  }
  check(names.length === 22 && new Set(names).size === 22, `22 styles (${names.join(', ')})`);
  const card = (id) => page.locator(`.style-card[data-style="${id}"]`);
  // Each style plays a preview: drawn, moving, and different from style to style.
  await page.click('#style-library [data-group="studio"]');
  await card('studio-glow').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const shot = () => page.$$eval('#style-grid .style-card canvas', (cs) => cs.map((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0; let sum = 0;
    for (let i = 0; i < d.length; i += 16) { const v = d[i] + d[i + 1] + d[i + 2]; sum += v * (i + 7); if (v > 60) lit++; }
    return { lit: lit / (d.length / 16), sum };
  }));
  const a1 = await shot();
  await page.waitForTimeout(1200);
  const a2 = await shot();
  check(a1.length === 5 && a1.every((x) => x.lit > 0.02), `a preview on every Designer edits card (${a1.length}, lit ${a1.map((x) => x.lit.toFixed(2)).join(' ')})`);
  check(a1[0].sum !== a2[0].sum, 'the preview on screen plays (the picture changes)');
  check(new Set(a1.map((x) => x.sum)).size === a1.length, 'each style’s preview looks different');
  await card('studio-glow').screenshot({ path: path.join(S, 'style-preview.png') });
  await card('studio-glow').locator('.style-screen').click();
  await page.waitForTimeout(300);
  const p1 = await shot();
  await page.waitForTimeout(700);
  const p2 = await shot();
  const gi = (await page.$$eval('#style-grid .style-card', (c) => c.map((x) => x.dataset.style))).indexOf('studio-glow');
  check(p2[gi].sum === p1[gi].sum && p2[0].sum !== p1[0].sum && await card('studio-glow').locator('.style-screen.paused').count() === 1, 'tapping a preview pauses it (the others keep playing)');
  await card('studio-glow').locator('.style-screen').click();
  await page.click('#style-library [data-group="graphics"]');
  const depth = await card('depth-sandwich').textContent();
  check(/can’t cut you out of the picture/.test(depth), 'each style says plainly what the app can’t do (text behind the subject)');
  await page.click('#style-library [data-group="story"]');
  const fastText = await card('fast-retention').textContent();
  check(/Cuts every breath and pause/.test(fastText) && /Punches in about every 2\.5 s/.test(fastText) && /Bold word-by-word captions, key words highlighted/.test(fastText), 'and what it does (Fast-paced)');
  await page.locator('#style-library').screenshot({ path: path.join(S, 'library.png') });
  await card('fast-retention').locator('[data-pick]').click();
  await page.waitForFunction(() => /Fast-paced/.test(document.querySelector('#style-mine')?.textContent || ''));
  const fresh = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const dna = await store.activeDna();
    const p = await store.createProject({ title: 'Next one', aspect: '9:16' });
    return { dna: dna.prefs.look?.editStyle, look: p.look?.editStyle, cap: p.look?.captionStyle };
  });
  check(fresh.dna === 'fast-retention' && fresh.look === 'fast-retention' && fresh.cap === 'bold', `“Make it my style” saves it; a new video starts in it (${JSON.stringify(fresh)})`);
  check(await card('fast-retention').getAttribute('class').then((c) => /\bon\b/.test(c)), 'the card shows it is your style');

  // 2. A measured reference → closest styles.
  await page.evaluate(async (id) => {
    const db = await import('./js/db.js');
    const a = await db.get('analyses', id);
    await db.put('analyses', { ...(a || {}), assetId: id, avgShotSec: 1.5, medianShotSec: 1.3, cutsPerMin: 40, shotCount: 13, firstCutSec: 0.9, activeRatio: 0.93, rmsDb: -20, durationSec: 20 });
  }, assetId);
  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-asset');
  await page.selectOption('#ref-asset', assetId);
  await page.selectOption('#src-asset', assetId);
  await page.click('#measure-btn');
  await page.waitForSelector('#style-match li', { timeout: 30000 });
  const match = await page.$$eval('#style-match li', (l) => l.map((x) => x.dataset.style));
  check(match[0] === 'fast-retention', `a reference with 1.5 s shots and talk all through matches Fast-paced first (${match.join(', ')})`);
  await page.locator('#style-match').screenshot({ path: path.join(S, 'match.png') });

  // 2b. Copy the reference into a style of your own.
  await page.click('#copy-style summary');
  await page.fill('#copy-name', 'Leg day fast');
  await page.selectOption('#copy-face', 'word');
  await page.fill('#copy-handle', '@yourname');
  await settle(page, 400);
  const prev = await page.textContent('#copy-preview');
  check(/Cuts every breath and pause/.test(prev) && /one-word captions/i.test(prev) && /@yourname/.test(prev), `the form says what your style will do (${prev.replace(/\s+/g, ' ').slice(0, 160)})`);
  await page.locator('#copy-style').screenshot({ path: path.join(S, 'copy-style.png') });
  await page.click('#copy-save');
  await page.waitForFunction(() => /Saved/.test(document.querySelector('#copy-status')?.textContent || ''), null, { timeout: 8000 });
  await settle(page, 600);
  const saved = await page.evaluate(async () => {
    const dna = await (await import('./js/store.js')).activeDna();
    return { n: (dna.prefs.myStyles || []).length, mine: dna.prefs.myStyles?.[0], editStyle: dna.prefs.look?.editStyle };
  });
  check(saved.n === 1 && saved.mine.name === 'Leg day fast' && saved.mine.recipe.look.captionStyle === 'word' && saved.mine.recipe.look.handle === 'yourname' && saved.mine.recipe.maxShotSec <= 2.2, `saved in your Editing DNA, with the reference's pace (${JSON.stringify(saved.mine?.recipe).slice(0, 160)})`);
  check(saved.editStyle === saved.mine.id, 'and new videos start in it');
  check(await page.isVisible('#style-library [data-group="mine"].on') && await page.isVisible(`#style-library [data-style="${saved.mine.id}"]`), 'the library opens on My styles, with your card');
  await page.locator('#style-library').screenshot({ path: path.join(S, 'my-styles.png') });

  // 3. Use on a video, then the editor.
  await page.click('#style-library [data-group="effects"]');
  const sel = card('speed-ramp').locator('select.style-use');
  await sel.selectOption({ label: 'Leg day pace' });
  await settle(page, 600);
  const used = await page.evaluate(async (id) => (await (await import('./js/store.js')).get('projects', id)).look?.editStyle, projectId);
  check(used === 'speed-ramp', `“Use on a video” puts that video in the style (${used})`);
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#editor-notes .review-note', { timeout: 15000 });
  await settle(page, 600);
  check(await page.$eval('#edit-style', (s) => s.value) === 'speed-ramp', 'the editor shows the video’s style');
  const st = () => page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const tl = await store.getTimeline(id);
    const p = await store.get('projects', id);
    const main = tl.tracks.find((t) => t.id === 'main').clips;
    return { n: main.length, longest: Math.max(...main.map((c) => c.duration)) / (p.rate.num / p.rate.den), zooms: main.map((c) => c.zoom), look: p.look };
  }, projectId);
  await page.selectOption('#edit-style', 'fast-retention');
  await page.waitForSelector('[data-id="style-pace"]');
  await settle(page, 500);
  const ids = await page.$$eval('#review-list .review-note', (e) => e.map((x) => x.dataset.id));
  check(ids.includes('style-pace') && ids.includes('pauses') && !ids.includes('style-look'), `the notes judge by Fast-paced: its pace and its pauses (${ids.join(', ')})`);
  const picked = await st();
  check(picked.look.captionStyle === 'bold' && picked.look.picture?.saturation === 1.15, 'picking it brings its captions and colour at once');
  const paceText = await page.textContent('[data-id="style-pace"]');
  check(/past 3 s/.test(paceText), `“${paceText.replace(/\s+/g, ' ').slice(0, 90)}”`);
  const before = picked;
  await page.click('#edit-style-apply');
  await page.waitForFunction(() => !document.querySelector('[data-id="style-pace"]:not(.level-good)'), null, { timeout: 15000 });
  await settle(page, 800);
  const after = await st();
  check(after.n >= 5 && after.longest <= 3.4, `“Apply the style” punches in and cuts the pauses: ${before.n} → ${after.n} shots, the longest ${after.longest.toFixed(1)} s`);
  check(after.zooms.includes(1.14), 'with its punch-in zoom');
  await page.locator('#editor-notes').screenshot({ path: path.join(S, 'editor.png') });
  await page.click('#tl-undo');
  await settle(page, 900);
  const undone = await st();
  check(undone.n === before.n, 'one Undo takes it back');

  // 4. Silent vlog keeps pauses.
  await page.selectOption('#edit-style', 'silent-vlog');
  await page.waitForSelector('[data-id="pauses-kept"], #review-good');
  await page.check('#review-good');
  await settle(page, 500);
  const ids2 = await page.$$eval('#review-list .review-note', (e) => e.map((x) => x.dataset.id));
  check(!ids2.includes('pauses') && ids2.includes('pauses-kept') && !ids2.includes('no-captions'), `Silent vlog keeps your pauses and asks for no captions (${ids2.join(', ')})`);

  // 5. Your own style in the editor.
  const mineId = saved.mine.id;
  check(await page.$$eval('#edit-style optgroup', (g) => g[0].label) === 'My styles', 'the editor lists your styles first');
  await page.selectOption('#edit-style', mineId);
  await page.waitForSelector('[data-id="style-pace"]');
  await settle(page, 600);
  const own = await st();
  check(own.look.editStyle === mineId && own.look.customStyle?.name === 'Leg day fast' && own.look.captionStyle === 'word' && own.look.handle === 'yourname', 'picking it brings your captions, handle and colour; the style travels with the video');
  check(/Leg day fast/.test(await page.textContent('#edit-style-what')) || /every breath/.test(await page.textContent('#edit-style-what')), 'it says what it does');
  // Deleting it from the library: the video keeps it.
  await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const cur = await store.activeDna();
    await store.saveDnaVersion({ ...cur.prefs, myStyles: [] }, 'test: delete');
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#editor-notes .review-note', { timeout: 15000 });
  await settle(page, 500);
  check(await page.$eval('#edit-style', (s) => s.value) === mineId && await page.$('[data-id="style-pace"], [data-id="style-look"], [data-id="style-pace"].level-good') !== null, 'a video in a deleted style of yours keeps it, and the notes still use it');

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL + '#reference');
  await page.waitForSelector('#style-library .style-card');
  await settle(page);
  const sw1 = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  await page.locator('#style-library').screenshot({ path: path.join(S, 'phone-library.png') });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#edit-style');
  await settle(page, 600);
  const sw2 = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw1 <= 0 && sw2 <= 0, `no sideways scrolling on a phone (${sw1} px, ${sw2} px)`);

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All style library checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
