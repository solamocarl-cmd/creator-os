const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// The editor's fixing tools, in the browser:
// 1. Mixer: mute and solo a group, music fades, levels up to 200%, the waveform follows.
// 2. Delete left / Delete right of the playhead (buttons and Q / W): the edit closes up.
// 3. Style one caption on its own (style, colour, move), then use its spot for every caption.
// 4. Voice note: say a revision; it is written into the note (speech recognition stubbed).
// 5. Export video from the editor; exporting the same edit again is instant.
// Wide screen and phone. Needs the fixtures (npm run fixtures) and the app served (npm run serve).
const S = path.join(__dirname, 'out', 'fix-tools');
fs.rmSync(S, { recursive: true, force: true });
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };
const settle = (page, ms = 400) => page.waitForTimeout(ms);

// A fake speech recogniser: hears "make the hook bigger" a moment after it starts.
const FAKE_SPEECH = `
  window.SpeechRecognition = class {
    start() { this.t = setTimeout(() => {
      const r = [{ transcript: 'make the hook bigger', confidence: 0.9 }]; r.isFinal = true;
      this.onresult?.({ resultIndex: 0, results: [r] });
    }, 300); }
    stop() { clearTimeout(this.t); setTimeout(() => this.onend?.(), 50); }
  };`;

async function setup(page) {
  await page.goto(URL + '#footage');
  await page.waitForSelector('#footage-file', { state: 'attached' });
  await page.selectOption('#import-role', 'source');
  await page.setInputFiles('#footage-file', path.join(FIX, 'talk2.mp4'));
  await page.waitForSelector('.card h3:has-text("talk2")', { timeout: 60000 });
  await page.selectOption('#import-role', 'music');
  await page.setInputFiles('#footage-file', path.join(FIX, 'music.m4a'));
  await page.waitForSelector('.card h3:has-text("music")', { timeout: 60000 });
  return page.evaluate(async () => {
    const store = await import('./js/store.js');
    const all = await store.listAssets();
    const a = all.find((x) => x.title === 'talk2');
    const m = all.find((x) => x.title === 'music');
    const p = await store.createProject({ title: 'Fixing', aspect: '9:16', rate: a.rate });
    p.sourceAssetId = a.id;
    p.sound = { music: 'none', sfx: false, musicVolume: 0.25 };
    p.look = { captionStyle: 'bold', accent: '#FFD21F', emojis: false };
    await store.saveProject(p);
    const tl = await store.getTimeline(p.id);
    const fps = a.rate.num / a.rate.den;
    const f = (s) => Math.round(s * fps);
    const mf = (s) => Math.round((s * m.rate.num) / m.rate.den);
    tl.tracks.find((t) => t.id === 'main').clips.push(
      { id: 'shot1', title: 'One', assetId: a.id, srcIn: 0, srcOut: f(4), start: 0, duration: f(4), zoom: 1, volume: 1 },
      { id: 'shot2', title: 'Two', assetId: a.id, srcIn: f(4), srcOut: f(8), start: f(4), duration: f(4), zoom: 1, volume: 1 });
    tl.tracks.find((t) => t.id === 'audio').clips.push({ id: 'mus', title: 'Music', assetId: m.id, srcIn: 0, srcOut: mf(8), start: 0, duration: f(8), zoom: 1, volume: 0.3 });
    tl.tracks.find((t) => t.id === 'captions').clips.push(
      { id: 'cap1', text: 'eat more protein', start: f(0.5), duration: f(2.5), zoom: 1 },
      { id: 'cap2', text: 'protect your sleep', start: f(5), duration: f(2.5), zoom: 1 });
    await store.saveTimeline(tl);
    await import('./js/state.js').then(({ state }) => state.openProject(p.id, 'timeline'));
    return { fps, pid: p.id };
  });
}

