const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Transcription in a real browser with the default model (Whisper large turbo, runs on the
// device), scored against the right words:
//  - English said with a Filipino accent (mine-taglish.mp4) is written in English,
//  - Tagalog (Google FLEURS, read Filipino speech) with no sentence lost between windows,
//  - Tagalog and English mixed in one clip: the English stays English, the Tagalog Tagalog.
// Fixtures (gitignored): mine-taglish.mp4, asr-tl1.m4a, asr-mix1.m4a and asr-refs.json.
// The model (about 760 MB) is kept in a browser profile so it downloads once (ASR_PROFILE).
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const PROFILE = process.env.ASR_PROFILE || path.join(__dirname, 'out', 'asr-profile');
const refs = JSON.parse(fs.readFileSync(path.join(FIX, 'asr-refs.json'), 'utf8'));
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };
const norm = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean);
function wer(r, h) {
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return d[r.length][h.length] / r.length;
}

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1200, height: 900 } });
  await ctx.route(/^https:\/\/(?!huggingface\.co|cdn-lfs|cas-bridge|cas-server|us\.aws\.cdn\.hf\.co)/, (r) => r.abort());
  for (const f of Object.keys(refs)) await ctx.route(`**/__fixture/${f}`, (r) => r.fulfill({ path: path.join(FIX, f) }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(URL);
  // As on a phone that has opened the app before: the offline worker controls the page, which
  // makes it cross-origin isolated, so the speech model runs on every core.
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await page.reload();
  const iso = await page.evaluate(() => ({ iso: self.crossOriginIsolated, cores: navigator.hardwareConcurrency }));
  check(iso.iso, `the page is cross-origin isolated (${iso.cores} cores)`);
  const model = await page.evaluate(() => import('./js/ai-local.js').then((m) => m.asrModel()));
  check(/large-v3-turbo/.test(model), `the default speech model is large turbo (${model.split('/')[1]})`);
  const limits = { 'mine-taglish.mp4': 0.08, 'asr-tl1.m4a': 0.2, 'asr-mix1.m4a': 0.3 };
  for (const [f, ref] of Object.entries(refs)) {
    const t0 = Date.now();
    const res = await page.evaluate(async (name) => {
      const { transcribeBlob, asrModel } = await import('./js/ai-local.js');
      const blob = await (await fetch(`/__fixture/${name}`)).blob();
      let last = 0;
      const r = await transcribeBlob(blob, { model: await asrModel(), language: null }, (p, m) => { if (p - last > 0.2) { last = p; console.log(m); } });
      return { text: r.text, language: r.language, detected: r.detected, model: r.model, n: r.words.length, ordered: r.words.every((w, i, a) => !i || w.s >= a[i - 1].s - 0.05) };
    }, f);
    const sec = (Date.now() - t0) / 1000;
    const e = wer(norm(ref), norm(res.text));
    console.log(`  ${f}: ${(e * 100).toFixed(1)}% words wrong, language ${res.language} (${res.detected?.why || '-'}) in ${sec.toFixed(0)} s\n  “${res.text.slice(0, 220)}…”`);
    check(e <= limits[f], `${f}: ${(e * 100).toFixed(1)}% of words wrong (at most ${limits[f] * 100}%)`);
    check(res.ordered && res.n > 10, `${f}: ${res.n} words with timings in order`);
    if (f === 'mine-taglish.mp4') {
      check(res.language === 'en', `English with a Filipino accent is written in English (${res.language})`);
      check(/so whether you win/i.test(res.text) && /quote/i.test(res.text), 'it hears “so whether you win” and “quote”, not “wala you win” and “code”');
    }
    if (f === 'asr-tl1.m4a') check(/manlalangoy/i.test(res.text), 'the sentence at the window seam is kept (“ang manlalangoy…”)');
    if (f === 'asr-mix1.m4a') check(/if you win it pushes you/i.test(norm(res.text).join(' ')) && /selyo/i.test(res.text), 'mixed: the English stays English and the Tagalog Tagalog');
  }
  await ctx.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: transcription in English, Tagalog and Taglish');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
