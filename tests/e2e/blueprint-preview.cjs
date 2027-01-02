const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// The blueprint picks the best clip and lets you preview it, and the background music:
//  - two B-roll clips nobody indexed (running on a treadmill, sleeping in bed) under a fitness
//    talk (myth.mp4: cardio, training, rest): making the blueprint indexes them, and each cutaway
//    is the clip that shows what is said there, marked best match, with the other as a second
//    choice that starts at its best moment,
//  - every shot and cutaway has a Preview that plays just its piece of the clip,
//  - the soundtrack card plays the music the video will get, lets you choose another mood or
//    your own track, and sending to the timeline uses the music you listened to.
// Fixtures: myth.mp4 and music.m4a (make-fixtures.sh). Models are kept in a browser profile
// (shared with asr-taglish.cjs), so they download once.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FX = path.join(__dirname, 'fixtures');
const OUT = path.join(__dirname, 'out', 'blueprint-preview');
const PROFILE = process.env.ASR_PROFILE || path.join(__dirname, 'out', 'asr-profile');
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };

// Two B-roll clips that plainly show one thing each.
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
function clip(name, color, lines) {
  const file = path.join(OUT, `${name}.mp4`);
  if (!fs.existsSync(file)) {
    const text = lines.map((t, i) => `drawtext=fontfile=${FONT}:text='${t}':fontsize=64:fontcolor=white:x=(w-text_w)/2:y=${140 + i * 90}`).join(',');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x480:r=30:d=6`, '-vf', text, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  }
  return file;
}
const run = clip('running-cardio', '0x8a2a0a', ['RUNNING', 'CARDIO', 'TREADMILL']);
const sleep = clip('sleeping-rest', '0x141a40', ['SLEEPING', 'REST DAY', 'BED']);
// Which clip fits a sentence, by what it is about.
const fits = (said) => (/cardio|fat/i.test(said) ? 'clip A' : /rest|grow/i.test(said) ? 'clip B' : null);

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1200, height: 1000 } });
  await ctx.route(/^https:\/\/(?!huggingface\.co|cdn-lfs|cas-bridge|cas-server|us\.aws\.cdn\.hf\.co)/, (r) => r.abort());
  const files = { 'myth.mp4': path.join(FX, 'myth.mp4'), 'music.m4a': path.join(FX, 'music.m4a'), 'running-cardio.mp4': run, 'sleeping-rest.mp4': sleep };
  for (const [f, p] of Object.entries(files)) await ctx.route(`**/__fixture/${f}`, (r) => r.fulfill({ path: p }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(URL);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await page.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('creator-os-v')) await caches.delete(k); });
  await page.reload();
  // A clean library for this test (the models stay in the browser cache).
  await page.evaluate(async () => {
    const { clear, METADATA_STORES } = await import('./js/db.js');
    await clear([...METADATA_STORES, 'blobs', 'frames', 'embeddings']);
  });

  const t0 = Date.now();
  const made = await page.evaluate(async () => {
    const { importFile } = await import('./js/media.js');
    const { transcribeAsset, asrModel, assetEmbeddings } = await import('./js/ai-local.js');
    const { createProject, createBlueprint } = await import('./js/store.js');
    const file = async (name, type) => new File([await (await fetch(`/__fixture/${name}`)).blob()], name, { type });
    const source = await importFile(await file('myth.mp4', 'video/mp4'), { role: 'source' });
    await importFile(await file('running-cardio.mp4', 'video/mp4'), { role: 'broll', title: 'clip A' });
    await importFile(await file('sleeping-rest.mp4', 'video/mp4'), { role: 'broll', title: 'clip B' });
    await importFile(await file('music.m4a', 'audio/mp4'), { role: 'music', title: 'My song' });
    const before = (await assetEmbeddings()).size;
    await transcribeAsset(source, { model: await asrModel(), language: 'en' });
    const project = await createProject({ title: 'Fitness myths', aspect: '9:16', rate: { num: 30, den: 1 } });
    const bp = await createBlueprint(project, { source, direction: 'dna', brief: '' });
    return { projectId: project.id, before, after: (await assetEmbeddings()).size, left: (await (await import('./js/db.js')).all('assets')).length - 4, matched: bp.summary.brollMatched, note: bp.summary.brollNote };
  });
  console.log(`  blueprint made in ${((Date.now() - t0) / 1000).toFixed(0)} s (${made.matched} cutaways matched${made.note ? `; ${made.note}` : ''})`);
  check(made.before === 0 && made.after === 2 && made.left === 0, `B-roll nobody indexed was indexed when the blueprint was made (${made.before} → ${made.after})`);

  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'blueprint')), made.projectId);
  await page.waitForSelector('.suggestions .sugg', { timeout: 30000 });
  const cuts = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const name = new Map((await all('assets')).map((a) => [a.id, a.title]));
    return (await all('suggestions')).filter((x) => x.track === 'broll').map((x) => ({ id: x.id, said: x.said, pick: name.get(x.assetId), alts: x.alts.map((a) => `${name.get(a.assetId)} ${Math.round(a.score * 100)}`) }));
  });
  for (const c of cuts) console.log(`  cutaway under “${c.said}”: ${c.pick} (${c.alts.join(', ')})`);
  const judged = cuts.filter((c) => fits(c.said));
  check(judged.length >= 1 && judged.every((c) => c.pick === fits(c.said)), `each cutaway is the clip that shows what is said there (${judged.filter((c) => c.pick === fits(c.said)).length} of ${judged.length} where it is clear)`);
  const first = judged[0] || cuts[0];
  const other = first.pick === 'clip A' ? 'clip B' : 'clip A';
  const sky = page.locator(`.sugg[data-id="${first.id}"]`);
  check(await sky.count() === 1, 'the cutaway has its card');
  const skyText = (await sky.innerText()).replace(/\s+/g, ' ');
  check(/Best match for “/.test(skyText), `its card says it is the best match (“${skyText.match(/Best match[^.]*\./)?.[0] || skyText.slice(0, 120)}”)`);

  // The clip picker: best first, with scores; choosing the other starts it at its best moment.
  await sky.locator('details.sugg-edit summary').click();
  const options = await sky.locator('select[aria-label="Footage"] option').allInnerTexts();
  console.log('  footage choices:', options.join(' | '));
  check(new RegExp(`★ Best match: ${first.pick} \\(\\d+\\)`).test(options[1] || '') && options.some((o) => o.includes(`Also fits: ${other} (`)), 'the footage choices list the best match first, with how well each fits');

  // Preview the cutaway: it plays just its piece.
  const play = sky.locator('.sugg-play');
  await play.click();
  const vid = sky.locator('video.sugg-video');
  await page.waitForFunction((el) => el && !el.paused && el.currentTime > 0.2, await vid.elementHandle(), { timeout: 15000 });
  const piece = await sky.evaluate(async (el) => {
    const v = el.querySelector('video.sugg-video');
    await new Promise((r) => setTimeout(r, 4000));
    return { paused: v.paused, t: v.currentTime, w: v.videoWidth };
  });
  check(piece.w > 0 && piece.paused && piece.t > 0.5 && piece.t < 6, `the cutaway preview plays its piece of the clip and stops at its end (${piece.t.toFixed(2)} s, ${piece.w} px wide)`);
  await page.screenshot({ path: path.join(OUT, 'blueprint-broll.png') });

  // A shot of the recording previews too.
  const shot = page.locator('.sugg', { has: page.locator('.sugg-play') }).filter({ hasText: 'myth' }).first();
  await shot.locator('.sugg-play').click();
  await page.waitForFunction((el) => { const v = el.querySelector('video'); return v && !v.paused && v.currentTime > 0; }, await shot.elementHandle(), { timeout: 15000 });
  check(true, 'a shot of the recording plays in its card');

  // Choosing the other clip: it starts at its best moment and the card says it's your pick.
  await sky.locator('select[aria-label="Footage"]').selectOption({ label: options.find((o) => o.includes(`Also fits: ${other}`)) });
  await page.waitForTimeout(800);
  const swapped = await page.evaluate(async (id) => {
    const { all } = await import('./js/db.js');
    const s = (await all('suggestions')).find((x) => x.id === id);
    return { title: s.title, status: s.status, srcIn: s.srcIn, alt: s.alts.find((a) => a.assetId === s.assetId) };
  }, first.id);
  check(swapped.title === `B-roll: ${other}` && swapped.status === 'modified' && swapped.alt, `the other clip can be chosen (${swapped.title}, from frame ${swapped.srcIn})`);

  // The background music: listen before it goes to the timeline.
  const st = page.locator('.sugg', { hasText: 'Soundtrack:' });
  const choice = st.locator('select.music-choice');
  const opts = await choice.locator('option').allInnerTexts();
  check(/^Best fit: \w+/.test(opts[0]) && opts.some((o) => /Your track: My song/.test(o)) && opts.includes('No music'), `the music can be chosen: ${opts[0]}, 7 moods, your own tracks, or none`);
  const mood = await st.locator('.music-play').getAttribute('data-mood');
  await st.locator('.music-play').click();
  const audio = st.locator('audio.sugg-audio');
  await page.waitForFunction((el) => el && !el.paused && el.currentTime > 0.3, await audio.elementHandle(), { timeout: 60000 });
  const heard = await audio.evaluate((a) => ({ dur: a.duration, src: a.src.slice(0, 5) }));
  const total = await page.evaluate(async () => (await (await import('./js/db.js')).all('blueprints'))[0].summary.totalSec);
  check(heard.src === 'blob:' && Math.abs(heard.dur - Math.max(6, Math.round(total))) < 1, `the music plays: the ${mood} piece made for this ${total.toFixed(1)} s video (${heard.dur.toFixed(1)} s)`);
  await page.screenshot({ path: path.join(OUT, 'blueprint-music.png') });

  // Your own track plays as it is.
  await choice.selectOption({ label: 'Your track: My song' });
  await page.waitForTimeout(500);
  const st2 = page.locator('.sugg', { hasText: 'Soundtrack:' });
  await st2.locator('.music-play').click();
  await page.waitForFunction((el) => el && !el.paused, await st2.locator('audio.sugg-audio').elementHandle(), { timeout: 20000 });
  check(true, 'your own track plays in the card');

  // Back to the best fit, then to the timeline: the soundtrack is the mood you heard.
  await st2.locator('select.music-choice').selectOption('auto');
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Approve all pending' }).click();
  await page.getByRole('button', { name: /^Send \d+ approved to timeline/ }).click();
  await page.waitForSelector('.toast:has-text("Timeline assembled")', { timeout: 120000 });
  const sound = await page.evaluate(async () => {
    const { all } = await import('./js/db.js');
    const a = (await all('assets')).find((x) => x.generated?.kind === 'soundtrack');
    const tl = (await all('timelines'))[0];
    return { mood: a?.generated?.mood, broll: tl.tracks.find((t) => t.id === 'broll').clips.map((c) => c.title) };
  });
  check(sound.mood === mood, `the timeline's soundtrack is the ${mood} music you listened to (${sound.mood})`);
  check(sound.broll.includes(`B-roll: ${other}`), 'the clip you chose is on the timeline');

  const w = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(w <= 0, 'nothing runs off the side of the page');
  await ctx.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: the blueprint picks the best clip, and clips and music can be previewed');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
