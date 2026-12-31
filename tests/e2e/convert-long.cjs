const { chromium } = require('playwright');
const path = require('path');
// A long phone video (HEVC) converted a minute at a time keeps every frame at its own time:
// the same number of frames, each within a millisecond of the original, none lost or doubled at
// the seams; the sound is the original's, as long as the picture; the result plays and seeks.
// LONG_FILE: an HEVC video over two minutes, under tests/e2e/fixtures (served by the test server).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FILE = process.env.LONG_FILE || 'long-hevc-3min.mov';
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.route(/^https:\/\//, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('crash', () => console.log('PAGE CRASHED'));
  page.on('console', (m) => console.log('  ', m.text().slice(0, 200)));
  await page.goto(URL);
  const t0 = Date.now();
  const r = await page.evaluate(async (FILE) => {
    const { convertToH264 } = await import('./js/convert.js');
    const mb = await import('./js/vendor/mediabunny.js');
    const file = new File([await (await fetch(`/tests/e2e/fixtures/${FILE}`)).blob()], 'long.mov', { type: 'video/quicktime' });
    const info = async (blob) => {
      const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
      const v = await input.getPrimaryVideoTrack();
      const a = await input.getPrimaryAudioTrack();
      const zero = await input.getFirstTimestamp();
      const ts = [];
      for await (const p of new mb.EncodedPacketSink(v).packets()) ts.push(p.timestamp - zero);
      ts.sort((x, y) => x - y);
      let aEnd = 0; let aCount = 0;
      if (a) for await (const p of new mb.EncodedPacketSink(a).packets()) { aEnd = Math.max(aEnd, p.timestamp - zero + p.duration); aCount++; }
      return { ts, aEnd, aCount, aCodec: a ? await a.getCodec() : null, vCodec: await v.getCodec() };
    };
    const before = await info(file);
    let last = '';
    const out = await convertToH264(file, { durationSec: before.ts.at(-1), name: 'long', onProgress: (f, m) => { if (m !== last) { last = m; console.log(m); } } });
    const after = await info(out);
    let maxDiff = 0;
    const n = Math.min(before.ts.length, after.ts.length);
    for (let i = 0; i < n; i++) maxDiff = Math.max(maxDiff, Math.abs(before.ts[i] - after.ts[i]));
    // It plays and seeks near the end.
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(out);
    await new Promise((ok, bad) => { v.onloadedmetadata = ok; v.onerror = () => bad(new Error('no play')); });
    v.currentTime = v.duration - 2;
    await new Promise((ok) => { v.onseeked = ok; });
    return { frames: [before.ts.length, after.ts.length], maxDiff, audio: [before.aEnd, after.aEnd, before.aCount, after.aCount], codecs: [before.vCodec, after.vCodec, after.aCodec], size: out.size, w: v.videoWidth, dur: v.duration, seekedTo: v.currentTime };
  }, FILE);
  const sec = ((Date.now() - t0) / 1000).toFixed(0);
  console.log(JSON.stringify(r));
  check(r.codecs[1] === 'avc', `converted to H.264 (${r.codecs[0]} → ${r.codecs[1]}) in ${sec} s`);
  check(r.frames[0] === r.frames[1], `every frame kept: ${r.frames[1]} of ${r.frames[0]}`);
  check(r.maxDiff < 0.001, `each frame at its original time (largest difference ${(r.maxDiff * 1000).toFixed(2)} ms)`);
  check(r.audio[2] === r.audio[3] && Math.abs(r.audio[0] - r.audio[1]) < 0.03, `the original sound, all of it (${r.audio[3]} of ${r.audio[2]} packets, ends at ${r.audio[1].toFixed(2)} s)`);
  check(r.w > 0 && r.seekedTo > r.dur - 3, `it plays and seeks to the end (${r.w} px wide, ${r.dur.toFixed(1)} s)`);
  await browser.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: a long video converted in pieces');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
