const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// Every Designer edit look, the whole way, on real recordings: your own Taglish clip and a
// fitness talk. For each of the five looks (Gym promo, Podcast glow, Red serif, Bold editorial,
// Cosmic) it picks the card on Make, edits, and then checks what is on screen:
//  - the look is the one picked (its edit style, caption face, accent and fonts),
//  - the captions hold every word that is said in the edit, once and in order, and each word
//    is on screen while it is said; no two captions overlap,
//  - every picture of text (each caption and page, every moment it changes) is drawn inside the
//    frame: no letter cut off at an edge, and captions stay inside the platform's safe area,
//  - pages (Designer pages) come from what is said, never back to back, never over a caption,
//  - the in-browser render finishes and checks out, and a contact sheet of it is saved for a
//    person to look at (out/designer-all/<clip>-<look>-sheet.png).
// Models are kept in a browser profile (shared with asr-taglish.cjs). ONLY=glow,serif to run
// some looks; CLIPS=myth.mp4 for one recording.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FX = path.join(__dirname, 'fixtures');
const OUT = path.join(__dirname, 'out', 'designer-all');
const PROFILE = process.env.ASR_PROFILE || path.join(__dirname, 'out', 'asr-profile');
fs.mkdirSync(OUT, { recursive: true });
const LOOKS = (process.env.ONLY || 'kinetic,glow,serif,editorial,cosmic').split(',');
const CLIPS = (process.env.CLIPS || 'mine-taglish.mp4,myth.mp4').split(',');
const STYLE = { kinetic: 'studio-kinetic', glow: 'studio-glow', serif: 'studio-serif', editorial: 'studio-editorial', cosmic: 'studio-cosmic' };
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };

async function pickLook(page, id) {
  if (!(await page.isVisible(`.look-card[data-look="${id}"]`))) {
    if (await page.isHidden('#make-all')) await page.click('#make-all-btn');
    await page.waitForSelector(`#make-all .look-card[data-look="${id}"]`, { state: 'visible', timeout: 10000 });
  }
  await page.click(`.look-card[data-look="${id}"] >> visible=true`);
  await page.waitForSelector(`.look-card[data-look="${id}"].is-on`, { timeout: 5000 });
}

