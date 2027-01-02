const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Words already burned into your video (captions from an earlier edit): the app sees them, and
// the edit covers them with a band and puts the new captions on it, so the two never show over
// each other. Clean recordings are left alone.
//  - mine-taglish.mp4 has captions burned in; myth.mp4, speech.mp4 and talk2.mp4 don't;
//  - Make on mine-taglish: the look covers the old words, the new captions sit on the band,
//    the review says so (with a fix to show them again), and the render has the band there;
//  - Make on myth: no band.
// A contact sheet of the render is saved (out/burned-text/mine-taglish-sheet.png). Uses the
// browser profile with the speech models (asr-taglish.cjs).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FX = path.join(__dirname, 'fixtures');
const OUT = path.join(__dirname, 'out', 'burned-text');
const PROFILE = process.env.ASR_PROFILE || path.join(__dirname, 'out', 'asr-profile');
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };

async function make(page, file) {
  await page.goto(URL + '#make');
  await page.waitForSelector('#make-step-video');
  if (await page.isVisible('#make-change')) await page.click('#make-change');
  await page.waitForSelector('#make-drop', { state: 'visible' });
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
  await ch.setFiles(path.join(FX, file));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });
  const old = await page.$eval('#watch', (e) => e.dataset.project).catch(() => null);
  await page.click('#make-go');
  await page.waitForFunction((old) => document.querySelector('#watch')?.dataset.project && document.querySelector('#watch').dataset.project !== old, old, { timeout: 900000 });
  const projectId = await page.$eval('#watch', (e) => e.dataset.project);
  return page.evaluate(async (projectId) => {
    const store = await import('./js/store.js');
    const { reviewEdit } = await import('./js/review.js');
    const { lookFor } = await import('./js/look.js');
    const project = await store.get('projects', projectId);
    const tl = await store.getTimeline(projectId);
    const assets = await store.assetsMap();
    const src = assets.get(tl.tracks.find((t) => t.id === 'main').clips[0].assetId);
    const report = reviewEdit({ timeline: tl, project, assets, transcripts: new Map(), look: lookFor(project, tl, project.look) });
    const note = report.notes.find((n) => n.id === 'burned-text');
    return { projectId, coverTitle: project.look.coverTitle || null, cover: project.look.cover || null, captionY: project.look.captionY ?? null, mid0: (await import('./js/look.js')).captionMid(project.look.captionStyle), style: project.look.captionStyle, burned: src.burnedText, note: note?.title || null };
  }, projectId);
}

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 1000 } });
  await ctx.route(/^https:\/\/(?!huggingface\.co|cdn-lfs|cas-bridge|cas-server|us\.aws\.cdn\.hf\.co)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|XNNPACK/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await page.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('creator-os-v')) await caches.delete(k); });
  await page.reload();
  await page.evaluate(async () => {
    const { clear, METADATA_STORES } = await import('./js/db.js');
    await clear([...METADATA_STORES, 'blobs', 'frames', 'embeddings']);
  });

  // 1. Which recordings have words in them.
  const seen = await page.evaluate(async (files) => {
    const { importFiles } = await import('./js/screens/footage.js');
    const { checkBurnedText } = await import('./js/autopilot.js');
    const out = {};
    for (const f of files) {
      const blob = await (await fetch(`./tests/e2e/fixtures/${f}`)).blob();
      const [a] = await importFiles([new File([blob], f, { type: 'video/mp4' })], 'source');
      out[f] = await checkBurnedText(a.id);
    }
    return out;
  }, ['mine-taglish.mp4', 'myth.mp4', 'speech.mp4', 'talk2.mp4']);
  for (const [f, b] of Object.entries(seen)) console.log(`  ${f}: ${JSON.stringify(b)}`);
  check(seen['mine-taglish.mp4']?.captions === true && seen['mine-taglish.mp4'].area, 'the captions burned into mine-taglish are seen, and where they are');
  for (const f of ['myth.mp4', 'speech.mp4', 'talk2.mp4']) check(seen[f] && seen[f].captions === false, `${f} is clean`);

  // 2. Make on it: the old words are covered, the new captions on the band.
  const mine = await make(page, 'mine-taglish.mp4');
  console.log('  mine-taglish edit:', JSON.stringify(mine));
  const a = mine.burned?.area;
  check(mine.cover && a && mine.cover.y0 <= a.y0 && mine.cover.y1 >= a.y1, `the edit covers the old words (band ${mine.cover?.y0}–${mine.cover?.y1}, words ${a?.y0}–${a?.y1})`);
  const mid = mine.cover ? (mine.cover.y0 + mine.cover.y1) / 2 : 0;
  check(mine.cover && Math.abs(mine.mid0 + mine.captionY - mid) < 0.06, `the new captions sit on the band (${mine.style} at ${(mine.mid0 + (mine.captionY || 0)).toFixed(2)}, band middle ${mid.toFixed(2)})`);
  check(/covered/.test(mine.note || ''), `the review says so (${mine.note})`);
  check(mine.coverTitle && mine.coverTitle.y1 < 0.45, `the old title at the top is covered under the new title card (${JSON.stringify(mine.coverTitle)})`);

  // 3. The render has the band there, on every frame with talking.
  const b64 = await page.evaluate(async (projectId) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const buf = new Uint8Array(await out.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, mine.projectId);
  const mp4 = path.join(OUT, 'mine-taglish.mp4');
  fs.writeFileSync(mp4, Buffer.from(b64, 'base64'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=1.5,scale=216:-2,tile=8x3', '-frames:v', '1', path.join(OUT, 'mine-taglish-sheet.png')]);
  // The band's own rows: dark in frames across the video (a new caption can sit on part of it).
  const W = 90;
  const H = 160;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', mp4, '-vf', `fps=2,scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  const n = Math.floor(raw.length / (W * H));
  let dark = 0;
  const y0 = Math.ceil(mine.cover.y0 * H) + 1;
  const y1 = Math.floor(mine.cover.y1 * H) - 1;
  for (let k = 0; k < n; k++) {
    let d = 0;
    let all = 0;
    for (let y = y0; y <= y1; y++) for (let x = 2; x < W - 2; x++) { all++; if (raw[k * W * H + y * W + x] < 40) d++; }
    if (d / all > 0.5) dark++;
  }
  check(dark / n > 0.8, `the render covers them in ${dark} of ${n} frames looked at`);

  // 4. A clean recording gets no band.
  const myth = await make(page, 'myth.mp4');
  check(!myth.cover, `a clean recording gets no band (${JSON.stringify(myth.cover)})`);
  check(errors.length === 0, `no errors in the page${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  await ctx.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: words already in your video are seen and covered');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
