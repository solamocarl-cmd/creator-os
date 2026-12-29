const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// The 4.1 editor tools, end to end:
// 1. Safe zones: TikTok guides over the preview; captions pushed under the description and the
//    buttons are found; one tap moves them clear (one Undo takes it back).
// 2. One word captions: a white box with one word, in the preview.
// 3. Mixer: the Voice slider sets the main clips' volume in one undoable step.
// 4. Revisions: mark a part with I and O, add "cut this", "captions bigger" and one only Claude
//    can do (mocked), apply them all in one step; one Undo takes all of it back.
// 5. Drag a video file onto the B-roll track: it is imported and placed where it was dropped.
// 6. Phone: nothing runs off the side.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'tools');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

const claudeRequests = [];
const REVISION_ANSWER = {
  summary: '', score: 70, notes: [],
  actions: [{ type: 'picture', atSec: -1, toSec: -1, text: '', value: 'moody', why: 'A trailer feel: darker, more contrast.' }],
  reply: 'Gave it a moody, trailer-like grade.',
};

let rejectKey = false; // Anthropic answers 401 (a wrong or revoked key)

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataJSON();
    claudeRequests.push(body);
    if (rejectKey) return route.fulfill({ status: 401, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({
      id: `msg_${claudeRequests.length}`, type: 'message', role: 'assistant', model: body.model,
      content: [{ type: 'text', text: JSON.stringify(REVISION_ANSWER) }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 300 },
    }) });
  });
  await ctx.route(/^https:\/\/(?!localhost|api\.anthropic\.com)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  const { projectId, fps } = await page.evaluate(async () => {
    const store = await import('./js/store.js');
    const db = await import('./js/db.js');
    const a = (await store.listAssets()).find((x) => x.title === 'talk2');
    const p = await store.createProject({ title: 'Three leg day mistakes', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { emojis: false, captionStyle: 'bold' };
    await store.saveProject(p);
    const said = 'Most people ruin leg day with one mistake. They never squat. Here is the fix. Go deep and slow every rep.'.split(' ');
    let t = 1.2;
    const words = said.map((w, i) => {
      const x = { w, s: +t.toFixed(2), e: +(t + 0.3).toFixed(2) };
      t += 0.4 + (i === 9 ? 1.5 : 0);
      return x;
    });
    await db.put('transcripts', { assetId: a.id, words, model: 'test', createdAt: db.now() });
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const n = Math.round(12 * fps);
    tl.tracks.find((t) => t.id === 'main').clips.push({ id: 'clip_1', title: 'Talk', assetId: a.id, srcIn: 0, srcOut: n, start: 0, duration: n, zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'captions').clips.push({ id: 'cap_1', title: 'Caption', text: 'Most people ruin leg day with one big mistake every single time', start: Math.round(1 * fps), duration: Math.round(3 * fps), zoom: 1, volume: 1 });
    await store.saveTimeline(tl);
    await db.put('secrets', { key: 'anthropicKey', value: 'sk-ant-test', savedAt: db.now() });
    return { projectId: p.id, fps };
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#editor-notes .review-note', { timeout: 15000 });
  await settle(page, 700);
  const state = () => page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const tl = await store.getTimeline(id);
    const p = await store.get('projects', id);
    const t = (k) => tl.tracks.find((x) => x.id === k).clips;
    return { main: t('main').map((c) => ({ srcIn: c.srcIn, srcOut: c.srcOut, start: c.start, duration: c.duration, volume: c.volume })), broll: t('broll').map((c) => ({ start: c.start, duration: c.duration, assetId: c.assetId })),
      look: p.look || {}, revisions: p.revisions || [], mix: tl.mix || null };
  }, projectId);
  const seekSec = async (sec) => {
    await page.$eval('.scrub', (el, f) => { el.value = String(f); el.dispatchEvent(new Event('input', { bubbles: true })); }, Math.round(sec * fps));
    await settle(page, 250);
  };

  // 1. Safe zones.
  await page.waitForSelector('#safe-platform');
  check(/Nothing sits under TikTok/.test(await page.textContent('#safe-status')), `captions where they are now are clear of TikTok’s buttons (${await page.textContent('#safe-status')})`);
  await page.check('#safe-guides');
  check(await page.$$eval('.safe-guides:not([hidden]) .safe-zone', (z) => z.length) === 3, 'Show guides draws the top bar, buttons and description over the preview');
  const guideBox = await page.$eval('.safe-guides', (g) => { const c = document.querySelector('.preview-canvas'); return [g.offsetWidth, c.offsetWidth, g.offsetHeight, c.offsetHeight]; });
  check(Math.abs(guideBox[0] - guideBox[1]) <= 1 && Math.abs(guideBox[2] - guideBox[3]) <= 1, `the guides sit exactly over the preview (${guideBox.join('/')})`);
  // Push the captions low and big, the way they'd collide with the app.
  await page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const p = await store.get('projects', id);
    p.look = { ...p.look, captionY: 0.15, captionSize: 1.4 };
    await store.saveProject(p);
  }, projectId);
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#safe-status');
  await settle(page, 900);
  const bad = await page.textContent('#safe-status');
  check(/caption under the (description|buttons)/.test(bad), `big low captions are found under the app (${bad})`);
  await seekSec(2);
  await page.locator('.player').screenshot({ path: path.join(S, 'safe-zones.png') });
  check(await page.isVisible('#safe-fix'), `a fix is offered: “${await page.textContent('#safe-fix')}”`);
  await page.click('#safe-fix');
  await settle(page, 900);
  const fixed = await state();
  check(fixed.look.captionY <= 0 && fixed.look.captionSize <= 1, `the fix moved the captions up and made them smaller (${fixed.look.captionY}, ${fixed.look.captionSize})`);
  const after = await page.textContent('#safe-status');
  log('after the fix:', after);
  let tries = 0;
  while (/under/.test(await page.textContent('#safe-status')) && (await page.isVisible('#safe-fix')) && tries++ < 4) {
    await page.click('#safe-fix');
    await settle(page, 800);
  }
  check(tries === 0 && /Nothing sits under/.test(await page.textContent('#safe-status')), `one tap and nothing is covered (${tries + 1} tap${tries ? 's' : ''}: ${await page.textContent('#safe-status')})`);
  for (let i = 0; i <= tries; i++) {
    await page.click('#tl-undo');
    await settle(page, 600);
  }
  const undone = await state();
  check(undone.look.captionY === 0.15 && undone.look.captionSize === 1.4, 'Undo takes the fix back');
  await page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const p = await store.get('projects', id);
    p.look = { emojis: false, captionStyle: 'bold' };
    await store.saveProject(p);
  }, projectId);
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#safe-status');
  await settle(page, 800);

  // 2. One word captions.
  await page.selectOption('#look-style', 'word');
  await settle(page, 700);
  await seekSec(2.2);
  const white = await page.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(Math.round(c.width * 0.35), Math.round(c.height * 0.59), Math.round(c.width * 0.3), Math.round(c.height * 0.06)).data; // chest height, like the reference
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) n++;
    return n / (d.length / 4);
  });
  check(white > 0.12, `One word: a white box under the word in the preview (${Math.round(white * 100)}% white)`);
  await page.locator('.canvas-wrap').screenshot({ path: path.join(S, 'one-word.png') });
  check((await state()).look.captionStyle === 'word', 'the style is saved');

  // 3. Mixer.
  await page.$eval('#mix-voice', (el) => { el.value = '0.5'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await settle(page, 700);
  const mixed = await state();
  check(mixed.main.every((c) => c.volume === 0.5) && mixed.mix?.voice === 0.5, `Voice at 50% sets the main clips' volume (${mixed.main.map((c) => c.volume)})`);
  check(await page.$eval('#mix-voice', (el) => el.value) === '0.5', 'the slider shows it');
  await page.click('#tl-undo');
  await settle(page, 700);
  check((await state()).main.every((c) => c.volume === 1), 'Undo puts the voice back to 100%');
  await page.locator('#mixer').screenshot({ path: path.join(S, 'mixer.png') });

  // 4. Revisions.
  const r0 = await state();
  const len0 = r0.main.reduce((s, c) => s + c.duration, 0);
  await seekSec(7.2);
  await page.locator('.tl-scroll').focus().catch(() => {});
  await page.keyboard.press('i');
  await seekSec(8.6);
  await page.keyboard.press('o');
  await settle(page, 200);
  check(await page.isVisible('#tl-mark'), `I and O mark a part on the tracks (${await page.textContent('#rev-mark')})`);
  await page.fill('#rev-note', 'cut this part');
  await page.click('#rev-add');
  await settle(page, 300);
  await page.fill('#rev-note', 'captions bigger');
  await page.click('#rev-add');
  await seekSec(0.5);
  await page.fill('#rev-note', 'make the intro feel like a movie trailer');
  await page.click('#rev-add');
  await settle(page, 600);
  const items = await page.$$eval('#rev-list .rev-item', (els) => els.map((e) => e.textContent));
  log('revisions:', items.join(' | '));
  check(items.length === 3, 'three revisions in the list');
  check(/Cut 0:07\.\d\d–0:08\.\d\d/.test(items[0]) && /Captions bigger/.test(items[1]) && /Claude will do this/.test(items[2]), 'each says what will happen');
  check((await state()).revisions.length === 3, 'the list is saved with the project');
  await page.locator('#revisions').screenshot({ path: path.join(S, 'revisions-before.png') });
  await page.click('#rev-apply');
  await page.waitForFunction(() => /Applied/.test(document.querySelector('#rev-status')?.textContent || ''), null, { timeout: 15000 });
  await settle(page, 700);
  const r1 = await state();
  const len1 = r1.main.reduce((s, c) => s + c.duration, 0);
  check(len0 - len1 > 1.2 * fps && len0 - len1 < 1.6 * fps, `the marked 1.4 s are cut (${((len0 - len1) / fps).toFixed(2)} s shorter)`);
  check(r1.look.captionSize === 1.15, `captions are bigger (${r1.look.captionSize})`);
  check(r1.look.picture?.contrast > 1 && r1.look.picture?.saturation < 1, `Claude's change is in too: a moody picture (${JSON.stringify(r1.look.picture)})`);
  check(claudeRequests.length === 1 && /movie trailer/.test(JSON.stringify(claudeRequests[0].messages)) && /0\.50 s/.test(JSON.stringify(claudeRequests[0].messages)), 'Claude got only the one it was needed for, with its time');
  check(r1.revisions.length === 0 && /No revisions yet/.test(await page.textContent('#rev-list')), 'the done revisions leave the list');
  await page.locator('#revisions').screenshot({ path: path.join(S, 'revisions-after.png') });
  await page.click('#tl-undo');
  await settle(page, 800);
  const r2 = await state();
  check(r2.main.reduce((s, c) => s + c.duration, 0) === len0 && !r2.look.captionSize && !r2.look.picture, 'one Undo takes all the revisions back');
  // A key Anthropic refuses: the app's own revisions still go in, Claude's stays in the list.
  rejectKey = true;
  await page.fill('#rev-note', 'captions bigger');
  await page.click('#rev-add');
  await page.fill('#rev-note', 'make the intro feel like a movie trailer');
  await page.click('#rev-add');
  await settle(page, 400);
  await page.click('#rev-apply');
  await page.waitForFunction(() => /Applied|Couldn/.test(document.querySelector('#rev-status')?.textContent || ''), null, { timeout: 30000 });
  await settle(page, 600);
  const r3 = await state();
  const said = await page.textContent('#rev-status');
  log('with a refused key:', said);
  check(r3.look.captionSize === 1.15 && !r3.look.picture, `with a refused key, the app's own revision is still applied (${r3.look.captionSize})`);
  check(r3.revisions.length === 1 && /movie trailer/.test(r3.revisions[0].text || JSON.stringify(r3.revisions[0])), 'and the one for Claude stays in the list');
  check(/rejected the API key/.test(said), 'and it says why Claude did not do it');
  rejectKey = false;
  await page.click('#tl-undo');
  await settle(page, 600);
  await page.click('#rev-list .rev-item .btn');
  await settle(page, 300);
  // A cut with nothing marked asks for a stretch.
  await page.click('#rev-in');
  await page.fill('#rev-note', 'remove this');
  await page.click('#rev-add');
  await settle(page, 400);
  check(/Mark the stretch to cut/.test(await page.textContent('#rev-list')), 'a cut at one moment asks you to mark the stretch');
  await page.click('#rev-list .rev-item .btn');
  await settle(page, 300);

  // 5. Drop a video on the B-roll track.
  await page.evaluate(async () => {
    const bytes = await (await fetch('tests/e2e/fixtures/city-broll.webm')).blob();
    const file = new File([bytes], 'city-broll.webm', { type: 'video/webm' });
    const rows = [...document.querySelectorAll('.tl .tl-row:not(.tl-ruler):not(.tl-overlay)')];
    const lane = rows[1].querySelector('.tl-lane');
    const r = lane.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.items.add(file);
    // A quarter of the way into the video, wherever the tracks are scrolled to.
    const view = document.querySelector('.tv').trackView;
    const total = Number(document.querySelector('.scrub').max) + 1;
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: view.clientXOfFrame(Math.round(total * 0.25)), clientY: r.top + r.height / 2 };
    lane.dispatchEvent(new DragEvent('dragover', at));
    lane.dispatchEvent(new DragEvent('drop', at));
  });
  await page.waitForFunction(() => document.querySelectorAll('.clip-broll').length > 0, null, { timeout: 60000 });
  await settle(page, 700);
  const d = await state();
  const totalF = Math.round(12 * fps);
  check(d.broll.length === 1 && Math.abs(d.broll[0].start - totalF * 0.25) <= fps * 0.3, `a dropped video lands on the B-roll track where it was dropped (at ${(d.broll[0]?.start / fps).toFixed(2)} s)`);
  check(!(await page.isVisible('.drop-overlay')), 'the whole-app drop overlay stayed out of it');
  await page.locator('#tracks-panel').screenshot({ path: path.join(S, 'tracks-drop.png') });

  // 6. Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, 600);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(over <= 1, `on a phone nothing runs off the side (${over}px)`);
  await page.screenshot({ path: path.join(S, 'phone.png'), fullPage: false });

  await browser.close();
  if (errors.length) {
    console.error(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nAll tools checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
