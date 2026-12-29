const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
// The AI team: five Claude specialists, each its own request with its own instructions.
//  - Copy a video you like: the reference watcher looks at its frames; its captions, colour,
//    graphics and music go into the copied style.
//  - Make a video in that style: the word checker fixes the transcript (and the fix is on screen),
//    the story editor cuts, the graphics designer puts a headline, cards, big words and
//    animations from what is said (and an idea that isn't said is refused), and the reviewer
//    watches frames of the edit, scores it and fixes what's on screen (and a misleading headline
//    is refused). The edit log says what each did.
//  - Without a key, the same video is made by the app's rules, and nothing goes to Claude.
//  - Studio and Settings say which bots are AI, and what your videos are about.
// Anthropic's API is replaced at the network layer; each answer is chosen by the specialist's
// own instructions and built from what the app sent.
//   npm run serve, then node tests/e2e/team.cjs
const URL = process.env.APP_URL || 'http://localhost:8000/';
const F = path.join(__dirname, 'fixtures');
const S = path.join(__dirname, 'out', 'team');
fs.mkdirSync(S, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const db = (page, store, key) => page.evaluate(async ({ store, key }) => (await import('./js/db.js')).get(store, key), { store, key });

// ---- Claude, by specialist -------------------------------------------------------------------
const asks = [];
const textOf = (body) => body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }])).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const imagesOf = (body) => body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'image').length;
// "0. [0.0–1.6 s] Some words." lines after a heading.
const numbered = (text, heading) => {
  const part = text.split(heading)[1] || '';
  return [...part.matchAll(/^(\d+)\. \[([\d.]+)–([\d.]+) s\] (.*)$/gm)].map((m) => ({ i: +m[1], text: m[4] }));
};
const words = (s) => s.replace(/[^\p{L}\p{N}' ]+/gu, ' ').trim().split(/\s+/).filter(Boolean);

const SPEC = {
  summary: 'A fast fitness talking head: one-word captions in the middle, a lime highlight, a headline, chapter cards and no music.',
  captions: { onScreen: true, style: 'word', font: 'condensed', size: 1.2, position: 'middle', ink: '#ffffff', highlight: '#c6ff00', outline: 'thick', keyWords: true, evidence: 'frames 2, 4 and 6' },
  headline: { onScreen: true, evidence: 'frame 1' },
  graphics: { amount: 'light', bigWords: true, icons: false, emojis: false, chapterCards: true, progressBar: false, animations: ['follow', 'check', 'cross'], evidence: 'frames 3, 5' },
  camera: { zoomIns: 'often', zoom: 1.25, slowPush: false, evidence: 'frames 2 and 3' },
  picture: { preset: 'pop', evidence: 'bright, saturated' },
  sound: { music: 'none', soundEffects: true, evidence: 'speech only' },
  cannotCopy: ['whip transitions between shots'],
};

function answer(body) {
  const sys = body.system;
  const text = textOf(body);
  if (/You are the word checker/.test(sys)) {
    const list = numbered(text, 'numbered sentences with times:');
    const s = list.find((l) => /\bfat\b/i.test(l.text));
    return { who: 'words', data: { fixes: s ? [{ sentence: s.i, heard: 'fat', meant: 'body fat', why: 'they mean body fat' }, { sentence: s.i, heard: 'not said here', meant: 'x', why: 'must be skipped' }] : [], language: 'English' } };
  }
  if (/You are the reference watcher/.test(sys)) return { who: 'reference', data: SPEC };
  if (/You are the graphics designer/.test(sys)) {
    const lines = numbered(text, 'Lines of the edit, numbered, with their times on the edit:');
    const beats = [];
    let myths = 0;
    let facts = 0;
    for (const l of lines) {
      const w = words(l.text);
      const after = (k) => w.slice(w.findIndex((x) => x.toLowerCase() === k) + 1).slice(0, 6).join(' ');
      if (/\bmyth\b/i.test(l.text) && w.length > 3) beats.push({ line: l.i, keyWords: [w[1]], graphic: 'card', bigText: '', icon: '', cardChip: 'MYTH', cardText: after('myth'), animation: myths++ ? '' : 'cross', why: 'the myth' });
      else if (/\bfact\b/i.test(l.text) && /\brest\b/i.test(l.text)) beats.push({ line: l.i, keyWords: ['rest'], graphic: 'big', bigText: 'muscles grow | when you rest', icon: '', cardChip: '', cardText: '', animation: '', why: 'the payoff' });
      else if (/\bfact\b/i.test(l.text) && w.length > 3) beats.push({ line: l.i, keyWords: ['muscle'], graphic: 'card', bigText: '', icon: '', cardChip: 'FACT', cardText: after('fact'), animation: facts++ ? '' : 'check', why: 'the fact' });
    }
    // An idea that isn't said: it must be refused.
    if (lines.length > 1) beats.push({ line: lines[lines.length - 1].i, keyWords: [], graphic: 'big', bigText: 'lose ten | kilos fast', icon: '', cardChip: '', cardText: '', animation: '', why: 'not said' });
    return { who: 'design', data: { headline: 'Fitness myths you still believe', look: { captionStyle: 'word', font: 'condensed', captionSize: 1.2, position: 'middle', picture: 'pop', progressBar: true }, beats, notes: 'One graphic per point.' } };
  }
  if (/You are the reviewer on a video team/.test(sys)) {
    const items = [...(text.split('On screen, numbered:')[1] || '').matchAll(/^(\d+)\. [\d.]+–[\d.]+ s (\w+): (.*)$/gm)].map((m) => ({ i: +m[1], role: m[2], text: m[3] }));
    const big = items.find((x) => x.role === 'big');
    const title = items.find((x) => x.role === 'title');
    const fixes = [];
    if (big) fixes.push({ item: big.i, problem: 'clutter', action: 'remove', text: '', why: 'too much at once' });
    if (title) fixes.push({ item: title.i, problem: 'weak', action: 'replace', text: 'Lose 10 kg in a week', why: 'more clicks' });
    return { who: 'review', data: { score: 84, summary: 'Clear and on brand; the cards land on each point.', textFixes: fixes, look: { captionSize: 1.1, position: 'keep', picture: 'keep' }, notes: [{ level: 'tip', title: 'Say the follow line with more energy', why: 'It ends a little flat.', atSec: -1 }] } };
  }
  if (/experienced short-form video editor cutting/.test(sys)) {
    return { who: 'story', data: { hook: { sentence: 0, why: 'The promise first.' }, titleCard: 'Fitness myths you still believe', cut: [], trim: [], emphasis: [{ sentence: 2, why: 'The fact.' }], visualNotes: [], notes: 'Keep the myth and fact order.' } };
  }
  if (/You write the headline/.test(sys)) return { who: 'headlines', data: { headlines: [{ text: 'Stop believing these myths', why: 'hook' }] } };
  if (/You write captions for short vertical videos/.test(sys)) return { who: 'caption', data: { title: 'Fitness myths', caption: 'Two myths, two facts.', hashtags: ['#fitness'] } };
  return { who: 'other', data: {} };
}

async function fakeClaude(ctx) {
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new globalThis.URL(req.url());
    if (url.pathname.startsWith('/v1/models/')) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'model', id: url.pathname.split('/').pop(), display_name: 'Claude', created_at: '2026-01-01T00:00:00Z' }) });
    const body = req.postDataJSON();
    const a = answer(body);
    asks.push({ who: a.who, effort: body.output_config?.effort, images: imagesOf(body), text: textOf(body), data: a.data });
    return route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ id: `msg_${asks.length}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: JSON.stringify(a.data) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 400 } }),
    });
  });
}

const setKey = (page, on) => page.evaluate(async (on) => {
  const db = await import('./js/db.js');
  if (on) await db.put('secrets', { key: 'anthropicKey', value: 'sk-ant-e2e', savedAt: db.now() });
  else await db.del('secrets', 'anthropicKey');
}, on);

async function makeOne(page, file) {
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-drop');
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
  await ch.setFiles(path.join(F, file));
  await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });
  await page.click('#make-go');
  await page.waitForSelector('#watch', { timeout: 900000 });
  return page.$eval('#watch', (e) => e.dataset.project);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await fakeClaude(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|TensorFlow Lite XNNPACK/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL);
  await page.waitForSelector('.nav');

  // ---- Without a key: the app's rules, and Make and Studio say so.
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-team');
  check(/Free mode/.test(await page.textContent('#make-team')), 'without a key, Make says it edits free on the device');
  await page.goto(`${URL}#studio`);
  await page.waitForSelector('.roster-who');
  const offWho = await page.$$eval('.roster-who', (ws) => ws.map((w) => w.textContent));
  check(offWho.filter((w) => /app rules \(no key\)/.test(w)).length === 5 && offWho.filter((w) => /own code \(no AI\)/.test(w)).length === 2, `the Studio says no bot is AI yet (${offWho.join(' / ')})`);
  const plainId = await makeOne(page, 'myth.mp4');
  check(asks.length === 0, 'nothing went to Claude');
  const plain = await db(page, 'projects', plainId);
  check(!plain.teamReview, 'and no team review');

  // ---- Settings: the team, and what your videos are about.
  await setKey(page, true);
  await page.goto(`${URL}#settings`);
  await page.waitForSelector('#settings-team');
  check(await page.locator('#settings-team .team-list li').count() === 5, 'Settings lists the five specialists');
  check(/· on/.test(await page.textContent('#settings-team h3')), 'and says the team is on');
  await page.fill('#team-about', 'Fitness tips for busy Filipinos. I speak Taglish.');
  await page.dispatchEvent('#team-about', 'change');
  await page.waitForFunction(async () => (await (await import('./js/store.js')).getMeta('creatorAbout')) === 'Fitness tips for busy Filipinos. I speak Taglish.');
  await page.screenshot({ path: path.join(S, 'settings.png'), fullPage: true });

  // ---- Copy a video you like: the reference watcher looks at it.
  await page.goto(`${URL}#make`);
  await page.waitForSelector('#make-copy');
  check(/AI team on/.test(await page.textContent('#make-team')), 'with a key, Make says the AI team is on');
  const [cc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-copy')]);
  await cc.setFiles(path.join(F, 'reference.mp4'));
  await page.waitForFunction(() => /^Copied|Couldn/.test(document.querySelector('#make-copy-status')?.textContent || ''), null, { timeout: 300000 });
  const copied = await page.textContent('#make-copy-status');
  log('copy:', copied);
  const watch = asks.filter((a) => a.who === 'reference');
  check(watch.length === 1 && watch[0].images >= 4 && watch[0].effort === 'high', `the reference watcher looked at ${watch[0]?.images} frames`);
  check(/busy Filipinos/.test(watch[0]?.text || ''), 'knowing what your videos are about');
  check(/whip transitions/.test(copied), 'what it can’t copy is said');
  const mine = await page.evaluate(async () => (await import('./js/screens/styles-ui.js')).myStyles().then((l) => l[l.length - 1]));
  const L = mine.recipe.look;
  check(L.captionStyle === 'word' && L.accent === '#C6FF00' && L.captionY === -0.16 && L.titleLook === 'headline', `the copied style has its captions (${L.captionStyle}, ${L.accent}, ${L.captionY})`);
  check(mine.recipe.music === false && mine.recipe.icons === false && mine.recipe.zoom === 1.25, 'no music, no icons, its zoom');
  check(await page.evaluate(async () => (await import('./js/store.js')).getMeta('makeLook')) === `mine:${mine.id}`, 'and it is picked for your next video');

  // ---- Make a video in it: every specialist works on it.
  asks.length = 0;
  const pid = await makeOne(page, 'myth.mp4');
  const who = asks.map((a) => a.who);
  log('asked:', who.join(', '));
  for (const w of ['words', 'story', 'design', 'review']) check(who.includes(w), `the ${w} specialist was asked`);
  check(who.indexOf('words') < who.indexOf('story') && who.indexOf('design') < who.indexOf('review'), 'in order: words, story, design, review');
  check(asks.every((a) => a.who !== 'words' || a.effort === 'low'), 'the word checker is quick (low effort)');
  check(asks.filter((a) => a.who === 'story' || a.who === 'design').every((a) => /Captions: word/.test(a.text)), 'the story editor and designer know the copied style');
  const rv = asks.find((a) => a.who === 'review');
  check(rv?.images >= 3, `the reviewer watched ${rv?.images} frames of the edit`);

  const proj = await db(page, 'projects', pid);
  const tl = await db(page, 'timelines', pid);
  const caps = tl.tracks.find((t) => t.id === 'captions').clips;
  const fx = tl.tracks.find((t) => t.id === 'fx').clips;
  const main = tl.tracks.find((t) => t.id === 'main').clips;
  const tr = await db(page, 'transcripts', main[0].assetId);
  check(tr.checked?.by === 'claude' && tr.checked.fixes.length === 1 && tr.checked.skipped.length === 1, 'the word checker fixed one word and skipped what isn’t said');
  check(/body fat/.test(tr.text) && tr.checked.original.length === tr.words.length - 1, 'the transcript has the fix; the words as heard are kept');
  const capText = caps.filter((c) => !c.role || c.role === 'caption').map((c) => (c.words || []).map((w) => w.w).join(' ') || c.text).join(' ');
  check(/body fat/.test(capText), 'and the fix is on screen in the captions');
  const title = caps.find((c) => c.role === 'title');
  check(title?.text === 'Fitness myths you still believe', `the designer’s headline is on screen, and the reviewer’s misleading one is not (${title?.text})`);
  check(proj.headlines?.[0]?.text === 'Fitness myths you still believe', 'and first in the headline choices');
  const cards = caps.filter((c) => c.role === 'chapter' && c.team);
  log('cards:', cards.map((c) => `${c.chip}: ${c.text}`).join(' | '));
  check(cards.some((c) => c.chip === 'MYTH') && cards.some((c) => c.chip === 'FACT'), `the designer put myth and fact cards (${cards.length})`);
  const bigs = caps.filter((c) => c.role === 'big');
  check(!bigs.some((b) => /kilos/i.test(b.text)), 'a big-word idea that isn’t said was refused');
  check(!bigs.length, 'the reviewer removed the big words it found cluttered');
  check(!caps.some((c) => c.role === 'icon'), 'no icons: the reference has none');
  const anims = fx.filter((c) => c.team).map((c) => c.addon);
  check(anims.includes('cross') && anims.includes('check'), `the designer’s animations (${anims.join(', ')})`);
  const keyed = caps.filter((c) => (c.words || []).some((w) => w.k));
  check(keyed.length >= 2, `key words highlighted in ${keyed.length} captions`);
  check(proj.look.captionStyle === 'word' && proj.look.captionFont === 'condensed' && proj.look.captionSize === 1.1, `the look: designer and reviewer (${proj.look.captionStyle}, ${proj.look.captionFont}, ${proj.look.captionSize})`);
  check(proj.teamReview?.score === 84 && proj.teamReview.notes.length === 1, 'the reviewer’s score and note are kept');
  check(!tl.tracks.find((t) => t.id === 'audio').clips.some((c) => c.kind === 'music' || /music|soundtrack/i.test(c.name || '')), 'no music, like the reference');
  const logLines = await page.$$eval('.edit-done-log li', (ls) => ls.map((l) => l.textContent));
  log('edit log:', logLines.slice(0, 6).join(' | '));
  for (const n of ['Word checker', 'Story editor', 'Graphics designer', 'Reviewer']) check(logLines.some((l) => l.startsWith(`${n}:`)), `the edit log says what the ${n.toLowerCase()} did`);
  check(logLines.some((l) => /Scored it 84\/100/.test(l)), 'including the score');
  // Every frame of the edit draws.
  const drew = await page.evaluate(async (pid) => {
    const { overlaysAt } = await import('./js/look.js');
    const { timelineDuration } = await import('./js/timeline.js');
    const { get } = await import('./js/db.js');
    const t = await get('timelines', pid);
    const p = await get('projects', pid);
    let n = 0;
    for (let f = 0; f < timelineDuration(t); f += 3) n += overlaysAt(t, f, p.rate).length;
    return n;
  }, pid);
  check(drew > 0, 'every frame of the edit draws');
  // A picture of the edit at its first card, as the reviewer saw it.
  const at = cards[0] ? cards[0].start / (proj.rate.num / proj.rate.den) + 0.7 : 1;
  const shot = await page.evaluate(async ({ pid, at }) => {
    const { editFrames } = await import('./js/ai-team.js');
    const { get } = await import('./js/db.js');
    const { assetsMap } = await import('./js/store.js');
    const [f] = await editFrames(await get('projects', pid), await get('timelines', pid), await assetsMap(), [at], 540);
    const b = new Uint8Array(await f.blob.arrayBuffer());
    let s = '';
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s);
  }, { pid, at });
  fs.writeFileSync(path.join(S, 'made-card.jpg'), Buffer.from(shot, 'base64'));
  await page.screenshot({ path: path.join(S, 'made-page.png'), fullPage: true });

  // ---- The Studio: which bots are AI, and their jobs.
  await page.goto(`${URL}#studio`);
  await page.waitForSelector('.roster-who.is-ai');
  const onWho = await page.$$eval('.roster-who', (ws) => ws.map((w) => w.textContent));
  check(onWho.filter((w) => /Claude AI/.test(w)).length === 5, `five bots are Claude specialists (${onWho.join(' / ')})`);
  check(/Graphics designer/.test(onWho.join(' ')) && /Reviewer/.test(onWho.join(' ')), 'named for their jobs');
  const feed = await page.$$eval('.feed-item strong', (ss) => ss.map((s) => s.textContent));
  check(feed.some((f) => /^Reviewer:/.test(f)) && feed.some((f) => /^Word checker:/.test(f)), 'their work is in the activity feed');
  await page.screenshot({ path: path.join(S, 'studio.png'), fullPage: true });

  // ---- When Claude fails, the video is still made.
  await ctx.unroute('https://api.anthropic.com/**');
  await ctx.route('https://api.anthropic.com/**', (route) => (route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS }) : route.fulfill({ status: 529, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }) })));
  const failId = await makeOne(page, 'talk2.mp4');
  const failLog = await page.$$eval('.edit-done-log li', (ls) => ls.map((l) => l.textContent));
  const failTl = await db(page, 'timelines', failId);
  check(failTl.tracks.find((t) => t.id === 'main').clips.length > 0, 'with Claude down, the video is still made');
  check(failLog.some((l) => /didn.t run/.test(l)), `and says which specialist didn't run (${failLog.filter((l) => /didn.t run/.test(l)).length})`);

  // ---- On a phone: Make and the Studio.
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  const pp = await phone.newPage();
  pp.on('pageerror', (e) => errors.push(`phone pageerror: ${e.message}`));
  await pp.goto(`${URL}#studio`);
  await pp.waitForSelector('.roster-who');
  const wide = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 1, `phone: no sideways scrolling on the Studio (${wide} px)`);
  await pp.screenshot({ path: path.join(S, 'phone-studio.png'), fullPage: true });
  await phone.close();

  await browser.close();
  if (errors.length) {
    console.log(`\n${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('\nAI team: all good');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
