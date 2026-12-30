const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
// Copying a designer reference on Make, the way you do it: drop your video, copy a video you
// like, edit. The edit must be in that reference's look (its captions, pages, colour), with no
// icons, big punch words or title box the reference doesn't have.
//   npm run serve, then node tests/e2e/copy-designer.cjs
// Fixtures (not in git): mine-taglish.mp4 (a talking head in Taglish), ref-glow.mp4 (an orange
// podcast edit), ref-serif.mp4 (a red serif edit).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'copy-designer');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

async function choose(page, button, file) {
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click(button)]);
  await ch.setFiles(file);
}

const REFS = [
  { file: 'ref-glow.mp4', designer: 'studio-glow', caption: 'glow', name: /Podcast glow/ },
  { file: 'ref-serif.mp4', designer: 'studio-serif', caption: 'serif', name: /Red serif/ },
];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL);
  await page.waitForSelector('#make-drop');
  // Your own brand look is saved (a caption face and colour): a designer look still wins.
  await page.evaluate(async () => {
    const { activeDna } = await import('./js/store.js');
    const { saveDnaVersion } = await import('./js/store.js');
    const cur = await activeDna();
    await saveDnaVersion({ ...cur.prefs, look: { ...(cur.prefs.look || {}), captionStyle: 'fitness', accent: '#FFD21F', handle: 'yourname' } }, 'test brand');
  }).catch((e) => log('brand not set:', e.message));

  await choose(page, '#make-drop', path.join(F, 'mine-taglish.mp4'));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });

  for (const ref of REFS) {
    if (await page.isVisible('#make-keep-brand')) await page.setChecked('#make-keep-brand', true).catch(() => {});
    await choose(page, '#make-copy', path.join(F, ref.file));
    await page.waitForFunction(() => /Copied|Couldn’t/.test(document.querySelector('#make-copy-status')?.textContent || ''), null, { timeout: 300000 });
    const copied = await page.textContent('#make-copy-status');
    log('copy:', copied.slice(0, 160));
    check(/^Copied/.test(copied) && ref.name.test(copied), `${ref.file}: copied in the ${ref.designer} look`);

    const t0 = Date.now();
    await page.click('#make-go');
    let last = '';
    const tick = setInterval(async () => {
      const p = await page.textContent('#make-progress').catch(() => '');
      const now = (p || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (now !== last) log(`progress: ${now}`);
      last = now;
    }, 15000);
    try {
      await page.waitForFunction(() => document.querySelector('#watch, #make-results .post-card') || /didn’t work/.test(document.querySelector('#make-progress')?.textContent || ''), null, { timeout: 1500000 });
      if (!(await page.$('#watch, #make-results .post-card'))) {
        log('failed:', (await page.textContent('#make-progress')).replace(/\s+/g, ' '));
        const why = await page.evaluate(async () => {
          const db = await import('./js/db.js');
          const store = await import('./js/store.js');
          const { checkTimeline } = await import('./js/timeline.js');
          const ps = (await db.all('projects')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          const p = ps[0];
          const tl = await store.getTimeline(p.id);
          return checkTimeline(tl, p, await store.assetsMap()).filter((i) => i.severity === 'error').map((i) => `${i.code} ${i.message} ${JSON.stringify(tl.tracks.find((t) => t.id === i.trackId)?.clips.find((c) => c.id === i.clipId) || {}).slice(0, 400)}`);
        });
        log('errors:', why.join('\n'));
        throw new Error('the edit failed');
      }
    } catch (e) {
      await page.screenshot({ path: path.join(S, `${ref.caption}-stuck.png`), fullPage: true });
      throw e;
    } finally {
      clearInterval(tick);
    }
    log(`${ref.file}: edit in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    const pid = await page.$eval('#watch', (e) => e.dataset.project);
    const got = await page.evaluate(async (id) => {
      const db = await import('./js/db.js');
      const p = await db.get('projects', id);
      const store = await import('./js/store.js');
      const t = await store.getTimeline(id);
      const caps = t?.tracks.find((x) => x.id === 'captions')?.clips || [];
      return {
        look: { captionStyle: p.look.captionStyle, accent: p.look.accent, handle: p.look.handle, punchText: p.look.punchText, titleLook: p.look.titleLook, designer: p.look.customStyle?.designer, editStyle: p.look.editStyle },
        roles: caps.map((c) => c.role || 'caption'),
        scenes: caps.filter((c) => c.role === 'scene').map((c) => `${c.scene}: ${c.text}`),
      };
    }, pid);
    log(JSON.stringify(got.look));
    log('pages:', got.scenes.join(' | ') || 'none');
    const count = (r) => got.roles.filter((x) => x === r).length;
    check(got.look.captionStyle === ref.caption && got.look.designer === ref.designer, `${ref.file}: the edit's captions are the reference's (${got.look.captionStyle})`);
    check(!count('icon') && !count('big') && !count('chapter') && !count('title'), `${ref.file}: no icons, big words, cards or title box (${['icon', 'big', 'chapter', 'title'].map((r) => `${r} ${count(r)}`).join(', ')})`);
    check(count('caption') >= 4, `${ref.file}: captions on what you say (${count('caption')})`);
    check(count('scene') >= 1, `${ref.file}: at least one full-screen page (${count('scene')})`);
    check(got.look.punchText === false && !got.look.titleLook, `${ref.file}: no punch text or headline look`);
    check(got.look.handle === 'yourname', `${ref.file}: your @handle stays (${got.look.handle})`);
    // Pictures of the edit in the editor's preview: over the talking, and on each page.
    const marks = await page.evaluate(async (id) => {
      const store = await import('./js/store.js');
      const p = await store.get('projects', id);
      const tl = await store.getTimeline(id);
      const fps = p.rate.num / p.rate.den;
      const caps = tl.tracks.find((x) => x.id === 'captions').clips;
      const keyOf = (c) => {
        const k = (c.words || []).find((w) => w.k);
        return k ? c.start / fps + k.a + 0.6 : c.start / fps + c.duration / fps * 0.6;
      };
      const said = caps.filter((c) => !c.role).filter((c, i) => i % 3 === 1).slice(0, 5).map(keyOf);
      const pages = caps.filter((c) => c.role === 'scene').map((c) => (c.start + c.duration * 0.7) / fps);
      return { fps, at: [...said, ...pages].sort((x, y) => x - y) };
    }, pid);
    await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), pid);
    await page.waitForSelector('.preview-canvas', { timeout: 60000 });
    await page.waitForTimeout(1500);
    let n = 0;
    for (const sec of marks.at) {
      await page.$eval('.scrub', (el, f) => { el.value = String(f); el.dispatchEvent(new Event('input')); }, Math.round(sec * marks.fps));
      await page.waitForTimeout(900);
      await page.locator('.preview-canvas').screenshot({ path: path.join(S, `${ref.caption}-${String(n++).padStart(2, '0')}.png`) });
    }
    log(`${ref.file}: ${n} preview frames saved`);
    await page.goto(URL);
    await page.waitForSelector('#make-drop');
    if (!(await page.isVisible('#make-chosen'))) {
      await choose(page, '#make-drop', path.join(F, 'mine-taglish.mp4'));
      await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });
    }
  }

  await browser.close();
  if (errors.length) {
    console.log('ERRORS:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('PASS: copying a designer reference');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