const tlNow = (page, pid) => page.evaluate(async (pid) => (await import('./js/store.js')).getTimeline(pid), pid);
const clip = (tl, track, id) => tl.tracks.find((t) => t.id === track).clips.find((c) => c.id === id);
const seek = async (page, sec, fps) => {
  await page.$eval('.scrub', (el, f) => { el.value = String(f); el.dispatchEvent(new Event('input', { bubbles: true })); }, Math.round(sec * fps));
  await settle(page, 400);
};
const frameNow = (page) => page.$eval('.scrub', (el) => Number(el.value));
async function click(page, sel) {
  await page.locator(sel).scrollIntoViewIfNeeded();
  // On a phone the player stays on top as you scroll: bring the button out from under it.
  await page.evaluate((s) => {
    const e = document.querySelector(s);
    const p = document.querySelector('#tl-player');
    if (!e || !p || getComputedStyle(p).position !== 'sticky') return;
    const top = p.getBoundingClientRect().bottom + 8;
    const b = e.getBoundingClientRect();
    const nav = document.querySelector('#nav')?.getBoundingClientRect().top || innerHeight;
    if (b.top < top) window.scrollBy(0, b.top - top);
    else if (b.bottom > nav - 8) window.scrollBy(0, b.bottom - nav + 40);
  }, sel);
  await settle(page, 150);
  await page.waitForFunction((s) => { const e = document.querySelector(s); if (!e) return false; const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !t?.closest('.toasts'); }, sel, { timeout: 12000 }).catch(() => {});
  await page.locator(sel).click();
  await settle(page, 350);
}
async function pick(page, clipId, phone) {
  // Bring the tracks into view as you would: on a phone, just under the (sticky) player.
  await page.evaluate((phone) => {
    const t = document.querySelector('.tv').getBoundingClientRect();
    if (phone) window.scrollBy(0, t.top - document.querySelector('#tl-player').getBoundingClientRect().bottom - 8);
    else window.scrollBy(0, t.top - 120);
  }, phone);
  await settle(page, 300);
  const b = await page.locator(`.tv .clip[data-id="${clipId}"]`).first().boundingBox();
  if (!b) throw new Error(`no clip ${clipId} on the tracks`);
  const x = b.x + Math.min(b.width / 2, 20);
  const y = b.y + b.height / 2;
  await page.waitForFunction(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.toasts'), { x, y }, { timeout: 12000 }).catch(() => {});
  if (phone) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await settle(page, 400);
}
// Bright share of the caption area of the preview (rough: where the bold captions sit).
const yellow = (page, [x, y, w, h]) => page.$eval('.preview-canvas', (c, a) => {
  const d = c.getContext('2d').getImageData(Math.round(c.width * a.x), Math.round(c.height * a.y), Math.round(c.width * a.w), Math.round(c.height * a.h)).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 170 && d[i + 2] < 90) n++;
  return n / (d.length / 4);
}, { x, y, w, h });

