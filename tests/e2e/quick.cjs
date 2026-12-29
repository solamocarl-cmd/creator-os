const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// The busy-creator companion, end to end, with real transcription (Whisper downloads once):
// 1. The app opens on Today: week goal, hard-day plan with today's prompt, ideas, rhythm.
// 2. An idea with a script → Record it → the camera recorder (fake camera) with the script on
//    the teleprompter → a take → one tap makes a post, even with no words to transcribe.
// 3. Quick Post from a file with speech: transcribed, edited, captioned, rendered with AAC
//    sound, and a post caption written from what was said plus the usual hashtags.
// 4. Two shorts from a longer recording: different parts, each opening on its own topic.
// 5. The shelf: Share (downloads here, and copies the caption), "I posted it", the weekly goal
//    and streak, the hard-day plan putting a ready post first, and calendar reminders.
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

// Facts about a stored post's video file.
const postFacts = (page, id) => page.evaluate(async (id) => {
  const db = await import('./js/db.js');
  const M = await import('./js/vendor/mediabunny.js');
  const p = await db.get('posts', id);
  const rec = await db.get('blobs', p.blobId);
  const input = new M.Input({ source: new M.BlobSource(rec.blob), formats: M.ALL_FORMATS });
  const v = await input.getPrimaryVideoTrack();
  const a = await input.getPrimaryAudioTrack();
  const out = { post: p, w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), dur: await input.computeDuration(), audio: a ? await a.getCodec() : null };
  const tl = await db.get('timelines', p.projectId);
  out.captions = tl.tracks.find((t) => t.id === 'captions').clips.map((c) => c.text);
  out.title = tl.tracks.find((t) => t.id === 'captions').clips.find((c) => c.role === 'title') || null;
  out.zooms = tl.tracks.find((t) => t.id === 'main').clips.map((c) => c.zoom || 1);
  out.look = (await db.get('projects', p.projectId)).look || {};
  out.bytes = Array.from(new Uint8Array(await rec.blob.arrayBuffer()));
  out.main = tl.tracks.find((t) => t.id === 'main').clips.map((c) => [c.srcIn, c.srcOut]);
  const st = tl.tracks.find((t) => t.id === 'audio').clips.filter((c) => c.soundtrack);
  const sa = st[0] ? await db.get('assets', st[0].assetId) : null;
  out.sound = st.map((c) => ({ title: c.title, start: c.start, duration: c.duration, mood: sa?.generated?.mood, sfx: sa?.generated?.sfx?.map((x) => x.kind), wavSec: sa?.durationSec }));
  input.dispose();
  return out;
}, id);

