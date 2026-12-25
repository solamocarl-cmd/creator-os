const { chromium } = require('playwright');
const path = require('path');
// How long each Quick Post step takes on a recording: import, transcribe (speech model already
// downloaded, as on every day after the first), measure, face, edit, assemble, render, caption.
// node tests/e2e/pipeline-speed.cjs <video> [<another video> ...]   (needs npm run serve).
// Give two different files to see the second day: the speech model already downloaded.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const files = process.argv.slice(2).filter((a) => !/^\d+$/.test(a));
const runs = files.length;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(URL + '#footage');
  await page.waitForSelector('#view:not([aria-busy])');
  for (let run = 0; run < runs; run++) {
    await page.goto(URL + '#quick');
    await page.waitForSelector('#quick-file');
    const count = () => page.evaluate(async () => (await (await import('./js/db.js')).all('assets')).filter((a) => a.kind === 'video').length);
    const before = await count();
    const t0 = Date.now();
    const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#quick-file')]);
    await ch.setFiles(path.resolve(files[run]));
    for (let i = 0; i < 3000 && (await count()) <= before; i++) await page.waitForTimeout(100);
    await page.waitForSelector('.quick-chosen', { timeout: 300000 });
    const importMs = Date.now() - t0;
    const r = await page.evaluate(async () => {
      const { all } = await import('./js/db.js');
      const { makePost } = await import('./js/autopilot.js');
      const src = (await all('assets')).filter((a) => a.kind === 'video').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      const t = performance.now();
      const at = {};
      const msgs = [];
      let last = t;
      await makePost(src, { formatId: 'tip', lengthSec: 15, onStep: (id, st, msg) => {
        const n = performance.now();
        if ((st === 'running' || !(id in at)) && !(id in at)) at[id] = { start: n - t };
        if (msg && st === 'running') msgs.push([Math.round(n - last), id, String(msg).slice(0, 50)]);
        last = n;
        if ((st === 'done' || st === 'skipped') && at[id]) at[id].ms = Math.round(n - t - at[id].start);
      } });
      const { get } = await import('./js/db.js');
      const post = (await all('posts')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      const render = post?.renderId ? (await get('renders', post.renderId))?.report?.timing : null;
      const timing = render || (await all('renders')).map((r) => r.report?.timing).filter(Boolean).pop() || null;
      const jobs = (await all('jobs')).filter((j) => j.label?.includes(src.title)).map((j) => `${j.type}:${j.status}:${Math.round((new Date(j.finishedAt) - new Date(j.startedAt)) / 100) / 10}s`);
      return { total: Math.round(performance.now() - t), at, msgs, timing, jobs };
    });
    console.log(`run ${run + 1}: import ${importMs} ms, Quick Post ${r.total} ms`);
    for (const [id, v] of Object.entries(r.at)) console.log(`  ${id.padEnd(10)} ${String(v.ms).padStart(6)} ms`);
    if (r.timing) console.log('  render parts:', JSON.stringify(r.timing));
    console.log('  jobs:', r.jobs.join(', '));
    if (process.env.BENCH) {
      const b = await page.evaluate(async () => {
        const { all } = await import('./js/db.js');
        const { getTimeline } = await import('./js/store.js');
        const { lookFor, overlaysAt, drawOverlays, loadLookFonts } = await import('./js/look.js');
        const { gradeCanvas } = await import('./js/picture.js');
        const { drawComposite } = await import('./js/preview.js');
        const { timelineDuration } = await import('./js/timeline.js');
        const proj = (await all('projects')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
        const tl = await getTimeline(proj.id);
        const look = lookFor(proj, tl, tl.look || proj.look);
        await loadLookFonts();
        const W = 1080, H = 1920, total = timelineDuration(tl), rate = tl.rate || proj.rate;
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext('2d', { alpha: false });
        const img = new OffscreenCanvas(W, H);
        const ic = img.getContext('2d');
        const g = ic.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#a63'); g.addColorStop(1, '#246'); ic.fillStyle = g; ic.fillRect(0, 0, W, H);
        const src = { image: img, width: W, height: H, rect: { x: 0, y: 0, width: W, height: H } };
        const time = (fn) => { const t = performance.now(); for (let f = 0; f < total; f++) fn(f); return +((performance.now() - t) / total).toFixed(2); };
        return {
          picture: JSON.stringify(look.picture || null), frames: total,
          drawImageMs: time(() => { ctx.drawImage(img, 0, 0); }),
          gradeMs: look.picture ? time(() => gradeCanvas(ctx, W, H, look.picture)) : 0,
          overlaysMs: time((f) => drawOverlays(ctx, W, H, overlaysAt(tl, f, rate), { ...look, progress: f / total })),
          compositeMs: time((f) => drawComposite(ctx, W, H, src, { zoom: 1 }, overlaysAt(tl, f, rate), { ...look, progress: f / total })),
        };
      });
      console.log('  draw bench (ms per frame):', JSON.stringify(b));
    }
    if (process.env.MSGS) console.log(r.msgs.filter((m) => m[0] > Number(process.env.MSGS)).map((m) => `   +${m[0]} ms before: ${m[1]} ${m[2]}`).join('\n'));
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
