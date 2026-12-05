const { chromium } = require('playwright');
// Measuring footage: cuts must land on the exact frame, flashes and camera motion must not
// count, dissolves and fades are found, and the slower seeking path (for files WebCodecs
// can't decode) gives the same answer. Needs the fixtures and the app served.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol + 1e-6;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#view h1');

  const measure = (file, { refuse = false } = {}) => page.evaluate(async ({ file, refuse }) => {
    const { importFiles } = await import('./js/screens/footage.js');
    const { analyzeAsset } = await import('./js/media.js');
    const blob = await (await fetch(`tests/e2e/fixtures/${file}`)).blob();
    const [a] = await importFiles([new File([blob], file, { type: 'video/mp4' })], 'reference');
    const real = VideoDecoder.isConfigSupported;
    if (refuse) VideoDecoder.isConfigSupported = async (config) => ({ supported: false, config });
    const t0 = performance.now();
    try {
      const r = await analyzeAsset(a);
      return { ms: Math.round(performance.now() - t0), cuts: r.cutDetails, frameExact: r.frameExact, framesChecked: r.framesChecked, note: r.notes[0], evidence: r.evidence.length };
    } finally {
      VideoDecoder.isConfigSupported = real;
    }
  }, { file, refuse });

  const ref = await measure('reference.mp4');
  log('reference.mp4', JSON.stringify(ref.cuts.map((c) => c.t)), `${ref.framesChecked} frames, ${ref.ms} ms`);
  check(JSON.stringify(ref.cuts.map((c) => c.t)) === JSON.stringify([1.5, 3, 4.5, 6]), 'reference.mp4: four cuts on the exact frames (1.5, 3, 4.5, 6 s)');
  check(ref.frameExact && ref.framesChecked === 225, 'every one of its 225 frames was checked');

  const talk = await measure('talk2.mp4');
  check(talk.cuts.length === 0, `talk2.mp4 (one continuous shot with moving parts): no cuts (${talk.cuts.length})`);

  const ed = await measure('edits.mp4');
  log('edits.mp4', JSON.stringify(ed.cuts));
  const kinds = ed.cuts.map((c) => c.kind);
  check(ed.cuts.length === 3, `edits.mp4: three transitions, and the white flash isn't one (${ed.cuts.length})`);
  check(kinds[0] === 'cut' && near(ed.cuts[0].t, 2, 0), 'the hard cut out of fast motion is at exactly 2.000 s');
  check(kinds[1] === 'dissolve' && near(ed.cuts[1].t, 3.7, 0.1), `the dissolve is found at its middle (${ed.cuts[1]?.t} s, expected 3.7 ± 0.1)`);
  check(kinds[2] === 'fade' && ed.cuts[2].t > 4.8 && ed.cuts[2].t < 5.4, `the fade through black is found at its darkest frame, inside the fade (${ed.cuts[2]?.t} s, fade runs 4.8-5.4 s)`);

  // When WebCodecs can't decode the file, frames are sampled with seeks and cuts refined.
  const slow = await measure('reference.mp4', { refuse: true });
  log('reference.mp4 by seeking', JSON.stringify(slow.cuts.map((c) => c.t)), `${slow.ms} ms`);
  check(slow.cuts.length === 4 && slow.cuts.every((c, i) => near(c.t, [1.5, 3, 4.5, 6][i], 1 / 30)), 'by seeking: the same four cuts, each within one frame');
  check(/narrowed down to its exact frame/.test(slow.note), 'the note says how it was measured');
  const slowEd = await measure('edits.mp4', { refuse: true });
  log('edits.mp4 by seeking', JSON.stringify(slowEd.cuts));
  check(slowEd.cuts.length === 3 && near(slowEd.cuts[0].t, 2, 1 / 30), 'by seeking: edits.mp4 gives the same three transitions, the cut within one frame');

  // The renderer must use the same clock: a clip starting at 1.5 s of reference.mp4 (the first
  // blue frame, right after the red shot) must render blue, not the last red frame.
  const px = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const a = (await store.listAssets()).find((x) => x.title === 'reference');
    const p = await store.createProject({ title: 'Frame check', aspect: '9:16', rate: a.rate });
    const tl = await store.getTimeline(p.id);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'c1', title: 'blue', assetId: a.id, srcIn: 45, srcOut: 75, start: 0, duration: 30, zoom: 1, volume: 1 });
    const out = await renderInBrowser({ project: p, timeline: tl, assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 9, height: 16, fit: 'fill' });
    const first = await sink.getCanvas(0);
    return Array.from(first.canvas.getContext('2d').getImageData(4, 8, 1, 1).data.slice(0, 3));
  });
  check(px[2] > 150 && px[0] < 80, `a clip starting on the first blue frame renders blue from its first frame (rgb ${px.join(', ')})`);

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All analysis checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