async function waitForRun(page, timeout = 600000) {
  await page.waitForSelector('#quick-go:not([disabled])', { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => {
    const t = document.querySelector('.quick-progress .panel-title')?.textContent || '';
    return /^(Done|Stopped|Your edit is ready: watch it below)$/.test(t);
  }, null, { timeout });
  return page.textContent('.quick-progress .panel-title');
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'], acceptDownloads: true });
  await ctx.route('https://api.anthropic.com/**', (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });

  // 1. Today (the Make screen is home: tests/e2e/make.cjs).
  await page.goto(URL + '#today');
  await page.waitForSelector('#today-week');
  check(/Good (morning|afternoon|evening)|Up late/.test(await page.textContent('#view h1')), 'Today opens with a greeting');
  check(/0 of 3 posts this week/.test(await page.textContent('#week-line')), `week goal shown: "${await page.textContent('#week-line')}"`);
  check(await page.locator('#hard-day .hard-item[data-kind="prompt"]').count() === 1, 'with nothing made yet, the hard-day plan offers a prompt to record');
  check(await page.locator('.nav-item[data-nav="today"].active').count() === 1, 'Today is in the navigation and active');
  check(await page.locator('#today-path .path-step').count() === 4 && await page.locator('#today-path .path-step.is-now[data-step="1"]').count() === 1 && /Make a video/.test(await page.textContent('#today-quick')), 'Today shows the four steps to a post, starting with Record');
  await page.selectOption('#goal', '2');
  await page.waitForSelector('#week-line:has-text("0 of 2")');
  await page.fill('#usual-tags', '#creator #dailyvlog');
  await page.dispatchEvent('#usual-tags', 'change');
  await page.waitForTimeout(200);
  await page.fill('#idea-text', 'My morning setup in 15 seconds');
  await page.fill('#idea-script', 'This is my morning setup.\nCoffee, notebook, and one goal for the day.\nThat is all you need.');
  await page.click('.idea-form button[type=submit]');
  await page.waitForSelector('.idea:has-text("My morning setup")');
  check(true, 'an idea with a script is saved');
  await page.screenshot({ path: path.join(S, 'today-empty.png') });

  // 2. Record the idea with the teleprompter.
  await page.click('.idea:has-text("My morning setup") a:has-text("Record")');
  await page.waitForSelector('#quick-record');
  check(/My morning setup/.test(await page.textContent('#view')), 'Quick Post shows the idea');
  check((await page.inputValue('#quick-brief')) === 'My morning setup in 15 seconds', 'the idea becomes the opening title');
  await page.click('#quick-record');
  await page.waitForSelector('.rec-dialog .rec-btn:not([disabled])', { timeout: 20000 });
  check(/morning setup/.test(await page.textContent('.rec-prompter-text')), 'the script is on the teleprompter');
  await page.click('.rec-btn');
  await page.waitForSelector('.rec-btn.is-recording', { timeout: 8000 });
  await page.waitForTimeout(4500);
  const scrolled = await page.$eval('.rec-prompter', (e) => e.scrollTop);
  check(scrolled > 20, `the teleprompter scrolls while recording (${Math.round(scrolled)} px)`);
  await page.screenshot({ path: path.join(S, 'recorder.png') });
  await page.click('.rec-btn');
  await page.waitForSelector('.rec-dialog button:has-text("Use this take"):visible', { timeout: 30000 });
  await page.click('.rec-dialog button:has-text("Use this take")');
  await page.waitForSelector('.quick-chosen', { timeout: 60000 });
  const take = await page.textContent('.quick-chosen');
  log('take:', take);
  check(/0:0[3-6]/.test(take), 'the take is imported as the recording');
  await page.click('.choice[data-format="tidy"]');
  await page.click('.choice[data-length="15"]');
  // Straight to the video (no watching first): the one-tap path.
  check(await page.isChecked('#quick-watch'), '“watch the edit first” is on to start with');
  await page.uncheck('#quick-watch');
  await page.waitForFunction(() => document.querySelector('#quick-go')?.textContent === 'Make my video', null, { timeout: 5000 }).catch(() => {});
  check((await page.textContent('#quick-go')) === 'Make my video', 'without watching first, the button makes the video');
  await page.click('#quick-go');
  let outcome = await waitForRun(page);
  check(outcome === 'Done', `one tap made a post from the take (${outcome}${outcome === 'Stopped' ? `: ${await page.textContent('.quick-progress .error-text')}` : ''})`);
  const idea = await page.evaluate(async () => (await (await import('./js/db.js')).all('ideas'))[0]);
  check(!!idea.usedAt, 'the idea is marked as used');

  // 3. Quick Post from a file with speech.
  await page.goto(URL + '#quick');
  await page.waitForSelector('#quick-file');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#quick-file')]);
  await chooser.setFiles(path.join(FIX, 'speech.mp4'));
  await page.waitForSelector('.quick-chosen:has-text("speech")', { timeout: 60000 });
  // A series sets everything in one tap.
  await page.click('.choice[data-series="fitness"]');
  await page.waitForFunction(() => /Episode/.test(document.querySelector('#quick-episode')?.textContent || '') && document.querySelector('.choice[data-series="fitness"]')?.classList.contains('is-on'), null, { timeout: 5000 }).catch(() => {});
  check(await page.$eval('.choice[data-format="tip"]', (b) => b.classList.contains('is-on')) && await page.$eval('#quick-sound', (s) => s.value) === 'upbeat' && /fitness tips/i.test(await page.$eval('#quick-action', (i) => i.value)), 'the Fitness tip series sets the kind, the music and the ending');
  check(/Episode 1 of “Fitness tip”/.test(await page.textContent('#quick-episode')), `it shows the episode (${await page.textContent('#quick-episode')})`);
  await page.click('.choice[data-length="15"]');
  await page.check('#quick-watch');
  await page.waitForFunction(() => document.querySelector('#quick-go')?.textContent === 'Make my edit', null, { timeout: 5000 }).catch(() => {});
  check((await page.textContent('#quick-go')) === 'Make my edit', 'watching first, the button makes the edit');
  const t0 = Date.now();
  await page.click('#quick-go');
  await page.waitForSelector('.quick-step[data-step="transcribe"].is-running, .quick-step[data-step="transcribe"].is-done', { timeout: 30000 });
  await page.screenshot({ path: path.join(S, 'quick-running.png') });
  outcome = await waitForRun(page);
  // Watch it first: the edit plays in a player, nothing is made yet.
  check(/Your edit is ready/.test(outcome), `the edit stops for you to watch it (${outcome}${outcome === 'Stopped' ? `: ${await page.textContent('.quick-progress .error-text')}` : ''})`);
  await page.waitForSelector('#watch-canvas');
  check(await page.evaluate(async () => (await (await import('./js/db.js')).all('posts')).length) === 1, 'no video is made until you say so');
  await page.click('#watch-play');
  await page.waitForTimeout(1500);
  const playedTo = await page.textContent('#watch-time');
  const lit = await page.$eval('#watch-canvas', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });
  check(!/^00:00:00:00/.test(playedTo) && lit > 10, `it plays (${playedTo}, brightness ${lit.toFixed(0)})`);
  await page.screenshot({ path: path.join(S, 'quick-watch.png') });
  // Today shows the edit waiting.
  check(await page.evaluate(async () => (await (await import('./js/autopilot.js')).waitingDrafts()).length) === 1, 'the edit waits on Today as one to watch');
  await page.click('#watch-make');
  outcome = await waitForRun(page);
  check(outcome === 'Done', `one tap made a post from speech.mp4 in ${((Date.now() - t0) / 1000).toFixed(0)} s (${outcome}${outcome === 'Stopped' ? `: ${await page.textContent('.quick-progress .error-text')}` : ''})`);
  check(await page.locator('.quick-step.is-done').count() === 6, 'all six steps are ticked');
  await page.waitForSelector('.quick-results .post-card');
  await page.screenshot({ path: path.join(S, 'quick-done.png'), fullPage: true });
  const pid = await page.getAttribute('.quick-results .post-card', 'data-id');
  const f = await postFacts(page, pid);
  log('post:', JSON.stringify({ title: f.post.title, dur: f.dur, w: f.w, h: f.h, audio: f.audio, caption: f.post.caption, captions: f.captions.length }));
  require('fs').writeFileSync(path.join(S, 'quick-post.mp4'), Buffer.from(f.bytes));
  check(f.look.editStyle === 'creator-explainer' && f.look.captionStyle === 'word' && f.look.titleLook === 'headline', `edited in the reference style by default (${f.look.editStyle}, ${f.look.captionStyle} captions)`);
  check(f.title && f.title.start === 0 && f.zooms.some((z) => z > 1) && f.zooms.some((z) => z === 1), `a headline at the start, close and wide shots in turn (zooms ${f.zooms.join(', ')})`);
  check(f.w === 1080 && f.h === 1920, `vertical 1080×1920 (${f.w}×${f.h})`);
  check(f.dur > 6 && f.dur <= 16, `about the 15 s asked for, pauses cut (${f.dur.toFixed(1)} s from a 16.9 s recording)`);
  check(f.audio === 'aac', `the sound is AAC, so Instagram and iPhones take it (${f.audio})`);
  check(f.post.verified, 'the render passed its checks');
  check(f.captions.length >= 3 && f.captions.join(' ').toLowerCase().includes('city'), `${f.captions.length} on-screen captions from the transcript`);
  check(/city|skyline|lights|welcome/i.test(f.post.caption) && /#creator\b/.test(f.post.caption) && /#dailyvlog\b/.test(f.post.caption), 'the post caption comes from what was said, with the usual hashtags');
  check(f.post.captionBy === 'app' && f.post.status === 'ready', 'without Claude the app writes the caption; the post is ready');
  log('soundtrack:', JSON.stringify(f.sound));
  check(f.sound.length === 1 && f.sound[0].start === 0 && f.sound[0].mood, `one soundtrack under the whole post, music in a mood for it (${f.sound[0]?.mood})`);
  check(f.sound[0]?.sfx?.length >= 1, `with sound effects on the moments that carry it (${f.sound[0]?.sfx?.join(', ')})`);
  check(Math.abs((f.sound[0]?.wavSec || 0) - f.dur) < 0.6, `made to the length of the cut (${f.sound[0]?.wavSec?.toFixed(1)} s for ${f.dur.toFixed(1)} s)`);
  check(/music/i.test(await page.textContent('.quick-step[data-step="assemble"]')), 'the steps say music was added');
  // The live view: the crew, the counters, the log, the Edit done card.
  check(await page.locator('#quick-crew .crew-card').count() === 6 && /Cutter/.test(await page.textContent('#quick-crew')), 'six crew members, each a step');
  const counts = await page.$$eval('#quick-counts .crew-count strong', (e) => e.map((x) => x.textContent));
  check(counts.every((c) => /^\d+$/.test(c)) && Number(counts[1]) + f.post.edit?.cards + (f.post.edit?.graphics || 0) === f.captions.length, `the counters show what was done (cuts ${counts[0]}, captions ${counts[1]}, sound effects ${counts[2]}, graphics ${counts[3]})`);
  const logText = await page.textContent('#quick-log');
  check(/Transcriber/.test(logText) && /Renderer/.test(logText) && /Wrote \d+ captions?/.test(logText) && /sound effect/.test(logText), `the log says what each one did (${logText.replace(/\s+/g, ' ').slice(0, 200)})`);
  const done = await page.textContent('.edit-done');
  check(/Edit done/.test(done) && /16\.\d s → \d+\.\d s/.test(done) && Number(counts[2]) === f.sound[0]?.sfx?.length, `“Edit done” shows the recording and the post's length (${done.replace(/\s+/g, ' ').slice(0, 120)})`);
  check(/Took \d+:\d\d/.test(await page.textContent('#quick-clock')), 'and how long it took');
  check(f.post.edit?.toSec > 6 && f.post.edit?.captions + f.post.edit?.cards + (f.post.edit?.graphics || 0) === f.captions.length, 'the edit facts are kept with the post');
  await page.locator('.edit-done').screenshot({ path: path.join(S, 'edit-done.png') });
  await page.locator('.quick-progress').screenshot({ path: path.join(S, 'crew.png') });

  // Fine-tune: cut a shot on the timeline and the soundtrack follows the new cut by itself.
  await page.evaluate(async (id) => {
    const st = await import('./js/state.js');
    st.state.projectId = id;
    st.state.projectTab = 'timeline';
    location.hash = '#project';
  }, f.post.projectId);
  await page.bringToFront(); // timers in a background tab are slowed down
  await page.waitForSelector('#look-sound');
  const before = await page.evaluate(async (id) => (await (await import('./js/db.js')).get('timelines', id)), f.post.projectId);
  await page.locator('.clip-main').last().click();
  await page.click('text=Remove clip');
  let after = null;
  for (let i = 0; i < 40 && !after; i++) {
    await page.waitForTimeout(500);
    after = await page.evaluate(async (id) => {
      const db = await import('./js/db.js');
      const { editSignature, editDuration } = await import('./js/timeline.js');
      const tl = await db.get('timelines', id);
      const c = tl.tracks.find((t) => t.id === 'audio').clips.find((x) => x.soundtrack);
      const mainEnd = Math.max(...tl.tracks.find((t) => t.id === 'main').clips.map((x) => x.start + x.duration));
      const capsEnd = Math.max(0, ...tl.tracks.find((t) => t.id === 'captions').clips.map((x) => x.start + x.duration));
      return c && c.madeFor === editSignature(tl) && c.duration === editDuration(tl) ? { total: editDuration(tl), dur: c.duration, asset: c.assetId, title: c.title, mainEnd, capsEnd } : null;
    }, f.post.projectId);
  }
  const beforeClip = before.tracks.find((t) => t.id === 'audio').clips.find((x) => x.soundtrack);
  // Same music; the sound effects follow the shots, so cutting one can take one away.
  const music = (t) => String(t || '').split(' + ')[0];
  check(after && after.asset !== beforeClip.assetId && music(after.title) === music(beforeClip.title) && after.dur < beforeClip.duration, `after cutting a shot the soundtrack was made again for the new cut, same music (${beforeClip.title} → ${after?.title}, ${beforeClip.duration} → ${after?.dur} frames)`);
  // The panel repaints a moment after the new soundtrack is saved.
  const follows = await page.waitForFunction(() => /follows the cut/i.test(document.querySelector('#snd-status')?.textContent || ''), null, { timeout: 15000 }).then(() => true, () => false);
  check(follows, 'Look & sound says the soundtrack follows the cut');
  check(after && after.capsEnd <= after.mainEnd && after.dur === after.mainEnd, `no gap: the cut shot's captions went with it and the video ends with the last shot (${after?.mainEnd} frames)`);

  // 4. Two shorts from a longer recording.
  const longId = await page.evaluate(async () => {
    const { importFiles } = await import('./js/screens/footage.js');
    const blob = await (await fetch('tests/e2e/fixtures/talk-long.mp4')).blob();
    const [a] = await importFiles([new File([blob], 'talk-long.mp4', { type: 'video/mp4' })], 'source');
    return a.id;
  });
  await page.goto(URL + `#quick?shorts=${longId}`);
  await page.waitForSelector('.quick-chosen:has-text("talk-long")');
  await page.click('.choice[data-format="tip"]');
  await page.click('.choice[data-length="15"]');
  await page.waitForSelector('#quick-shorts', { state: 'visible' });
  await page.selectOption('#quick-shorts', '2');
  check((await page.textContent('#quick-go')) === 'Make 2 videos', 'the button says it makes 2 videos');
  await page.click('#quick-go');
  outcome = await waitForRun(page);
  check(outcome === 'Done', `made the shorts (${outcome}${outcome === 'Stopped' ? `: ${await page.textContent('.quick-progress .error-text')}` : ''})`);
  await page.waitForSelector('.quick-results .post-card >> nth=1');
  const ids = await page.$$eval('.quick-results .post-card', (els) => els.map((e) => e.dataset.id));
  const shorts = [];
  for (const id of ids) shorts.push(await postFacts(page, id));
  log('shorts:', JSON.stringify(shorts.map((s) => ({ title: s.post.title, range: s.post.range, dur: s.dur }))));
  check(shorts.length === 2, 'two posts');
  const [a, b] = shorts.map((s) => s.post.range);
  check(a && b && a.end <= b.start + 0.5, 'from different, non-overlapping parts');
  check(shorts.every((s) => s.main.every(([i, o]) => i / 30 >= s.post.range.start - 0.1 && o / 30 <= s.post.range.end + 0.1)), 'each one only uses its own part');
  const titles = shorts.map((s) => s.post.title.toLowerCase());
  check(titles.some((t) => /videos|views/.test(t)) && titles.some((t) => /lighting|mistakes|plan|week/.test(t)), `each opens on its own topic (${titles.join(' | ')})`);
  check(shorts.every((s) => s.audio === 'aac' && s.post.verified), 'both rendered and checked, with AAC sound');

  // 5. The shelf.
  await page.goto(URL + '#today');
  await page.waitForSelector('#shelf .post-card');
  const ready = await page.locator('#shelf .post-card').count();
  check(ready === 4, `four posts wait on the shelf (${ready})`);
  check(await page.locator('#hard-day .hard-item').first().getAttribute('data-kind') === 'share', 'on a hard day, sharing a ready post comes first');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#shelf .post-card').first().locator('.post-share').click()]);
  check(/\.mp4$/.test(dl.suggestedFilename()), `Share downloads the MP4 on a computer (${dl.suggestedFilename()})`);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check(/#creator/.test(clip), 'and copies the caption to paste');
  await page.waitForSelector('dialog:has-text("Did you post it?")');
  await page.click('dialog button:has-text("Yes, I posted it")');
  await page.waitForSelector('#week-line:has-text("1 of 2")');
  check(true, 'marking it posted counts toward the week (1 of 2)');
  await page.locator('#shelf .post-card').first().locator('.post-mark').click();
  await page.waitForSelector('#week-line:has-text("Goal met")');
  check((await page.textContent('#streak')) === '1', 'goal met: a 1-week streak');
  check(await page.locator('#posted li').count() === 2, 'both show under Posted');
  const [ics] = await Promise.all([page.waitForEvent('download'), page.click('#reminders')]);
  const icsText = fs.readFileSync(await ics.path(), 'utf8');
  check(/RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR/.test(icsText) && /BEGIN:VALARM/.test(icsText), 'calendar reminders on the posting days');
  await page.screenshot({ path: path.join(S, 'today.png'), fullPage: true });

  // Phone layout.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: 'dark', isMobile: true, hasTouch: true });
  const pp = await phone.newPage();
  await pp.goto(URL + '#today');
  await pp.waitForSelector('#today-week');
  const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `no sideways scrolling on a phone (${overflow} px)`);
  const navItems = await pp.$$eval('.nav-item', (els) => els.map((e) => e.getBoundingClientRect().width));
  check(navItems.length === 4 && navItems.every((w) => w >= 44), `the phone tab bar fits its 4 tabs (${navItems.map((w) => Math.round(w)).join(', ')})`);
  await pp.screenshot({ path: path.join(S, 'today-phone.png'), fullPage: true });
  await pp.goto(URL + '#quick');
  await pp.waitForSelector('#quick-go');
  await pp.screenshot({ path: path.join(S, 'quick-phone.png'), fullPage: true });
  await phone.close();

  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All companion checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
