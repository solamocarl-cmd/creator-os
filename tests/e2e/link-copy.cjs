const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Copy a video's style from its link, the way you do it on Make: paste the TikTok link, press
// Record it, and the app records the video from the platform's player in this tab (cut to the
// player, with its sound), then reads it like a file you drop in.
//
// The TikTok player is stood in for by a page on the same address that plays ref-serif.mp4 (the
// Red serif reference) and talks like TikTok's player (ready, playing, time, ended). The check:
// the style copied from the link is the style copied from the file itself: the same designer
// look, captions and colour, the same format, about the same cuts and pace, the same music
// and sound effects.
// Needs full Chromium (channel 'chromium') for tab recording.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FX = path.join(__dirname, 'fixtures');
const OUT = path.join(__dirname, 'out', 'link-copy');
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };
// The platform's player streams H.264 (this Chromium has no HEVC decoder): the same video, re-encoded.
const REF_H264 = path.join(FX, 'ref-serif-h264.mp4');
if (!fs.existsSync(REF_H264)) require('child_process').execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(FX, 'ref-serif.mp4'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', REF_H264]);
const LINK = 'https://www.tiktok.com/@yourname/video/7312345678901234567';
const IG_LINK = 'https://www.instagram.com/reel/C1a2B3c4D5e/';

// Instagram's player says nothing: you press play, it plays once, stops on its last frame and
// then shows a "watch again" card, like the real one.
const IG_PLAYER = `<!doctype html><body style="margin:0;background:#000;overflow:hidden;font:16px sans-serif">
<video id="v" src="/__fx/ref.mp4" playsinline style="width:100vw;height:100vh;object-fit:contain;display:block"></video>
<div id="again" style="display:none;position:absolute;inset:auto 0 40% 0;text-align:center;color:#fff;background:rgba(0,0,0,.55);padding:12px">Watch again on Instagram</div>
<script>
const v = document.getElementById('v');
document.body.addEventListener('click', () => v.play());
v.addEventListener('ended', () => setTimeout(() => { document.getElementById('again').style.display = 'block'; }, 300));
</script></body>`;

const PLAYER = `<!doctype html><body style="margin:0;background:#000;overflow:hidden">
<video id="v" src="/__fx/ref.mp4" playsinline style="width:100vw;height:100vh;object-fit:contain;display:block"></video>
<script>
const v = document.getElementById('v');
const send = (type, value) => parent.postMessage({ type, value, 'x-tiktok-player': true }, '*');
addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'play') v.play();
  if (d.type === 'seekTo') v.currentTime = d.value || 0;
  if (d.type === 'unMute') v.muted = false;
});
v.addEventListener('playing', () => send('onStateChange', { state: 1 }));
v.addEventListener('ended', () => send('onStateChange', { state: 0 }));
setInterval(() => send('onCurrentTime', { currentTime: v.currentTime, duration: v.duration || 0 }), 250);
send('onPlayerReady', {});
</script></body>`;

async function copied(page) {
  const log = setInterval(async () => {
    try { console.log('  …', JSON.stringify(await page.evaluate(() => [document.querySelector('#rec-status')?.textContent, document.querySelector('#rec-clock')?.textContent, document.querySelector('#make-copy-status')?.textContent].map((x) => (x || '').slice(0, 140))))); } catch {}
  }, 10000);
  try {
    await page.waitForFunction(() => /^(Copied|Couldn’t)/.test(document.querySelector('#make-copy-status')?.textContent || ''), null, { timeout: Number(process.env.COPY_TIMEOUT || 600000) });
  } finally { clearInterval(log); }
  return page.textContent('#make-copy-status');
}

const styleOf = (page) => page.evaluate(async () => {
  const { myStyles } = await import('./js/screens/styles-ui.js');
  const list = await myStyles();
  return list[list.length - 1];
});

(async () => {
  // Playwright mutes Chromium by default; a muted tab records silence (the app says so).
  const browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--mute-audio'], args: ['--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  await ctx.route('https://www.tiktok.com/**', (r) => {
    const u = r.request().url();
    if (u.includes('/oembed')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ title: 'paano ka magiging consistent', author_unique_id: 'yourname', embed_product_id: '7312345678901234567' }) });
    if (u.includes('/__fx/ref.mp4')) return r.fulfill({ path: REF_H264 });
    if (u.includes('/player/v1/')) return r.fulfill({ contentType: 'text/html', body: PLAYER });
    return r.abort();
  });
  await ctx.route('https://www.instagram.com/**', (r) => {
    const u = r.request().url();
    if (u.includes('/__fx/ref.mp4')) return r.fulfill({ path: REF_H264 });
    if (u.includes('/embed')) return r.fulfill({ contentType: 'text/html', body: IG_PLAYER });
    return r.abort();
  });
  const page = await ctx.newPage();
  if (process.env.DEBUG) await page.addInitScript(() => {
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (...a) { window.__chunks = []; this.addEventListener('dataavailable', (e) => window.__chunks.push(e.data)); return start.apply(this, a); };
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.DEBUG) page.on('console', (m) => console.log('  [page]', m.type(), m.text().slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|XNNPACK/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL + '#make');
  await page.waitForSelector('#make-copy-link');

  // 1. Paste the link, record it.
  await page.fill('#make-copy-link', LINK);
  await page.click('#make-copy-link-go');
  await page.waitForSelector('#rec-start:not([disabled])', { timeout: 20000 });
  check(/Record the TikTok video/.test(await page.textContent('#rec-status')), 'the recorder opens on the link, ready to record');
  await page.click('#rec-start');
  await page.waitForSelector('#rec-size:not([hidden])', { timeout: 30000 });
  const sizeNote = await page.textContent('#rec-size');
  console.log('  ' + sizeNote);
  await page.waitForFunction(() => /^Recording/.test(document.querySelector('#rec-status')?.textContent || ''), null, { timeout: 30000 });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: path.join(OUT, 'recording.png') });
  const t0 = Date.now();
  const fromLink = await copied(page).catch(async (e) => {
    if (process.env.DEBUG) {
      const b64 = await page.evaluate(async () => { const b = new Blob(window.__chunks || []); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); });
      fs.writeFileSync(path.join(OUT, 'recorded.bin'), Buffer.from(b64, 'base64'));
      console.log('  saved the recording to out/link-copy/recorded.bin');
    }
    throw e;
  });
  console.log(`  from the link (${((Date.now() - t0) / 1000).toFixed(0)} s after recording): ${fromLink.slice(0, 220)}`);
  check(/^Copied/.test(fromLink), 'the link is copied');
  if (process.env.DEBUG) {
    const b64 = await page.evaluate(async () => { const b = new Blob(window.__chunks || []); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); });
    fs.writeFileSync(path.join(OUT, 'recorded.bin'), Buffer.from(b64, 'base64'));
  }
  const rec = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const a = (await all('assets')).find((x) => x.recordedFromPlayer);
    const an = a ? (await all('analyses')).find((x) => x.assetId === a.id) : null;
    return a && { title: a.title, linkUrl: a.linkUrl, dur: a.durationSec, w: a.width, h: a.height, sound: a.recordedSound, audio: a.hasAudio ?? null, type: a.mime || a.type, cuts: an?.cuts?.length, shots: an?.shotCount, avg: an?.avgShotSec };
  });
  console.log('  recording:', JSON.stringify(rec));
  check(!!rec && rec.linkUrl === LINK && rec.title === 'paano ka magiging consistent', 'the recording is kept as a reference tied to its link and title');
  check(rec && Math.abs(rec.dur - 25.33) < 1, `it is the whole video, from its first frame to its end (${rec?.dur?.toFixed(2)} s of 25.33 s)`);
  check(rec && Math.abs(rec.w / rec.h - 720 / 1280) < 0.03, `only the player is recorded, in the video's shape (${rec?.w}×${rec?.h})`);
  check(rec?.sound === true, 'with its sound');
  check(rec && rec.h >= 780, `the player is shown as tall as the window allows, so the copy is sharp (${rec?.w}×${rec?.h}; before: 340×604)`);
  check(/pixels here/.test(sizeNote), 'the recorder says how sharp the copy will be');
  const viaLink = await styleOf(page);

  // 2. The same video as a file.
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-copy')]);
  await ch.setFiles(path.join(FX, 'ref-serif.mp4'));
  await page.waitForFunction((prev) => (document.querySelector('#make-copy-status')?.textContent || '') !== prev && /^(Copied|Couldn’t)/.test(document.querySelector('#make-copy-status')?.textContent || ''), fromLink, { timeout: 600000 });
  const viaFile = await styleOf(page);
  const fileAn = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const a = (await all('assets')).find((x) => x.role === 'reference' && !x.recordedFromPlayer && x.kind === 'video');
    const an = (await all('analyses')).find((x) => x.assetId === a.id);
    return { cuts: an.cuts?.length, shots: an.shotCount, avg: an.avgShotSec };
  });

  // 3. The same style either way.
  const r1 = viaLink.recipe; const r2 = viaFile.recipe;
  const L1 = r1.look || {}; const L2 = r2.look || {};
  console.log('  link:', JSON.stringify({ designer: viaLink.designer, ...r1, look: L1 }).slice(0, 700));
  console.log('  file:', JSON.stringify({ designer: viaFile.designer, ...r2, look: L2 }).slice(0, 700));
  check(viaLink.designer === 'studio-serif' && viaFile.designer === 'studio-serif', `both are the Red serif designer look (${viaLink.designer}, ${viaFile.designer})`);
  check(L1.captionStyle === L2.captionStyle && L1.accent === L2.accent, `the same captions and colour (${L1.captionStyle} ${L1.accent} / ${L2.captionStyle} ${L2.accent})`);
  check(Math.abs((rec?.shots || 0) - fileAn.shots) <= 2 && Math.abs(rec.avg - fileAn.avg) <= Math.max(0.35, fileAn.avg * 0.2), `the same cuts and pace (${rec?.shots} shots, ${rec?.avg} s average / ${fileAn.shots} shots, ${fileAn.avg} s)`);
  check(r1.mood === r2.mood && r1.sfx === r2.sfx && r1.music === r2.music, `the same music and sound effects (${r1.mood}, sfx ${r1.sfx} / ${r2.mood}, sfx ${r2.sfx})`);
  const keys = [...new Set([...Object.keys(r1), ...Object.keys(r2)])].filter((k) => k !== 'look');
  const differ = keys.filter((k) => JSON.stringify(r1[k]) !== JSON.stringify(r2[k]));
  const lookDiffer = [...new Set([...Object.keys(L1), ...Object.keys(L2)])].filter((k) => JSON.stringify(L1[k]) !== JSON.stringify(L2[k]));
  console.log(`  differences: ${[...differ.map((k) => `${k}: ${JSON.stringify(r1[k])} vs ${JSON.stringify(r2[k])}`), ...lookDiffer.map((k) => `look.${k}: ${JSON.stringify(L1[k])} vs ${JSON.stringify(L2[k])}`)].join('; ') || 'none'}`);
  check(differ.length + lookDiffer.length <= 3, `the rest of the style matches too (${differ.length + lookDiffer.length} small differences)`);

  // 4. Instagram: press play, and the recording stops by itself when the video ends.
  await page.goto(URL + '#make');
  await page.reload();
  await page.waitForSelector('#make-copy-link');
  await page.fill('#make-copy-link', IG_LINK);
  await page.click('#make-copy-link-go');
  await page.waitForSelector('#rec-start:not([disabled])', { timeout: 20000 });
  await page.click('#rec-start');
  await page.waitForFunction(() => /Waiting for the video to play/.test(document.querySelector('#rec-status')?.textContent || ''), null, { timeout: 30000 });
  await page.frameLocator('#rec-frame').locator('body').click();
  const igText = await copied(page);
  check(/^Copied/.test(igText), `an Instagram link is copied without pressing Stop (${igText.slice(0, 80)})`);
  const ig = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const a = (await all('assets')).find((x) => x.recordedFromPlayer && x.platform === 'instagram');
    const an = a ? (await all('analyses')).find((x) => x.assetId === a.id) : null;
    return a && { dur: a.durationSec, shots: an?.shotCount, avg: an?.avgShotSec };
  });
  const igStyle = await styleOf(page);
  console.log('  instagram:', JSON.stringify(ig), igStyle?.designer);
  check(ig && ig.dur > 25.33 - 0.5 && ig.dur < 25.33 + 1.3, `it stops at the end: the whole video and not much more (${ig?.dur?.toFixed(2)} s of 25.33 s)`);
  check(ig && Math.abs(ig.shots - fileAn.shots) <= 2, `with the same cuts (${ig?.shots} shots / ${fileAn.shots})`);
  check(igStyle?.designer === 'studio-serif' && igStyle.recipe?.look?.captionStyle === L2.captionStyle, `and the same look (${igStyle?.designer}, ${igStyle?.recipe?.look?.captionStyle})`);

  // 5. On a phone (no tab recording), the saved video is chosen in the same box.
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  await phone.route('https://api.anthropic.com/**', (r) => r.abort());
  await phone.route('https://www.tiktok.com/**', (r) => (r.request().url().includes('/oembed') ? r.fulfill({ contentType: 'application/json', body: JSON.stringify({ title: 'paano ka magiging consistent', author_unique_id: 'yourname', embed_product_id: '7312345678901234567' }) }) : r.fulfill({ contentType: 'text/html', body: PLAYER })));
  const mp = await phone.newPage();
  mp.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  await mp.goto(URL + '#make');
  await mp.waitForSelector('#make-copy-link');
  await mp.fill('#make-copy-link', LINK);
  await mp.click('#make-copy-link-go');
  await mp.waitForSelector('#rec-pick', { timeout: 20000 });
  check(await mp.isVisible('#rec-cannot') && /Share → Save video/.test(await mp.textContent('#rec-cannot')), 'on a phone it says how to save the video, and offers to choose it');
  await mp.setInputFiles('#rec-pick-file', REF_H264);
  const phoneText = await copied(mp);
  const phoneStyle = await styleOf(mp);
  check(/^Copied/.test(phoneText) && phoneStyle?.designer === 'studio-serif', `the chosen video is copied whole (${phoneStyle?.designer}: ${phoneText.slice(0, 60)})`);
  await phone.close();

  // 6. The Reference Lab offers the same for a link.
  await page.goto(URL + '#reference');
  await page.reload();
  await page.waitForSelector('#ref-link');
  await page.fill('#ref-link', LINK);
  await page.click('#ref-link-add');
  await page.waitForSelector('#rec-start', { timeout: 20000 });
  check(await page.isVisible('#rec-tap'), 'the Reference Lab opens the same recorder for a link, with tapping the cuts as the other choice');
  await page.click('#rec-cancel');
  check(errors.length === 0, `no errors in the page${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await browser.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: a link is copied like the video itself');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
