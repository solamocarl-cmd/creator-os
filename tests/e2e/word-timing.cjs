const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Word timing in a real browser: each word's start, as the app finds it, against reference
// times from the full-size forced aligner (word-times.json, made from the same files):
//  - a new transcription (Whisper, then every word lined up with the voice),
//  - a transcript from before (Whisper's own times, with a word you fixed): lined up, and
//    the fixed word kept.
// Fixtures (gitignored): mine-taglish.mp4, asr-tl1.m4a, asr-mix1.m4a and word-times.json.
// The models are kept in a browser profile (shared with asr-taglish.cjs) so they download once.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const PROFILE = process.env.ASR_PROFILE || path.join(__dirname, 'out', 'asr-profile');
const refs = JSON.parse(fs.readFileSync(path.join(FIX, 'word-times.json'), 'utf8'));
const only = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(refs);
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };
const norm = (w) => String(w).toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, '');

// Each reference word against the same word heard nearest to it (words heard differently are left out).
function startErrors(ref, words) {
  const out = [];
  for (const r of ref) {
    let best = null;
    for (const w of words) if (norm(w.w) === norm(r.w) && Math.abs(w.s - r.s) < 1.5 && (!best || Math.abs(w.s - r.s) < Math.abs(best.s - r.s))) best = w;
    if (best) out.push(Math.abs(best.s - r.s));
  }
  return out.sort((a, b) => a - b);
}
const summary = (d) => ({ median: d[d.length >> 1] * 1000, within50: d.filter((v) => v <= 0.05).length / d.length, within100: d.filter((v) => v <= 0.1).length / d.length, n: d.length });
const say = (s) => `median ${s.median.toFixed(0)} ms, ${(s.within50 * 100).toFixed(0)}% within 50 ms, ${(s.within100 * 100).toFixed(0)}% within 100 ms (${s.n} words)`;

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1200, height: 900 } });
  await ctx.route(/^https:\/\/(?!huggingface\.co|cdn-lfs|cas-bridge|cas-server|us\.aws\.cdn\.hf\.co)/, (r) => r.abort());
  for (const f of Object.keys(refs)) await ctx.route(`**/__fixture/${f}`, (r) => r.fulfill({ path: path.join(FIX, f) }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (process.env.DEBUG) console.log('   ', m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await page.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('creator-os-v')) await caches.delete(k); });
  await page.reload();
  for (const f of only) {
    const ref = refs[f];
    const t0 = Date.now();
    const res = await page.evaluate(async (name) => {
      const { transcribeBlob, asrModel } = await import('./js/ai-local.js');
      const blob = await (await fetch(`/__fixture/${name}`)).blob();
      const steps = [];
      const r = await transcribeBlob(blob, { model: await asrModel(), language: null }, (p, m) => { if (steps.at(-1) !== m) steps.push(m); console.log(m); });
      // The same words with Whisper's own times, to compare.
      const raw = await transcribeBlob(blob, { model: await asrModel(), language: null, exact: false });
      return { words: r.words, raw: raw.words, aligned: r.aligned, note: r.note, lining: steps.some((m) => /Lining up every word/.test(m || '')) };
    }, f);
    const sec = (Date.now() - t0) / 1000;
    const now = summary(startErrors(ref, res.words));
    const before = summary(startErrors(ref, res.raw));
    console.log(`  ${f} (${sec.toFixed(0)} s for both runs)\n    Whisper's times: ${say(before)}\n    lined up:        ${say(now)}`);
    check(res.lining && res.aligned >= res.words.length * 0.9, `${f}: ${res.aligned} of ${res.words.length} words lined up with the voice${res.note ? ` (${res.note})` : ''}`);
    check(now.within50 >= 0.85 && now.median <= 30, `${f}: word starts ${say(now)}`);
    check(now.median < before.median / 3, `${f}: starts much closer than Whisper's own (${before.median.toFixed(0)} → ${now.median.toFixed(0)} ms median)`);
    check(res.words.every((w, i, a) => w.e > w.s && (!i || w.s >= a[i - 1].e - 0.001)), `${f}: words in order, none overlapping`);
  }

  // A transcript from before: Whisper's times and one word you fixed. Making a video lines it up.
  const f = 'mine-taglish.mp4';
  const old = await page.evaluate(async (name) => {
    const { transcribeBlob, asrModel, untimedTranscript, timeTranscript } = await import('./js/ai-local.js');
    const { put, get } = await import('./js/db.js');
    const blob = await (await fetch(`/__fixture/${name}`)).blob();
    const raw = await transcribeBlob(blob, { model: await asrModel(), language: null, exact: false });
    const words = raw.words.map((w) => (/^quote$/i.test(w.w) ? { ...w, w: 'QUOTE' } : w));
    const asset = { id: 'asset_wt', title: 'Word timing test', kind: 'video', role: 'source', blobId: 'blob_wt', durationSec: 25, rate: { num: 30, den: 1 } };
    await put('blobs', { id: 'blob_wt', blob });
    await put('assets', asset);
    await put('transcripts', { assetId: asset.id, asrV: 2, fixed: true, words, text: words.map((w) => w.w).join(' '), wordCount: words.length, createdAt: Date.now() });
    const before = untimedTranscript(await get('transcripts', asset.id));
    const t0 = performance.now();
    const t = await timeTranscript(asset);
    const sec = (performance.now() - t0) / 1000;
    return { before, after: untimedTranscript(await get('transcripts', asset.id)), words: t.words, aligned: t.aligned, sec, fixed: t.fixed, same: t.words.map((w) => w.w).join(' ') === words.map((w) => w.w).join(' ') };
  }, f);
  const s = summary(startErrors(refs[f], old.words));
  check(old.before && !old.after, 'a transcript with Whisper\'s own times is found, and after lining up it isn\'t any more');
  check(old.same && old.fixed && old.words.some((w) => w.w === 'QUOTE'), 'the words stay exactly as they were, with the word you fixed');
  check(s.within50 >= 0.85, `lined up afterwards in ${old.sec.toFixed(1)} s: ${say(s)}`);
  await ctx.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: every word lined up with the voice');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