// Everything on screen in one edit, checked in the page.
async function inspect(page, projectId) {
  return page.evaluate(async (projectId) => {
    const store = await import('./js/store.js');
    const { all } = await import('./js/db.js');
    const { spokenWords } = await import('./js/review.js');
    const { overlayRuns } = await import('./js/overlay-bake.js');
    const { lookFor, drawOverlays, loadLookFonts } = await import('./js/look.js');
    const { preloadAddons } = await import('./js/addons.js');
    const { zonesFor } = await import('./js/safe-zones.js');
    const { framesToSeconds } = await import('./js/time.js');
    const project = await store.get('projects', projectId);
    const tl = await store.getTimeline(projectId);
    const assets = await store.assetsMap();
    const rate = tl.rate || project.rate;
    const transcripts = new Map();
    for (const c of tl.tracks.find((t) => t.id === 'main').clips) {
      if (c.assetId && !transcripts.has(c.assetId)) transcripts.set(c.assetId, (await store.alignedTranscript(c.assetId)) || []);
    }
    const norm = (w) => String(w).toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, '');
    const said = spokenWords(tl, rate, assets, transcripts).filter((w) => norm(w.w));
    const caps = tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => c.auto).sort((a, b) => a.start - b.start);
    const shown = [];
    for (const c of caps) {
      const at = framesToSeconds(c.start, rate);
      const words = c.words?.length ? c.words : String(c.text).split(/\s+/).map((w) => ({ w }));
      for (const w of words) if (norm(w.w)) shown.push({ w: norm(w.w), s: w.a != null ? at + w.a : null, e: w.b != null ? at + w.b : null, capEnd: at + framesToSeconds(c.duration, rate) });
    }
    // Words said vs words shown: the first place they differ.
    let diff = null;
    for (let i = 0; i < Math.max(said.length, shown.length); i++) {
      if (norm(said[i]?.w) !== shown[i]?.w) { diff = { i, said: said.slice(Math.max(0, i - 2), i + 3).map((w) => w.w).join(' '), shown: shown.slice(Math.max(0, i - 2), i + 3).map((w) => w.w).join(' ') }; break; }
    }
    // Each word is up while it is said (to a frame), when both are known.
    const frame = rate.den / rate.num;
    const late = [];
    if (!diff) said.forEach((w, i) => { const x = shown[i]; if (x.s != null && (Math.abs(x.s - w.s) > frame * 1.5)) late.push(`${w.w} ${w.s.toFixed(2)}→${x.s.toFixed(2)}`); });
    const lower = tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => !['title', 'icon', 'big', 'scene', 'cta'].includes(c.role));
    const overlaps = lower.filter((c) => lower.some((d) => d !== c && c.start < d.start + d.duration && d.start < c.start + c.duration)).length;
    const scenes = tl.tracks.find((t) => t.id === 'captions').clips.filter((c) => c.role === 'scene').sort((a, b) => a.start - b.start);
    const sceneGaps = scenes.slice(1).map((s, i) => framesToSeconds(s.start - (scenes[i].start + scenes[i].duration), rate));

    // What is on screen while each word is said: a caption with it, or a page or big words that
    // show it (they hide the captions while they are up).
    const { shownItems, overlaysAt, resolveLook } = await import('./js/look.js');
    const look = { ...lookFor(project, tl, tl.look || project.look), progressBar: false };
    const L = resolveLook(look);
    const hidden = [];
    for (const w of said) {
      const f = Math.round(((w.s + w.e) / 2) * (rate.num / rate.den));
      const on = shownItems(overlaysAt(tl, f, rate), L).filter((it) => it.role !== 'transition' && it.role !== 'addon');
      const txt = on.map((it) => [it.text, ...(it.words || []).map((x) => x.w)].join(' ')).join(' ').split(/\s+/).map(norm);
      if (!txt.includes(norm(w.w))) hidden.push(`${w.w}@${w.s.toFixed(2)}${on.length ? ` under ${on.map((it) => it.role || 'caption').join('+')}` : ''}`);
    }

    // Draw every distinct picture of text, alone on a clear canvas (half size), and look for
    // letters cut off at the edges, outside the safe area, and text drawn over other text.
    const W = Math.round(project.width / 2); const H = Math.round(project.height / 2);
    await preloadAddons(tl);
    await loadLookFonts();
    await document.fonts.ready;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const ink = (items) => {
      ctx.clearRect(0, 0, W, H);
      drawOverlays(ctx, W, H, items, look);
      return ctx.getImageData(0, 0, W, H).data;
    };
    const frameInk = ink([]); // the style's own frame (a card on black, a halo): not text
    const mask = (d) => { const m = new Uint8Array(W * H); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 160 && !(frameInk[i * 4 + 3] > 40) ? 1 : 0; return m; };
    const runs = overlayRuns(tl, rate, look);
    const zone = zonesFor('tiktok');
    const edge = 2;
    const problems = [];
    let pictures = 0;
    const seen = new Set();
    for (const r of runs) {
      if (!r.key || seen.has(r.key)) continue;
      seen.add(r.key);
      const shownNow = shownItems(r.items, L);
      if (shownNow.some((it) => it.role === 'transition' || it.role === 'chapter')) { pictures++; continue; }
      if (shownNow.some((it) => it.role === 'scene')) {
        // A page fills the frame by design: its words are what it draws over the same page with
        // no words. None may run off the page (into the outer 3% of the frame).
        pictures++;
        const full = ink(r.items);
        const bare = ink(r.items.map((it) => (it.role === 'scene' ? { ...it, text: ' ', words: (it.words || []).map((w) => ({ ...w, w: '' })), items: [], head: ' ' } : it)));
        const band = Math.round(W * 0.03);
        let out = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (x >= band && x < W - band && y >= band && y < H - band) continue;
          const i = (y * W + x) * 4;
          if (Math.abs(full[i] - bare[i]) + Math.abs(full[i + 1] - bare[i + 1]) + Math.abs(full[i + 2] - bare[i + 2]) + Math.abs(full[i + 3] - bare[i + 3]) > 90) out++;
        }
        const pg = shownNow.find((it) => it.role === 'scene');
        if (out > 6) problems.push(`${framesToSeconds(r.from, rate).toFixed(2)}s the ${pg.scene} page's words run off the page (${out} px) “${pg.text}”`);
        continue;
      }
      const m = mask(ink(r.items));
      pictures++;
      const at = framesToSeconds(r.from, rate).toFixed(2);
      const text = shownNow.filter((it) => it.text).map((it) => `${it.role || 'caption'}: ${it.text}`).join(' / ').slice(0, 90);
      let cut = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < edge; x++) cut += m[y * W + x] + m[y * W + W - 1 - x];
      for (let x = 0; x < W; x++) for (let y = 0; y < edge; y++) cut += m[y * W + x] + m[(H - 1 - y) * W + x];
      let unsafe = 0; let inked = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        if (!m[y * W + x]) continue;
        inked++;
        const fx = x / W; const fy = y / H;
        if ((zone.right && fx > 1 - zone.right && fy > (zone.rightFrom ?? 0.35) && fy < (zone.rightTo ?? 0.85)) || (zone.bottom && fy > 1 - zone.bottom) || (zone.top && fy < zone.top)) unsafe++;
      }
      if (cut > 3) problems.push(`${at}s cut off at the edge (${cut} px) “${text}”`);
      else if (inked && unsafe / inked > 0.08) problems.push(`${at}s ${Math.round((unsafe / inked) * 100)}% outside the safe area “${text}”`);
      // Two pieces of text on top of each other (a caption under the end card, a big word over a title).
      const texts = shownNow.filter((it) => String(it.text || '').trim() && it.role !== 'addon');
      if (texts.length > 1) {
        const ms = texts.map((it) => mask(ink([it])));
        for (let a = 0; a < ms.length; a++) for (let b = a + 1; b < ms.length; b++) {
          let both = 0; let na = 0; let nb = 0;
          for (let i = 0; i < ms[a].length; i += 2) { na += ms[a][i]; nb += ms[b][i]; both += ms[a][i] & ms[b][i]; }
          if (both > 0.02 * Math.min(na, nb) && both > 20) problems.push(`${at}s “${texts[a].text}” (${texts[a].role || 'caption'}) and “${texts[b].text}” (${texts[b].role || 'caption'}) are drawn over each other`);
        }
      }
    }
    return {
      look: { editStyle: project.look?.editStyle, captionStyle: look.captionStyle, accent: look.accent },
      said: said.length, shown: shown.length, diff, late: late.slice(0, 5), lateN: late.length,
      overlaps, scenes: scenes.map((s) => `${framesToSeconds(s.start, rate).toFixed(1)}s ${s.scene}: ${s.text}`), sceneGaps,
      pictures, problems, hidden, durationSec: framesToSeconds(tl.tracks.find((t) => t.id === 'main').clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0), rate),
    };
  }, projectId);
}

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
  await ctx.route(/^https:\/\/(?!huggingface\.co|cdn-lfs|cas-bridge|cas-server|us\.aws\.cdn\.hf\.co)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|XNNPACK/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await page.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('creator-os-v')) await caches.delete(k); });
  await page.reload();
  await page.evaluate(async () => {
    const { clear, METADATA_STORES } = await import('./js/db.js');
    await clear([...METADATA_STORES, 'blobs', 'frames', 'embeddings']);
  });

  for (const clipFile of CLIPS) {
    const name = clipFile.replace(/\.\w+$/, '');
    await page.goto(URL + '#make');
    await page.waitForSelector('#make-step-video');
    if (await page.isVisible('#make-change')) await page.click('#make-change');
    await page.waitForSelector('#make-drop', { state: 'visible' });
    const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('#make-drop')]);
    await ch.setFiles(path.join(FX, clipFile));
    await page.waitForSelector('#make-chosen:not([hidden])', { timeout: 120000 });
    for (const id of LOOKS) {
      console.log(`\n== ${name} · ${id}`);
      errors.length = 0;
      if (await page.isVisible('#make-another-look')) await page.click('#make-another-look');
      await pickLook(page, id);
      const old = await page.$eval('#watch', (e) => e.dataset.project).catch(() => null);
      const t0 = Date.now();
      await page.click('#make-go');
      await page.waitForFunction((old) => document.querySelector('#watch')?.dataset.project && document.querySelector('#watch').dataset.project !== old, old, { timeout: 900000 });
      const projectId = await page.$eval('#watch', (e) => e.dataset.project);
      const r = await inspect(page, projectId);
      console.log(`  edited in ${((Date.now() - t0) / 1000).toFixed(0)} s: ${r.durationSec.toFixed(1)} s, ${r.said} words, ${r.pictures} pictures of text, pages: ${r.scenes.join(' | ') || 'none'}`);
      const tag = `${name} ${id}`;
      check(r.look.editStyle === STYLE[id] && r.look.captionStyle === id, `${tag}: the look is ${STYLE[id]} with ${id} captions (${r.look.editStyle}, ${r.look.captionStyle}, ${r.look.accent})`);
      check(!r.diff && r.said > 10, `${tag}: the captions hold all ${r.said} words said, once and in order${r.diff ? ` — differ at word ${r.diff.i}: said “${r.diff.said}”, shown “${r.diff.shown}”` : ''}`);
      check(r.lateN === 0, `${tag}: every caption word lights up as it is said${r.lateN ? ` (${r.lateN} off: ${r.late.join(', ')})` : ''}`);
      check(r.hidden.length === 0, `${tag}: every word is on screen while it is said (in a caption, or on the page or big words over it)${r.hidden.length ? `: ${r.hidden.length} not: ${r.hidden.slice(0, 6).join(', ')}` : ''}`);
      check(r.overlaps === 0, `${tag}: no two captions overlap`);
      check(r.problems.length === 0, `${tag}: all ${r.pictures} pictures of text fit inside the frame and the safe area${r.problems.length ? `:\n    - ${r.problems.slice(0, 6).join('\n    - ')}` : ''}`);
      check(r.sceneGaps.every((g) => g >= 2), `${tag}: pages are never back to back (${r.scenes.length} pages)`);

      // Render it and keep a contact sheet.
      const rendered = await page.evaluate(async (projectId) => {
        const store = await import('./js/store.js');
        const { renderInBrowser } = await import('./js/render-browser.js');
        const project = await store.get('projects', projectId);
        const out = await renderInBrowser({ project, timeline: await store.getTimeline(projectId), assets: await store.assetsMap() });
        const buf = new Uint8Array(await out.blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return { verified: out.report.verified, issues: out.report.issues || [], b64: btoa(s) };
      }, projectId);
      const mp4 = path.join(OUT, `${name}-${id}.mp4`);
      fs.writeFileSync(mp4, Buffer.from(rendered.b64, 'base64'));
      check(rendered.verified, `${tag}: the render finishes and checks out${rendered.issues.length ? ` (${rendered.issues.join('; ')})` : ''}`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', 'fps=1.5,scale=216:-2,tile=8x3', '-frames:v', '1', path.join(OUT, `${name}-${id}-sheet.png`)]);
      check(errors.length === 0, `${tag}: no errors in the page${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
    }
  }
  await ctx.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: every Designer edit look, on every clip');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
