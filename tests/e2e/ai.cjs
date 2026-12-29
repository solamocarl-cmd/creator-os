const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
// AI and sync in a real browser:
//  - Settings: Claude key and model, the service_role key guard.
//  - Whisper transcription and CLIP visual search, running for real (models download once).
//  - Claude reading a reference and directing a blueprint. Anthropic's API is replaced at the
//    network layer by recorded answers, and the exact request the app sends is checked.
//  - Auto captions from the transcript.
//  - Cloud sync between two browser profiles through an emulated Supabase (auth, PostgREST
//    and storage endpoints), so the real supabase-js client and sync adapter are exercised.
// Needs: tests/e2e/make-fixtures.sh (with espeak-ng), the app served (npm run serve).
const S = path.join(__dirname, 'out');
const FX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(S, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const SB = 'https://e2e-project.supabase.co';
const errors = [];
const log = (...a) => console.log('•', ...a);
const assert = (ok, msg) => {
  if (!ok) throw new Error(`Assertion failed: ${msg}`);
  log('ok:', msg);
};
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(payload)}.c2lnbmF0dXJl`;
const ANON = jwt({ iss: 'supabase', ref: 'e2e-project', role: 'anon', iat: 1700000000, exp: 2000000000 });
const SERVICE = jwt({ iss: 'supabase', ref: 'e2e-project', role: 'service_role', iat: 1700000000, exp: 2000000000 });
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };

// ---- Claude, recorded ------------------------------------------------------------------
const claudeRequests = [];
const REF_ANSWER = {
  summary: 'A fast talking-head edit: frequent cuts keep the energy up and pauses are removed.',
  hook: { description: 'Opens mid-sentence on the most energetic line.', technique: 'cold open' },
  pacing: 'Shots average about 1.5 s with no pause longer than half a second.',
  visualStyle: 'Bright, high-contrast test pattern framing in the sampled frames.',
  textOnScreen: 'None visible in the sampled frames.',
  structure: [{ label: 'Hook', startSec: 0, endSec: 1.5, description: 'Strongest line first.' }, { label: 'Body', startSec: 1.5, endSec: 8, description: 'Quick cuts between points.' }],
  claims: [
    { statement: 'The edit is fast.', evidence: ['measured average shot 1.5 s', 'frame 2'] },
    { statement: 'It starts with a cut almost immediately.', evidence: ['measured first cut', 'frame 1'] },
  ],
  dnaSuggestions: [
    { setting: 'pacing', value: 'fast', why: 'Measured average shot is about 1.5 s.' },
    { setting: 'targetLengthSec', value: '20', why: 'The reference is short.' },
    { setting: 'pacing', value: 'warp speed', why: 'Invalid value that the app must drop.' },
  ],
};
const DIRECT_ANSWER = {
  hook: { sentence: 2, why: '“The lights downtown are incredible.” is the most vivid line.' },
  titleCard: 'City lights at night',
  cut: [{ sentence: 0, reason: 'filler', why: 'The greeting is filler.' }, { sentence: 99, reason: 'filler', why: 'Out of range: must be ignored.' }],
  trim: [
    { sentence: 4, words: 'If you like this video,', why: 'The ask is stronger without the condition.' },
    { sentence: 1, words: 'words that are not there', why: 'Not in the sentence: must be ignored.' },
  ],
  emphasis: [{ sentence: 3, why: 'The skyline line is the payoff.' }],
  visualNotes: [{ atSec: 5, note: 'A test pattern fills the frame; cover it with B-roll.' }],
  notes: 'Open on the lights line, drop the greeting, keep the subscribe ask at the end.',
};

const CAPTION_ANSWER = {
  title: 'Best skyline view in the city',
  caption: 'This is the best view of the skyline, and nobody talks about it.\nA night walk through downtown.',
  hashtags: ['#citywalk', 'skyline', 'night walk'],
};

async function mockClaude(ctx) {
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new globalThis.URL(req.url());
    if (url.pathname.startsWith('/v1/models/')) {
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'model', id: url.pathname.split('/').pop(), display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }) });
    }
    const body = req.postDataJSON();
    claudeRequests.push({ path: url.pathname, query: url.search, headers: await req.allHeaders(), body });
    const answer = /learn from a reference video/.test(body.system) ? REF_ANSWER : /write captions for short vertical videos/.test(body.system) ? CAPTION_ANSWER : DIRECT_ANSWER;
    return route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: `msg_${claudeRequests.length}`, type: 'message', role: 'assistant', model: body.model,
        content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: JSON.stringify(answer) }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 300 },
      }),
    });
  });
}

// ---- Supabase, emulated ----------------------------------------------------------------
const sb = { users: new Map(), rows: new Map(), files: new Map(), clock: Date.parse('2026-12-01T00:00:00Z'), codes: new Map() };
const json = (route, status, data, extra = {}) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json', ...extra }, body: data === undefined ? '' : JSON.stringify(data) });

function userFor(email) {
  if (!sb.users.has(email)) sb.users.set(email, { id: `00000000-0000-4000-8000-${String(sb.users.size + 1).padStart(12, '0')}`, aud: 'authenticated', role: 'authenticated', email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() });
  return sb.users.get(email);
}
function session(user) {
  const now = Math.floor(Date.now() / 1000);
  return { access_token: jwt({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: now + 3600, iat: now }), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: `rt_${user.id}`, user };
}
function caller(req) {
  const token = (req.headers().authorization || '').replace(/^Bearer /, '');
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return p.role === 'authenticated' ? p.sub : null;
  } catch {
    return null;
  }
}

// supabase-js uploads a Blob as multipart/form-data; Storage keeps only the file part.
function fileFromUpload(body, type) {
  const m = /boundary=(.+)$/i.exec(type || '');
  if (!/^multipart\/form-data/i.test(type || '') || !m) return { body, type };
  const sep = Buffer.from(`--${m[1]}`);
  let at = body.indexOf(sep);
  while (at !== -1) {
    const next = body.indexOf(sep, at + sep.length);
    if (next === -1) break;
    const part = body.subarray(at + sep.length + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, split).toString();
    if (/filename=/.test(head)) return { body: part.subarray(split + 4), type: (/content-type:\s*(.+)/i.exec(head) || [])[1]?.trim() };
    at = next;
  }
  throw new Error('No file part in the multipart upload');
}

async function mockSupabase(ctx) {
  await ctx.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new globalThis.URL(req.url());
    const p = url.pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (p === '/auth/v1/otp') {
      sb.codes.set(req.postDataJSON().email, '123456');
      return json(route, 200, {});
    }
    if (p === '/auth/v1/verify') {
      const { email, token } = req.postDataJSON();
      if (sb.codes.get(email) !== token) return json(route, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      return json(route, 200, session(userFor(email)));
    }
    if (p === '/auth/v1/user') {
      const id = caller(req);
      const u = [...sb.users.values()].find((x) => x.id === id);
      return u ? json(route, 200, u) : json(route, 401, { msg: 'invalid JWT' });
    }
    if (p === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });
    const uid = caller(req);
    if (p === '/rest/v1/records') {
      if (!uid) return json(route, 401, { message: 'JWT required' });
      if (req.method() === 'POST') {
        for (const r of req.postDataJSON()) {
          if (r.owner_id !== uid) return json(route, 403, { message: 'new row violates row-level security policy' });
          sb.clock += 1;
          sb.rows.set(`${uid}|${r.store}|${r.id}`, { ...r, updated_at: new Date(sb.clock).toISOString() });
        }
        return route.fulfill({ status: 201, headers: CORS, body: '' });
      }
      const since = (url.searchParams.get('updated_at') || '').replace(/^gt\./, '');
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 1000);
      const out = [...sb.rows.values()].filter((r) => r.owner_id === uid && (!since || r.updated_at > since)).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.store.localeCompare(b.store) || a.id.localeCompare(b.id));
      return json(route, 200, out.slice(offset, offset + limit).map(({ store, id, data, deleted, updated_at }) => ({ store, id, data, deleted, updated_at })));
    }
    if (p === '/storage/v1/object/list/media') {
      if (!uid) return json(route, 400, { message: 'invalid jwt' });
      const { prefix, search } = req.postDataJSON();
      if (prefix.replace(/\/$/, '') !== uid) return json(route, 200, []);
      return json(route, 200, [...sb.files.keys()].filter((k) => k.startsWith(`${uid}/`)).map((k) => ({ name: k.slice(uid.length + 1) })).filter((f) => !search || f.name.includes(search)));
    }
    const m = /^\/storage\/v1\/object\/(?:authenticated\/)?media\/(.+)$/.exec(p);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (!uid || !key.startsWith(`${uid}/`)) return json(route, 403, { message: 'new row violates row-level security policy' });
      if (req.method() === 'POST' || req.method() === 'PUT') {
        sb.files.set(key, fileFromUpload(req.postDataBuffer(), req.headers()['content-type']));
        return json(route, 200, { Key: `media/${key}`, Id: key });
      }
      const f = sb.files.get(key);
      if (!f) return json(route, 404, { message: 'Object not found' });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': f.type || 'application/octet-stream' }, body: f.body });
    }
    return json(route, 404, { message: `Not emulated: ${req.method()} ${p}` });
  });
}

async function newDevice(browser, name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, ...opts });
  await mockClaude(ctx);
  await mockSupabase(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${name} console: ${m.text()}`);
  });
  return { ctx, page };
}

