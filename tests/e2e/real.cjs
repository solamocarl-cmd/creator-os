const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Runs one real recording through Quick Post and keeps what came out, to look at:
//   node tests/e2e/real.cjs path/to/recording.mp4 [format] [seconds]
// Saves tests/e2e/out/real/<name>.mp4 and <name>.json (the face found, the cuts, the
// captions, what the edit did), and checks the basics: it finished, vertical, AAC sound,
// shorter than the recording, captions from what was said, the face found and aimed at.
const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.log('Usage: node tests/e2e/real.cjs path/to/recording.mp4 [format] [seconds]');
  process.exit(2);
}
const format = process.argv[3] || 'tip';
const seconds = process.argv[4] || '30';
const OUT = path.join(__dirname, 'out', 'real');
fs.mkdirSync(OUT, { recursive: true });
const name = path.basename(file).replace(/\.[^.]+$/, '');
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#quick');
  await page.waitForSelector('#quick-file');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#quick-file')]);
  await chooser.setFiles(path.resolve(file));
  await page.waitForSelector('.quick-chosen', { timeout: 120000 });
  await page.click(`.choice[data-format="${format}"]`).catch(() => log(`no format ${format}, using the default`));
  await page.click(`.choice[data-length="${seconds}"]`).catch(() => log(`no length ${seconds}, using the default`));
  const t0 = Date.now();
  await page.click('#quick-go');
  await page.waitForFunction(() => /^(Done|Stopped|Your edit is ready: watch it below)$/.test(document.querySelector('.quick-progress .panel-title')?.textContent || ''), null, { timeout: 900000 });
  // Watch it first: a look at the edit in the player, then make the video.
  if (/ready/.test(await page.textContent('.quick-progress .panel-title'))) {
    const headline = await page.textContent('.edit-done-headline').catch(() => '');
    log('headline:', headline);
    check(headline && !/…|\[object/.test(headline), `the headline is whole (${headline})`);
    await page.click('#watch-play');
    await page.waitForTimeout(2500);
    await page.locator('#watch').screenshot({ path: path.join(OUT, `${name}-watch.png`) }).catch(() => {});
    await page.click('#watch-make');
    await page.waitForFunction(() => /^(Done|Stopped)$/.test(document.querySelector('.quick-progress .panel-title')?.textContent || ''), null, { timeout: 900000 });
  }
  const outcome = await page.textContent('.quick-progress .panel-title');
  check(outcome === 'Done', `Quick Post finished in ${((Date.now() - t0) / 1000).toFixed(0)} s (${outcome}${outcome === 'Stopped' ? `: ${await page.textContent('.quick-progress .error-text').catch(() => '')}` : ''})`);
  if (outcome === 'Done') {
    await page.waitForSelector('.quick-results .post-card');
    await page.locator('.quick-progress').screenshot({ path: path.join(OUT, `${name}-crew.png`) }).catch(() => {});
    const pid = await page.getAttribute('.quick-results .post-card', 'data-id');
    const f = await page.evaluate(async (id) => {
      const db = await import('./js/db.js');
      const M = await import('./js/vendor/mediabunny.js');
      const p = await db.get('posts', id);
      const rec = await db.get('blobs', p.blobId);
      const input = new M.Input({ source: new M.BlobSource(rec.blob), formats: M.ALL_FORMATS });
      const v = await input.getPrimaryVideoTrack();
      const a = await input.getPrimaryAudioTrack();
      const tl = await db.get('timelines', p.projectId);
      const track = (k) => tl.tracks.find((t) => t.id === k)?.clips || [];
      const main = track('main');
      const asset = await db.get('assets', main[0]?.assetId);
      const words = (await db.get('transcripts', asset?.id))?.words || null;
      const out = {
        w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), dur: await input.computeDuration(), audio: a ? await a.getCodec() : null,
        recordingSec: asset?.durationSec, focus: asset?.focus ?? null,
        look: (await db.get('projects', p.projectId)).look,
        main: main.map((c) => ({ srcIn: c.srcIn, srcOut: c.srcOut, zoom: c.zoom || 1, push: c.push || 0 })),
        captions: track('captions').map((c) => ({ role: c.role || 'caption', text: c.text, start: c.start, dur: c.duration })),
        heard: words ? words.map((x) => x.w).join(' ') : null,
        language: (await db.get('transcripts', asset?.id))?.language || null,
        edit: p.edit, caption: p.caption,
        log: document.querySelector('#quick-log')?.textContent || '',
        bytes: Array.from(new Uint8Array(await rec.blob.arrayBuffer())),
      };
      input.dispose();
      return out;
    }, pid);
    fs.writeFileSync(path.join(OUT, `${name}.mp4`), Buffer.from(f.bytes));
    delete f.bytes;
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(f, null, 2));
    log('heard:', `(${f.language})`, (f.heard || '').slice(0, 300));
    log('captions:', f.captions.map((c) => c.text).join(' | ').slice(0, 300));
    log('shots:', JSON.stringify(f.main));
    log('face:', JSON.stringify(f.focus));
    check(f.w === 1080 && f.h === 1920 && f.audio === 'aac', `vertical 1080×1920 with AAC sound (${f.w}×${f.h}, ${f.audio})`);
    check(f.dur < f.recordingSec, `shorter than the recording (${f.recordingSec?.toFixed(1)} s → ${f.dur.toFixed(1)} s)`);
    check(f.captions.filter((c) => c.role === 'caption').length >= 3, `captions from what was said (${f.captions.length})`);
    check(!!f.focus, 'found the person in the picture');
    check(f.main.some((c) => c.push > 0), 'shots push in');
  }
  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : `No page errors. Saved ${path.join(OUT, name)}.mp4`);
  process.exit(errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