async function run(browser, { phone = false } = {}) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, acceptDownloads: true } : { viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(FAKE_SPEECH);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  const tag = phone ? 'phone' : 'wide';
  const { fps, pid } = await setup(page);
  await page.waitForSelector('.tv .clip-main', { timeout: 15000 });
  await settle(page, 800);

  // 1. Mixer.
  check(await page.locator('#mix-mute-music').isEnabled(), `${tag}: the music group can be muted`);
  await click(page, '#mix-mute-music');
  let tl = await tlNow(page, pid);
  check(tl.mixFlags?.music?.mute === true, `${tag}: M mutes music & effects`);
  check(await page.locator('.tv-lane-audio.tv-lane-muted').count() === 1, `${tag}: the muted lane is dimmed`);
  const playerGain = await page.evaluate(() => {
    const p = document.querySelector('.preview-canvas')?.closest('.canvas-wrap');
    return !!p;
  });
  check(playerGain, `${tag}: the preview is there`);
  await click(page, '#mix-mute-music');
  await click(page, '#mix-solo-voice');
  tl = await tlNow(page, pid);
  check(tl.mixFlags?.voice?.solo === true && !tl.mixFlags?.music, `${tag}: S puts your voice on solo (and mute is off again)`);
  check(await page.locator('.tv-lane-audio.tv-lane-muted').count() === 1 && await page.locator('.tv-lane-main.tv-lane-muted').count() === 0, `${tag}: with your voice on solo the music lane is quiet`);
  await click(page, '#mix-solo-voice');
  await page.locator('#mix-fadeIn').scrollIntoViewIfNeeded();
  await page.selectOption('#mix-fadeIn', '2');
  await settle(page, 400);
  await page.selectOption('#mix-fadeOut', '3');
  await settle(page, 400);
  tl = await tlNow(page, pid);
  check(clip(tl, 'audio', 'mus').fadeIn === 2 && clip(tl, 'audio', 'mus').fadeOut === 3, `${tag}: the music fades in over 2 s and out over 3 s`);
  check(await page.$eval('#mix-voice', (e) => e.max) === '2', `${tag}: levels go up to 200%`);
  // The waveform follows the level (it is drawn once its sound is read).
  await page.waitForFunction(() => document.querySelector('.tv-lane-main .tv-wave'), null, { timeout: 15000 }).catch(() => {});
  await settle(page, 400);
  const ink = () => page.$$eval('.tv-lane-main .tv-wave', (cs) => cs.reduce((n, c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
    return n;
  }, 0));
  const at100 = await ink();
  await page.$eval('#mix-voice', (el) => { el.value = '2'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle(page, 700);
  tl = await tlNow(page, pid);
  check(clip(tl, 'main', 'shot1').volume === 2, `${tag}: your voice at 200% (${clip(tl, 'main', 'shot1').volume})`);
  const at200 = await ink();
  check(at200 > at100 * 1.3, `${tag}: the waveform grows with the level (${at100} → ${at200} px)`);
  // This recording peaks at −8.5 dB, so even at 200% it doesn't distort: no red.
  check(await page.locator('.tv-lane-main .clip.tv-hot').count() === 0, `${tag}: no distortion warning where the sound stays clean`);
  await page.locator('#tl-player').screenshot({ path: path.join(S, `${tag}-player.png`) }).catch(() => {});
  await page.locator('#mixer').screenshot({ path: path.join(S, `${tag}-mixer.png`) });
  await page.locator('.tv').screenshot({ path: path.join(S, `${tag}-tracks-hot.png`) });
  await page.$eval('#mix-voice', (el) => { el.value = '1'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle(page, 500);

  // 2. Delete left / right. The playhead in shot two at 5 s; W cuts from 5 s to its end.
  await seek(page, 5, fps);
  await page.locator('.tv-viewport').focus();
  check(await page.locator('#tv-cut-left').isEnabled(), `${tag}: Delete left is ready with the playhead in a shot`);
  await page.keyboard.press('w');
  await settle(page, 600);
  tl = await tlNow(page, pid);
  const s2 = clip(tl, 'main', 'shot2');
  check(Math.abs(s2.duration - Math.round(1 * fps)) <= 1, `${tag}: W deleted the part of shot two after the playhead (${(s2.duration / fps).toFixed(2)} s left)`);
  await page.keyboard.press('Control+z');
  await settle(page, 600);
  tl = await tlNow(page, pid);
  check(Math.abs(clip(tl, 'main', 'shot2').duration - Math.round(4 * fps)) <= 1, `${tag}: Undo puts it back`);
  // Delete left with the button: shot one from 0 to 1.5 s goes; shot two moves up.
  await seek(page, 1.5, fps);
  await click(page, '#tv-cut-left');
  tl = await tlNow(page, pid);
  const one = clip(tl, 'main', 'shot1');
  const two = clip(tl, 'main', 'shot2');
  check(Math.abs(one.duration - Math.round(2.5 * fps)) <= 1 && two.start === one.start + one.duration, `${tag}: Delete left cut 1.5 s off shot one and the edit closed up (shot two at ${(two.start / fps).toFixed(2)} s)`);
  check(Math.abs((await frameNow(page)) - one.start) <= 1, `${tag}: the playhead goes to where the shot now starts`);
  await page.keyboard.press('Control+z');
  await settle(page, 600);

  // 3. Style one caption.
  await seek(page, 1.5, fps);
  await pick(page, 'cap1', phone);
  await page.locator('#cs-panel summary').scrollIntoViewIfNeeded();
  await page.locator('#cs-panel summary').click();
  await settle(page, 300);
  const before = await yellow(page, [0.05, 0.55, 0.9, 0.3]);
  await click(page, '#cs-ink [data-colour="#FFD21F"]');
  tl = await tlNow(page, pid);
  check(clip(tl, 'captions', 'cap1').cs?.ink === '#FFD21F', `${tag}: this caption's text is yellow`);
  check(!clip(tl, 'captions', 'cap2').cs, `${tag}: the other caption is unchanged`);
  await seek(page, 1.5, fps);
  const after = await yellow(page, [0.05, 0.55, 0.9, 0.3]);
  check(after > before + 0.005, `${tag}: the preview shows it (${before.toFixed(3)} → ${after.toFixed(3)} yellow)`);
  await page.selectOption('#cs-style', 'word');
  await settle(page, 400);
  await click(page, '#cs-up');
  await click(page, '#cs-up');
  await click(page, '#cs-right');
  tl = await tlNow(page, pid);
  const cs = clip(tl, 'captions', 'cap1').cs;
  check(cs?.style === 'word' && Math.abs(cs.y + 0.04) < 1e-6 && Math.abs(cs.x - 0.02) < 1e-6, `${tag}: style and place of one caption (${JSON.stringify(cs)})`);
  await seek(page, 1.5, fps);
  await page.locator('.canvas-wrap').screenshot({ path: path.join(S, `${tag}-styled-caption.png`) });
  await click(page, '#cs-use-spot');
  const look = await page.evaluate(async (pid) => (await (await import('./js/store.js')).listProjects()).find((x) => x.id === pid).look, pid);
  tl = await tlNow(page, pid);
  check(Math.abs(look.captionY + 0.04) < 1e-6 && Math.abs(look.captionX - 0.02) < 1e-6, `${tag}: its spot is now where every caption sits (x ${look.captionX}, y ${look.captionY})`);
  const c1 = clip(tl, 'captions', 'cap1').cs;
  check(!c1?.x && !c1?.y && c1?.style === 'word', `${tag}: the caption's own nudge is cleared, its style kept`);
  check(await page.$eval('#cap-x', (e) => Number(e.value)) === 0.02, `${tag}: Finishing touches shows the new place`);
  await click(page, '#cs-use-style');
  tl = await tlNow(page, pid);
  check(clip(tl, 'captions', 'cap2').cs?.ink === '#FFD21F', `${tag}: Use this style for every caption`);

  // 4. Voice note.
  await seek(page, 2, fps);
  await page.locator('#rev-voice').scrollIntoViewIfNeeded();
  check(await page.locator('#rev-voice').isEnabled(), `${tag}: the voice note button is ready`);
  await click(page, '#rev-voice');
  await page.waitForFunction(() => document.querySelector('#rev-note').value.includes('hook'), null, { timeout: 5000 }).catch(() => {});
  check((await page.$eval('#rev-note', (e) => e.value)) === 'make the hook bigger', `${tag}: what was said is written into the note`);
  await click(page, '#rev-voice');
  await page.waitForFunction(() => /Check it/.test(document.querySelector('#rev-voice-state').textContent), null, { timeout: 5000 }).catch(() => {});
  check(/Check it/.test(await page.textContent('#rev-voice-state')), `${tag}: stopping asks to check it, then Add`);
  await click(page, '#rev-add');
  const revs = await page.evaluate(async (pid) => (await (await import('./js/store.js')).listProjects()).find((x) => x.id === pid).revisions || [], pid);
  check(revs.some((r) => r.note === 'make the hook bigger' && Math.abs(r.fromSec - 2) < 0.1), `${tag}: the voice note is a revision at the playhead`);

  // 5. Export from the editor, then again (instant).
  await page.locator('#tl-export').scrollIntoViewIfNeeded();
  check(await page.locator('#tl-export').isVisible(), `${tag}: Export video is beside the player`);
  if (process.env.DEBUG_EXPORT) {
    await page.locator('#tl-export').click();
    for (let i = 0; i < 12; i++) {
      await settle(page, 2500);
      log('export:', await page.evaluate(() => `${document.querySelector('#export-msg')?.textContent || '-'} | toasts: ${[...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' / ')} | dialogs: ${[...document.querySelectorAll('dialog[open]')].map((d) => d.id || d.className).join(',')}`));
    }
    await page.screenshot({ path: path.join(S, `${tag}-export-debug.png`) });
    throw new Error('debug stop');
  }
  const t0 = Date.now();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 240000 }), page.locator('#tl-export').click()]);
  const first = Date.now() - t0;
  await page.waitForSelector('#exported', { timeout: 30000 });
  check(/\.mp4$/.test(dl.suggestedFilename()), `${tag}: exported ${dl.suggestedFilename()} in ${(first / 1000).toFixed(1)} s`);
  await page.locator('#exported').screenshot({ path: path.join(S, `${tag}-exported.png`) });
  await page.click('#exported-edit');
  await settle(page, 500);
  check(await page.locator('#tl-export').isVisible(), `${tag}: Back to editing stays in the editor`);
  const t1 = Date.now();
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('#tl-export').click()]);
  const second = Date.now() - t1;
  await page.waitForSelector('#exported-reused', { timeout: 15000 }).catch(() => {});
  check(await page.locator('#exported-reused').count() === 1 && second < first / 3, `${tag}: exporting the same edit again is instant (${(second / 1000).toFixed(1)} s, ${dl2.suggestedFilename()})`);
  await page.click('#exported .btn-primary');
  await settle(page, 300);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser);
    await run(browser, { phone: true });
  } catch (e) {
    errors.push(`crashed: ${e.stack || e.message}`);
  } finally {
    await browser.close();
  }
  console.log(errors.length ? `\n${errors.length} problem(s):\n- ${errors.join('\n- ')}` : '\nAll fixing tools work.');
  process.exit(errors.length ? 1 : 0);
})();