async function signIn(page) {
  await page.goto(URL + '#settings');
  await page.waitForSelector('#sb-url');
  await page.fill('#sb-url', SB);
  await page.fill('#sb-key', ANON);
  await page.click('#sb-connect');
  await page.waitForSelector('#sb-email');
  await page.fill('#sb-email', 'creator@example.com');
  await page.click('#sb-send');
  await page.waitForSelector('#sb-code', { state: 'visible' });
  await page.fill('#sb-code', '123456');
  await page.click('#sb-verify');
  await page.waitForSelector('#sync-now');
}

async function syncNowAndWait(page) {
  await page.evaluate(() => (document.querySelector('#sync-status').textContent = ''));
  await page.click('#sync-now');
  await page.waitForFunction(() => /Synced just now|failed|Sign in|Run supabase/.test(document.querySelector('#sync-status')?.textContent || ''), null, { timeout: 120000 });
  return page.textContent('#sync-status');
}

const appEval = (page, fn, arg) => page.evaluate(fn, arg);

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const { ctx: ctxA, page } = await newDevice(browser, 'A');

  // ---- Settings --------------------------------------------------------------------------
  await page.goto(URL + '#settings');
  await page.waitForSelector('#claude-key');
  assert(await page.isDisabled('#claude-test'), 'Test is disabled before a key is saved');
  await page.fill('#claude-key', 'sk-ant-e2e-test-key');
  await page.click('#claude-save');
  await page.waitForSelector('#claude-status:text("Key saved")');
  await page.click('#claude-test');
  await page.waitForSelector('#claude-status:text("Key works with Claude Opus 5.5")');
  assert((await page.inputValue('#claude-model')) === 'claude-opus-5-5', 'default model is Opus 5.5');
  await page.selectOption('#asr-language', 'english');
  // The service_role key must be refused.
  await page.fill('#sb-url', SB);
  await page.fill('#sb-key', SERVICE);
  await page.click('#sb-connect');
  await page.waitForSelector('.toast:has-text("secret (service_role) key")');
  assert(await page.isVisible('#sb-url'), 'service_role key was not saved');
  await page.screenshot({ path: path.join(SHOTS, 'settings.png'), fullPage: true });

  // ---- Footage: transcribe and index -----------------------------------------------------
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FX, 'speech.mp4'));
  await page.waitForSelector('.card h3:text("speech")', { timeout: 30000 });
  await page.selectOption('#import-role', 'broll');
  await page.setInputFiles('#footage-file', path.join(FX, 'city-broll.webm'));
  await page.waitForSelector('.card h3:text("city-broll")', { timeout: 30000 });
  const speechCard = page.locator('.card', { has: page.locator('h3:text("speech")') });
  let t0 = Date.now();
  await speechCard.getByRole('button', { name: 'Measure' }).click();
  await speechCard.locator('text=/Measured:/').waitFor({ timeout: 60000 });
  await speechCard.getByRole('button', { name: 'Transcribe' }).click();
  await speechCard.locator('text=/Transcript: \\d+ words/').waitFor({ timeout: 300000 });
  log(`transcribed in ${((Date.now() - t0) / 1000).toFixed(1)}s:`, await speechCard.locator('text=/Transcript:/').textContent());
  const transcript = await appEval(page, async () => {
    const { getTranscript } = await import('./js/ai-local.js');
    const { all } = await import('./js/db.js');
    const a = (await all('assets')).find((x) => x.title === 'speech');
    return getTranscript(a.id);
  });
  const text = transcript.text.toLowerCase();
  log('transcript:', transcript.text);
  // Synthetic espeak speech is hard even for Whisper; these words are reliably clear.
  for (const w of ['welcome', 'city', 'night', 'skyline', 'subscribe']) assert(text.includes(w), `transcript contains “${w}”`);
  const w0 = transcript.words.find((w) => /today/i.test(w.w));
  assert(w0 && w0.s > 2.2 && w0.s < 4.5, `word timestamps are plausible (“Today” at ${w0?.s?.toFixed(2)} s, after the 1.5 s pause)`);

  const brollCard = page.locator('.card', { has: page.locator('h3:text("city-broll")') });
  t0 = Date.now();
  await brollCard.getByRole('button', { name: 'Index for search' }).click();
  await brollCard.locator('text=/Indexed for visual search/').waitFor({ timeout: 300000 });
  log(`indexed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await page.fill('#footage-search', 'skyline');
  await page.waitForSelector('.card .said', { timeout: 60000 });
  assert((await page.textContent('.card .said')).includes('skyline'), 'search finds what is said');
  await page.fill('#footage-search', 'a colorful test pattern');
  await page.waitForSelector('.card .ok-text:text("a colorful test pattern")', { timeout: 120000 });
  log('visual match:', await page.textContent('.card .ok-text'));
  await page.fill('#footage-search', '');
  await page.screenshot({ path: path.join(SHOTS, 'footage-ai.png'), fullPage: true });

  // ---- Reference Lab with Claude ---------------------------------------------------------
  await page.goto(URL + '#reference');
  await page.waitForSelector('#ref-upload', { state: 'attached' });
  await page.setInputFiles('#ref-upload', path.join(FX, 'reference.mp4'));
  await page.waitForFunction(() => document.querySelector('#ref-asset').value !== '', null, { timeout: 30000 });
  await page.selectOption('#src-asset', { label: 'speech' });
  await page.click('#measure-btn');
  await page.waitForSelector('#claude-interpret', { timeout: 180000 });
  await page.click('#claude-interpret');
  await page.waitForSelector('.claude-read', { timeout: 60000 });
  const refReq = claudeRequests[0];
  assert(refReq.path === '/v1/messages' && refReq.body.model === 'claude-opus-5-5', 'reference request goes to /v1/messages with Opus 5.5');
  assert(refReq.body.thinking?.type === 'adaptive', 'adaptive thinking');
  assert(refReq.body.output_config?.format?.type === 'json_schema' && refReq.body.output_config.effort, 'structured output with effort');
  assert((refReq.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01') && refReq.body.fallbacks === 'default', 'server-side fallback enabled');
  // SDK 1.x sends the API key as a bearer token.
  assert((refReq.headers['x-api-key'] || refReq.headers.authorization?.replace(/^Bearer /, '')) === 'sk-ant-e2e-test-key' && !refReq.body.messages[0].content.some((c) => c.text?.includes('sk-ant')), 'the saved key is sent to Anthropic only in the API header');
  const images = refReq.body.messages[0].content.filter((c) => c.type === 'image');
  assert(images.length >= 3 && images.every((i) => i.source.media_type === 'image/jpeg' && i.source.data.length > 1000), `${images.length} evidence frames sent as JPEG`);
  const measurements = refReq.body.messages[0].content[0].text;
  assert(/"averageShotSec":/.test(measurements) && /"shots":\[/.test(measurements), 'measurements are sent as JSON');
  assert(await page.locator('.claims > li').count() === 2, 'claims render');
  assert(await page.locator('.evidence-chip img').count() >= 2, 'frame citations show thumbnails');
  const proposals = await page.locator('#claude-ref .proposals li').count();
  assert(proposals >= 1 && proposals <= 2, `invalid DNA suggestions are dropped (${proposals} shown)`);
  const dnaBefore = await appEval(page, async () => (await import('./js/store.js')).activeDna().then((d) => d.version));
  await page.click('#claude-dna-save');
  await page.waitForSelector('.toast:has-text("Saved Editing DNA version")');
  const dnaAfter = await appEval(page, async () => (await import('./js/store.js')).activeDna());
  assert(dnaAfter.version === dnaBefore + 1 && dnaAfter.prefs.pacing === 'fast' && /Claude/.test(dnaAfter.reason), 'accepted suggestions become a new DNA version');
  await page.screenshot({ path: path.join(SHOTS, 'reference-claude.png'), fullPage: true });

  // Blueprint directed by Claude
  assert(await page.isChecked('#bp-claude'), 'Let Claude direct is on when a key and transcript exist');
  await page.fill('#brief', 'A walk downtown\ncity, night, lights');
  await page.selectOption('#bp-goal-id', 'story');
  await page.fill('#bp-goal-action', 'Subscribe for more city walks');
  await page.click('#create-bp');
  await page.waitForSelector('.suggestions .sugg', { timeout: 60000 });
  const dirReq = claudeRequests[1];
  assert(/Goal: Tell a story/.test(dirReq.body.messages[0].content[0].text) && /viewers should: Subscribe for more city walks/.test(dirReq.body.messages[0].content[0].text), 'Claude is told what the video is for and the call to action');
  assert(/whole sentences/.test(dirReq.body.system) && dirReq.body.output_config.format.schema.properties.cut.items.properties.reason.enum.includes('length'), 'Claude is asked to fit the length in whole sentences');
  assert(/0\. \[.*\] Hi, welcome back/i.test(dirReq.body.messages[0].content[0].text), 'transcript sent as numbered sentences');
  const dirImages = dirReq.body.messages[0].content.filter((c) => c.type === 'image');
  assert(dirImages.length >= 4 && dirImages.every((i) => i.source.media_type === 'image/jpeg' && i.source.data.length > 1000), `Claude is shown ${dirImages.length} frames from the recording`);
  assert(/words\/s, -?\d+ dB/.test(dirReq.body.messages[0].content[0].text), 'each sentence comes with its speaking speed and loudness');
  assert(dirReq.body.output_config.format.schema.properties.trim && dirReq.body.output_config.format.schema.properties.emphasis, 'Claude can trim words and mark emphasis');
  const head = await page.textContent('.panel');
  const hookText = await appEval(page, async () => {
    const { sentences } = await import('./js/words.js');
    const { alignedTranscript, all } = await import('./js/store.js');
    const a = (await all('assets')).find((x) => x.title === 'speech');
    return sentences(await alignedTranscript(a.id))[2].text;
  });
  assert(/chosen by Claude/.test(head) && head.includes(hookText), `hook chosen by Claude is shown (“${hookText}”)`);
  assert(/Claude’s notes/.test(head), 'Claude notes are shown');
  assert(/1 sentence cut, 1 stumble trimmed, 1 line marked for a punch-in\./.test(head), 'the summary counts every kind of choice Claude made');
  const sugg = await page.$$eval('.sugg', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  assert(sugg.some((s) => /Title written by Claude/.test(s)), 'Claude title card is a suggestion');
  assert(sugg.some((s) => /^Edit: \d+ of \d+ lines? kept/.test(s.trim()) || /Edit: \d+ of \d+ line/.test(s)), 'an edit report lists what was kept and left out');
  // The recording says the call to action, so it plays last with its captions, and no card hides them.
  assert(sugg.some((s) => /Ends on your call to action: “If you like this video, subscribe for more city walks\.”/.test(s)), 'the spoken call to action plays last');
  assert(!sugg.some((s) => /^\s*Call to action/.test(s)), 'no end card over a call to action that is said');
  assert(sugg.some((s) => /Claude cut 1 sentence/.test(s)), 'Claude cut is a suggestion, out-of-range sentence ignored');
  assert(sugg.some((s) => /Claude looked at the footage: 1 note/.test(s) && /test pattern fills the frame/.test(s)), 'what Claude saw in the frames is a note');
  assert(sugg.some((s) => /for emphasis\. Claude: The skyline line is the payoff/.test(s)), 'the emphasised line gets a punch-in, with Claude\'s reason');
  assert(sugg.filter((s) => /which Claude trimmed/.test(s)).length === 1, 'the matching trim is applied and explained; the one with words not in the sentence is ignored');
  await page.screenshot({ path: path.join(SHOTS, 'blueprint-claude.png'), fullPage: true });

  // Approve all and send to the timeline: captions come from the transcript.
  await page.getByRole('button', { name: 'Approve all pending' }).click();
  await page.getByRole('button', { name: /^Send \d+ approved to timeline/ }).click();
  await page.waitForFunction(() => location.hash.includes('project'), null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const tl = await appEval(page, async () => {
    const { all } = await import('./js/db.js');
    const t = (await all('timelines'))[0];
    return { caps: t.tracks.find((x) => x.id === 'captions').clips, main: t.tracks.find((x) => x.id === 'main').clips.length, shots: t.tracks.find((x) => x.id === 'main').clips.map((c) => `${c.start}+${c.duration} [${c.srcIn}-${c.srcOut}]`) };
  });
  const auto = tl.caps.filter((c) => c.auto);
  log('captions:', auto.slice(0, 6).map((c) => c.text).join(' | '));
  log('shots:', tl.shots.join(' '), '| cards:', tl.caps.filter((c) => !c.auto).map((c) => `${c.start}+${c.duration} ${c.text}`).join(' / '));
  assert(auto.length >= 5, `${auto.length} captions made from the transcript`);
  assert(!auto.some((c) => /if you like/i.test(c.text)), 'words Claude trimmed have no captions');
  // Four words, or up to six so a caption never ends on “the”, “are”… (words.js phrases).
  assert(auto.every((c) => c.text.split(' ').length <= 6), 'captions are short phrases');
  assert(!auto.some((c) => /welcome back/i.test(c.text)), 'cut sentence has no captions');
  const title = tl.caps.find((c) => !c.auto && (c.role === 'title' || c.title === 'Title card'));
  // The title card is drawn at the top and captions lower down, so the words said under it keep
  // their captions (the hook most of all); captions never overlap each other or an end card.
  assert(title && auto.some((c) => c.start < title.start + title.duration), 'the words said under the title card have captions');
  // (Icons and big words sit over the captions by design; the captions stay under them.)
  const lower = tl.caps.filter((c) => c.role !== 'title' && c.role !== 'icon' && c.role !== 'big');
  assert(lower.every((c) => lower.every((d) => d === c || c.start >= d.start + d.duration || c.start + c.duration <= d.start)), 'no two captions overlap');

  // ---- Sync: device A uploads ------------------------------------------------------------
  await signIn(page);
  const statusA = await syncNowAndWait(page);
  log('device A:', statusA);
  assert(/Synced just now/.test(statusA) && /files uploaded/.test(statusA), 'device A synced records and files');
  const uid = [...sb.users.values()][0].id;
  // Recording, B-roll, reference, and the soundtrack the blueprint made for this edit.
  assert([...sb.files.keys()].every((k) => k.startsWith(`${uid}/`)) && sb.files.size === 4, `${sb.files.size} files stored under the user's folder (with the soundtrack)`);
  const leaked = JSON.stringify([...sb.rows.values()]);
  assert(!leaked.includes('sk-ant-e2e') && !leaked.includes('access_token') && !/"blobId"/.test(leaked), 'no secrets, sessions or device blob ids on the server');
  await page.screenshot({ path: path.join(SHOTS, 'settings-synced.png'), fullPage: true });

  // ---- Sync: device B (a phone) downloads ------------------------------------------------
  const { ctx: ctxB, page: pageB } = await newDevice(browser, 'B', { ...devices['Pixel 7'] });
  await signIn(pageB);
  const statusB = await syncNowAndWait(pageB);
  log('device B:', statusB);
  assert(/received/.test(statusB) && /4 files downloaded/.test(statusB), 'device B received records and files');
  await pageB.goto(URL + '#footage');
  await pageB.waitForSelector('.card h3:text("speech")');
  assert(await pageB.locator('.card', { has: pageB.locator('h3:text("speech")') }).locator('img').count() === 1, 'downloaded video got a thumbnail');
  await pageB.locator('.card', { has: pageB.locator('h3:text("speech")') }).locator('text=/Transcript: \\d+ words/').waitFor();
  const bState = await appEval(pageB, async () => {
    const { all } = await import('./js/db.js');
    return { projects: (await all('projects')).length, secrets: (await all('secrets')).map((s) => s.key), timelines: (await all('timelines')).length };
  });
  assert(bState.projects === 1 && bState.timelines === 1, 'project and timeline arrived on device B');
  assert(!bState.secrets.includes('anthropicKey'), 'the Claude key did not travel to device B');
  const bw = await pageB.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(bw <= 0, 'no horizontal overflow on the phone');
  await pageB.screenshot({ path: path.join(SHOTS, 'phone-synced-footage.png'), fullPage: true });

  // Edit on B, delete on B, sync; A picks both up.
  await appEval(pageB, async () => {
    const { all, put } = await import('./js/db.js');
    const p = (await all('projects'))[0];
    await put('projects', { ...p, title: 'Edited on the phone' });
  });
  await pageB.goto(URL + '#settings');
  await pageB.waitForSelector('#sync-now');
  log('device B again:', await syncNowAndWait(pageB));
  await page.goto(URL + '#settings');
  await page.waitForSelector('#sync-now');
  const statusA2 = await syncNowAndWait(page);
  log('device A again:', statusA2);
  const titleA = await appEval(page, async () => (await (await import('./js/db.js')).all('projects'))[0].title);
  assert(titleA === 'Edited on the phone', 'an edit made on device B reaches device A');
  await pageB.screenshot({ path: path.join(SHOTS, 'phone-settings.png'), fullPage: true });

  // ---- Quick Post with Claude: one tap, Claude directs and writes the post caption ------------
  const before = claudeRequests.length;
  const qp = await appEval(page, async () => {
    const { all } = await import('./js/db.js');
    const { setMeta } = await import('./js/store.js');
    const { makePost } = await import('./js/autopilot.js');
    await setMeta('usualTags', '#creator');
    const src = (await all('assets')).find((a) => a.role === 'source');
    const steps = [];
    const post = await makePost(src, { formatId: 'tip', lengthSec: 15, onStep: (id, st) => steps.push(`${id}:${st}`) });
    return { post, steps };
  });
  const sys = (r) => (typeof r.body.system === 'string' ? r.body.system : (r.body.system || []).map((b) => b.text).join(' '));
  // With a key, the AI team works on it too (tests/e2e/team.cjs checks the team itself): the word
  // checker, the graphics designer and the reviewer, each its own request.
  const all = claudeRequests.slice(before);
  const team = all.filter((r) => /You are the (word checker|graphics designer|reviewer) on a video team/.test(sys(r)));
  assert(team.length === 3, `the AI team was asked: word checker, designer, reviewer (${team.length})`);
  const qReqs = all.filter((r) => !team.includes(r));
  assert(qReqs.length === 3, `and Claude three times more: direct, headlines and caption (${qReqs.length})`);
  assert(/Format: Quick tip/.test(qReqs[0].body.messages[0].content.find((c) => c.type === 'text').text), 'the format is part of the directing request');
  assert(/headline/.test(sys(qReqs[1])) && qReqs[1].body.output_config.effort === 'low' && /What is said in the video/.test(qReqs[1].body.messages[0].content[0].text), 'the headline request is quick and sends what was said');
  assert(qReqs[2].body.output_config.effort === 'low' && /Usual hashtags: #creator/.test(qReqs[2].body.messages[0].content[0].text), 'the caption request is quick and includes the usual hashtags');
  assert(qp.post.captionBy === 'claude' && qp.post.title === 'Best skyline view in the city', `Claude's caption and title are used (${qp.post.title})`);
  assert(/nobody talks about it/.test(qp.post.caption) && /#citywalk/.test(qp.post.caption) && /#nightwalk/.test(qp.post.caption), 'hashtags are cleaned and added to the caption');
  assert(qp.post.status === 'ready' && qp.post.verified, 'the post is rendered, checked and ready');
  log('quick post with Claude:', qp.post.caption.replace(/\n/g, ' / '));

  await ctxA.close();
  await ctxB.close();
  await browser.close();
  if (errors.length) {
    console.log('\nPage errors:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('\nAI and sync e2e passed. No page errors.');
})().catch((e) => {
  console.error(e);
  if (errors.length) console.log('\nPage errors:\n' + errors.join('\n'));
  process.exit(1);
});
