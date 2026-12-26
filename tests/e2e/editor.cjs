const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// The editor's notes and the finishing touches, end to end:
// 1. The Timeline tab reviews the whole edit: a score, notes on the hook, pacing, captions, sound,
//    ending and finish, each pointing at a moment, most with a one-tap fix.
// 2. "Fix everything" starts on the first word, cuts the pauses, adds captions, a title and an end
//    card and a finish, in one step: the score goes up, and one Undo takes all of it back (also
//    the look), Redo puts it back.
// 3. Finishing touches: Black & white makes the preview grey, Undo brings the colour back; the
//    caption size slider makes the captions bigger; frame-by-frame trim buttons move by one frame.
// 4. Claude (mocked): a deeper review shows its notes and suggested changes, "Ask the editor" turns
//    a request into changes you approve, applied as one undoable step.
// 5. The picture finish is the same in the in-browser render and the FFmpeg worker's render.
// Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const ROOT = path.join(__dirname, '..', '..');
const S = path.join(__dirname, 'out', 'editor');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 500) => page.waitForTimeout(ms);

// How colourful a part of the preview is: the mean spread between a pixel's channels.
const colourOf = (page, [x0, y0, x1, y1]) => page.$eval('.preview-canvas', (c, box) => {
  const [x0, y0, x1, y1] = box;
  const d = c.getContext('2d').getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
  return s / (d.length / 4);
}, [x0, y0, x1, y1]);
const colourRaw = (mp4, t, [x0, y0, x1, y1]) => {
  const W = 216; const H = 384;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `scale=${W}:${H},crop=${Math.round(W * (x1 - x0))}:${Math.round(H * (y1 - y0))}:${Math.round(W * x0)}:${Math.round(H * y0)}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  let s = 0;
  for (let i = 0; i < buf.length; i += 3) s += Math.max(buf[i], buf[i + 1], buf[i + 2]) - Math.min(buf[i], buf[i + 1], buf[i + 2]);
  return s / (buf.length / 3);
};
const PICTURE_BOX = [0.05, 0.3, 0.95, 0.5];

const claudeRequests = [];
const REVIEW_ANSWER = {
  summary: 'A clear tip with a slow start. Open on the mistake and cut the warm-up.',
  score: 64,
  notes: [
    { area: 'hook', level: 'fix', title: 'The first line is a warm-up', why: 'You say “so today” before the point.', atSec: 0.5 },
    { area: 'finish', level: 'good', title: 'Framing is steady', why: 'In every sampled frame.', atSec: -1 },
  ],
  actions: [
    { type: 'punch_in', atSec: 7.4, toSec: -1, text: '', value: '', why: 'Change the picture on the second point.' },
    { type: 'title_card', atSec: -1, toSec: -1, text: 'Stop ruining leg day', value: '', why: 'States the promise.' },
    { type: 'picture', atSec: -1, toSec: -1, text: '', value: 'warm', why: 'Warmer skin tones.' },
    { type: 'caption_style', atSec: -1, toSec: -1, text: '', value: 'not-a-style', why: 'Invalid: must be dropped.' },
  ],
  reply: '',
};
const ASK_ANSWER = {
  summary: '', score: 70, notes: [],
  actions: [
    { type: 'caption_size', atSec: -1, toSec: -1, text: '', value: '1.25', why: 'Bigger, as asked.' },
    { type: 'caption_position', atSec: -1, toSec: -1, text: '', value: 'higher', why: 'Clear of the app buttons.' },
  ],
  reply: 'Made the captions bigger and moved them up.',
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', acceptDownloads: true });
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataJSON();
    claudeRequests.push(body);
    const last = body.messages[0].content.at(-1).text;
    const answer = /The creator asks:/.test(last) ? ASK_ANSWER : REVIEW_ANSWER;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({
      id: `msg_${claudeRequests.length}`, type: 'message', role: 'assistant', model: body.model,
      content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: JSON.stringify(answer) }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 400 },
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
    p.goal = { id: 'teach', audience: '', action: 'Follow for part two' };
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { emojis: false };
    await store.saveProject(p);
    // What is said: silence until 1.2 s, a 1.5 s pause after "squat.", nothing after 9 s.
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
    await store.saveTimeline(tl);
    await db.put('secrets', { key: 'anthropicKey', value: 'sk-ant-test', savedAt: db.now() });
    return { projectId: p.id, fps };
  });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#editor-notes .review-note', { timeout: 15000 });
  await settle(page, 600);

  // The tracks are by the video: beside it on a wide screen, the panels after them; on a phone,
  // right under it, and the video stays in view while you scroll the tracks.
  const box = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { top: r.top + scrollY, left: r.left, right: r.right, bottom: r.bottom + scrollY }; });
  const wide = { player: await box('#tl-player'), tracks: await box('#tracks-panel'), more: await box('#tl-more') };
  check(Math.abs(wide.tracks.top - wide.player.top) < 4 && wide.tracks.left > wide.player.right && wide.more.top > wide.tracks.bottom,
    `wide screen: the tracks are beside the video, notes and the other panels below (${Math.round(wide.player.top)} / ${Math.round(wide.tracks.top)} / ${Math.round(wide.more.top)})`);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, 400);
  const ph = { player: await box('#tl-player'), tracks: await box('#tracks-panel'), more: await box('#tl-more') };
  check(ph.tracks.top - ph.player.bottom < 40 && ph.more.top > ph.tracks.bottom && ph.player.bottom - ph.player.top < 844 * 0.5,
    `phone: the tracks start right under the video, which takes under half the screen (${Math.round(ph.player.bottom - ph.player.top)} px)`);
  // Scrolled past the page title, as when you start on the tracks: the video pins under the top bar.
  await page.evaluate((top) => scrollTo(0, top - 20), ph.player.top);
  await settle(page, 300);
  const pinned = await page.evaluate(() => { const p = document.querySelector('#tl-player').getBoundingClientRect(); const l = document.querySelector('#tracks-panel .tl').getBoundingClientRect(); return { top: p.top, bottom: p.bottom, lanes: l.top }; });
  check(pinned.top >= 0 && pinned.top < 80 && pinned.lanes >= pinned.bottom - 1 && pinned.lanes < 844, `phone: scrolling the tracks keeps the video in view above them (video at ${Math.round(pinned.top)} px, lanes at ${Math.round(pinned.lanes)} px)`);
  await page.evaluate(() => scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 900 });
  await settle(page, 400);

  const state = () => page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const tl = await store.getTimeline(id);
    const p = await store.get('projects', id);
    const caps = tl.tracks.find((t) => t.id === 'captions').clips;
    const main = tl.tracks.find((t) => t.id === 'main').clips;
    return { main: main.map((c) => ({ id: c.id, srcIn: c.srcIn, srcOut: c.srcOut, start: c.start, duration: c.duration, zoom: c.zoom })), auto: caps.filter((c) => c.auto).length,
      title: caps.find((c) => c.role === 'title')?.text || null, cta: caps.find((c) => c.role === 'cta')?.text || null, look: p.look || {} };
  }, projectId);
  const score = async () => Number(await page.textContent('#review-score .score-num'));
  const noteIds = () => page.$$eval('#review-list .review-note', (els) => els.map((e) => e.dataset.id));

  // 1. The review.
  const s0 = await score();
  const ids0 = await noteIds();
  log('notes:', ids0.join(', '));
  check(s0 > 0 && s0 < 70, `the edit gets a score (${s0}/100, ${await page.textContent('#review-score .score-text strong')})`);
  for (const id of ['dead-start', 'pauses', 'no-captions', 'no-cta', 'dead-end']) check(ids0.includes(id), `a note for ${id}`);
  check(await page.$$eval('#review-areas .area-chip', (b) => b.length) === 6, 'six areas are scored');
  const pauseText = await page.textContent('[data-id="pauses"]');
  check(/1\.\d s at 0:0[45]/.test(pauseText) || /longest is 1\.\d s/.test(pauseText), `the pause note says how long and where (${pauseText.replace(/\s+/g, ' ').slice(0, 140)})`);
  await page.locator('#editor-notes').screenshot({ path: path.join(S, 'notes-before.png') });
  // A single fix: start on the first word.
  const before = await state();
  await page.click('[data-id="dead-start"] .review-fix');
  await page.waitForFunction(() => !document.querySelector('[data-id="dead-start"]'), null, { timeout: 8000 });
  const one = await state();
  check(one.main[0].srcIn > 0 && one.main[0].srcIn / fps > 1.0 && one.main[0].srcIn / fps < 1.2, `one tap starts the video on the first word (now from ${(one.main[0].srcIn / fps).toFixed(2)} s of the take)`);
  await page.click('#tl-undo');
  await settle(page, 700);
  check(JSON.stringify((await state()).main) === JSON.stringify(before.main), 'Undo takes that fix back');

  // 2. Fix everything.
  await page.waitForSelector('#review-fix-all:not([hidden])');
  await page.click('#review-fix-all');
  await page.waitForFunction((s) => Number(document.querySelector('#review-score .score-num')?.textContent) > s + 15, s0, { timeout: 15000 });
  await settle(page, 600);
  const s1 = await score();
  const all = await state();
  check(s1 >= 75, `after “Fix everything” the score is ${s1} (was ${s0})`);
  check(all.main.length >= 2 && all.auto > 0 && all.title && all.cta === 'Follow for part two', `it cut the pause, added captions (${all.auto}), a title card (“${all.title}”) and the end card (“${all.cta}”)`);
  check(all.look.picture?.contrast > 1, `and gave the picture a finish (${JSON.stringify(all.look.picture)})`);
  check((await noteIds()).every((id) => !['dead-start', 'pauses', 'no-captions', 'no-cta', 'dead-end'].includes(id)), 'those notes are gone');
  await page.locator('#editor-notes').screenshot({ path: path.join(S, 'notes-after.png') });
  await page.click('#tl-undo');
  await settle(page, 900);
  const undone = await state();
  check(JSON.stringify(undone.main) === JSON.stringify(before.main) && undone.auto === 0 && !undone.title && !undone.look.picture, 'one Undo takes all of it back, the picture finish too');
  await page.click('#tl-redo');
  await settle(page, 900);
  const redone = await state();
  check(redone.main.length === all.main.length && redone.auto === all.auto && redone.look.picture?.contrast > 1, 'Redo puts it all back');

  // 3. Finishing touches.
  await page.$eval('.preview-canvas', (c) => c.scrollIntoView({ block: 'center' }));
  await page.$eval('.scrub', (s, f) => { s.value = String(f); s.dispatchEvent(new Event('input')); }, Math.round(4 * fps));
  await settle(page, 600);
  const colourBefore = await colourOf(page, PICTURE_BOX);
  await page.click('[data-preset="bw"]');
  await settle(page, 700);
  const colourBw = await colourOf(page, PICTURE_BOX);
  check(colourBefore > 25 && colourBw < 3, `Black & white makes the preview grey (colour ${colourBefore.toFixed(1)} → ${colourBw.toFixed(1)})`);
  check((await state()).look.picture?.saturation === 0, 'and is saved with the video');
  await page.click('#tl-undo');
  await settle(page, 900);
  const colourBack = await colourOf(page, PICTURE_BOX);
  check(colourBack > 25, `Undo brings the colour back (${colourBack.toFixed(1)})`);
  check(await page.$eval('[data-preset="pop"]', (b) => b.getAttribute('aria-pressed')) === 'true', 'and the panel shows the finish that is back');
  // Warmth slider: warmer = more red than blue.
  const rb = () => page.$eval('.preview-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, Math.round(c.height * 0.3), c.width, Math.round(c.height * 0.2)).data;
    let r = 0; let b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; b += d[i + 2]; }
    return (r - b) / (d.length / 4);
  });
  const rb0 = await rb();
  await page.$eval('#pic-warmth', (s) => { s.value = '1'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await settle(page, 700);
  const rb1 = await rb();
  check(rb1 > rb0 + 8, `the Warmth slider warms the picture (red − blue ${rb0.toFixed(1)} → ${rb1.toFixed(1)})`);
  // Caption size: bigger captions cover more of the frame.
  const capFrame = async () => {
    const st = await state();
    void st;
    return page.$eval('.preview-canvas', (c) => {
      const d = c.getContext('2d').getImageData(0, Math.round(c.height * 0.5), c.width, Math.round(c.height * 0.4)).data;
      let rows = 0;
      for (let y = 0; y < c.height * 0.4 - 1; y++) {
        let white = 0;
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) white++;
        }
        if (white > 3) rows++;
      }
      return rows;
    });
  };
  const firstCap = await page.evaluate(async (id) => {
    const store = await import('./js/store.js');
    const tl = await store.getTimeline(id);
    return tl.tracks.find((t) => t.id === 'captions').clips.find((c) => c.auto && c.words?.length > 2);
  }, projectId);
  await page.$eval('.scrub', (s, f) => { s.value = String(f); s.dispatchEvent(new Event('input')); }, firstCap.start + Math.round(firstCap.duration * 0.8));
  await settle(page, 700);
  const rows1 = await capFrame();
  await page.$eval('#cap-size', (s) => { s.value = '1.4'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await settle(page, 700);
  const rows2 = await capFrame();
  check(rows2 > rows1 * 1.2, `the Size slider makes the captions bigger (${rows1} → ${rows2} rows of caption)`);
  check((await state()).look.captionSize === 1.4, 'caption size is saved with the video');
  await page.locator('#finishing').screenshot({ path: path.join(S, 'finishing.png') });
  // Frame by frame.
  const m0 = (await state()).main[0];
  await page.click(`.clip-main >> nth=0`);
  await page.waitForSelector('[data-nudge="out-"]');
  await page.click('[data-nudge="out-"]');
  await settle(page, 500);
  const m1 = (await state()).main;
  check(m1[0].duration === m0.duration - 1 && m1[1].start === m1[0].start + m1[0].duration, `◀ on End trims one frame and the next shot follows (${m0.duration} → ${m1[0].duration} frames)`);
  await page.click('[data-nudge="in+"]');
  await settle(page, 500);
  const m2 = (await state()).main[0];
  check(m2.srcIn === m0.srcIn + 1, `▶ on Start starts one frame later (source in ${m0.srcIn} → ${m2.srcIn})`);

  // 4. Claude.
  await page.click('#review-claude-btn');
  await page.waitForSelector('#review-claude .claude-actions', { timeout: 20000 });
  const req = claudeRequests[0];
  const reqText = JSON.stringify(req.messages[0].content.filter((c) => c.type === 'text').map((c) => c.text));
  const images = req.messages[0].content.filter((c) => c.type === 'image').length;
  check(images >= 2, `Claude gets frames of the edit (${images})`);
  check(/What is said, as heard in the edit/.test(reqText) && /Most people ruin leg day/.test(reqText) && /The app's own review/.test(reqText), 'and the transcript as heard in the edit, the timeline and the app’s own review');
  check(req.output_config?.format?.type === 'json_schema' && req.thinking?.type === 'adaptive', 'it asks for a fixed JSON shape with adaptive thinking');
  const actionLabels = await page.$$eval('#review-claude .action-list li', (l) => l.map((x) => x.textContent));
  check(actionLabels.length === 3 && actionLabels.some((t) => /Title card: “Stop ruining leg day”/.test(t)), `Claude's changes are listed, the invalid one dropped (${actionLabels.length}: ${actionLabels.map((t) => t.split('  ')[0]).join(' | ')})`);
  check(/A clear tip with a slow start/.test(await page.textContent('#review-claude')), 'with its summary and notes');
  const beforeClaude = await state();
  await page.click('#claude-apply');
  await page.waitForFunction(() => document.querySelector('#claude-apply')?.textContent === 'Applied', null, { timeout: 8000 });
  const afterClaude = await state();
  check(afterClaude.title === 'Stop ruining leg day' && afterClaude.look.picture?.warmth === 0.5 && afterClaude.main.length === beforeClaude.main.length + 1, 'applying them sets the title, the warm finish and the punch-in');
  await page.click('#tl-undo');
  await settle(page, 900);
  const backClaude = await state();
  check(backClaude.title === beforeClaude.title && backClaude.main.length === beforeClaude.main.length && backClaude.look.picture?.warmth === beforeClaude.look.picture?.warmth, 'one Undo takes Claude’s changes back');
  await page.fill('#ask-editor', 'captions bigger and higher please');
  await page.click('#ask-send');
  await page.waitForSelector('#review-claude .claude-reply', { timeout: 20000 });
  check(/bigger and moved them up/.test(await page.textContent('#review-claude .claude-reply')), 'Ask the editor: Claude says what it will do');
  check(/The creator asks: captions bigger and higher please/.test(JSON.stringify(claudeRequests.at(-1).messages[0].content)), 'your words reach Claude');
  await page.click('#claude-apply');
  await settle(page, 900);
  const asked = await state();
  check(asked.look.captionSize === 1.25 && asked.look.captionY === -0.12, `and does it when you say so (size ${asked.look.captionSize}, height ${asked.look.captionY})`);
  await page.locator('#editor-notes').screenshot({ path: path.join(S, 'claude.png') });

  // 5. Renders: the browser render and the worker render show the same finish.
  await page.click('[data-preset="bw"]');
  await settle(page, 600);
  const br = await page.evaluate(async ({ projectId, box }) => {
    const store = await import('./js/store.js');
    const { renderInBrowser } = await import('./js/render-browser.js');
    const M = await import('./js/vendor/mediabunny.js');
    const project = await store.get('projects', projectId);
    const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
    const input = new M.Input({ source: new M.BlobSource(out.blob), formats: M.ALL_FORMATS });
    const sink = new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: 216, height: 384, fit: 'fill' });
    const w = await sink.getCanvas(3);
    const [x0, y0, x1, y1] = box;
    const d = w.canvas.getContext('2d').getImageData(Math.round(216 * x0), Math.round(384 * y0), Math.round(216 * (x1 - x0)), Math.round(384 * (y1 - y0))).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    input.dispose();
    return { verified: out.report.verified, colour: s / (d.length / 4) };
  }, { projectId, box: PICTURE_BOX });
  check(br.verified && br.colour < 4, `the in-browser render is black and white too (colour ${br.colour.toFixed(1)})`);
  await page.goto(URL + '#render');
  await page.waitForSelector('.render-row');
  const row = page.locator('.render-row', { hasText: 'Three leg day mistakes' }).first();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    row.getByRole('button', { name: 'Export package with media' }).click(),
  ]);
  const zipPath = path.join(S, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  const out = path.join(S, 'unz');
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', out]);
  const folder = path.join(out, fs.readdirSync(out)[0]);
  execFileSync('node', [path.join(ROOT, 'worker', 'render.mjs'), folder, '--preset', 'veryfast'], { encoding: 'utf8' });
  const mp4 = path.join(folder, 'renders', fs.readdirSync(path.join(folder, 'renders')).find((f) => f.endsWith('.mp4')));
  const wc = colourRaw(mp4, 3, PICTURE_BOX);
  check(wc < 4, `the FFmpeg worker's render is black and white too (colour ${wc.toFixed(1)})`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=2,scale=180:-2,tile=10x2', '-frames:v', '1', path.join(S, 'worker-render-sheet.png')]);

  // 6. Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((id) => import('./js/state.js').then(({ state }) => state.openProject(id, 'timeline')), projectId);
  await page.waitForSelector('#editor-notes .review-note');
  await settle(page, 600);
  const sw = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  check(sw <= 0, `no sideways scrolling on a phone (${sw} px)`);
  await page.locator('#editor-notes').screenshot({ path: path.join(S, 'phone-notes.png') });
  await page.locator('#finishing').screenshot({ path: path.join(S, 'phone-finishing.png') });

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No page errors. All editor checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
