// Make: the one simple path. Drop your video, pick a look (or drop a video you like and the
// app copies its style), and it edits itself: cuts, captions, zooms, colour and music. Watch
// it, then make the video. Everything else in the app is under More.

import { h, toast } from '../ui.js';
import { listAssets, get, getMeta, setMeta, activeDna } from '../store.js';
import { templateById, lookFromTemplate, templateScript } from '../templates.js';
import { frameUrl, put } from '../db.js';
import { state } from '../state.js';
import { quickRun as run, startQuick, watchPanel, editDoneCard } from './quick.js';
import { prepareAhead, preparingState } from '../autopilot.js';
import { importFiles } from './footage.js';
import { pickFiles, isVideoFile } from './add.js';
import { openRecorder, recordingSupported } from './recorder.js';
import { postCard } from './post-ui.js';
import { blackPicture, blackPictureNotice } from './convert-ui.js';
import { LOOKS, lookById, lookFromCopied, moreLooks, styleOfLook, suggestLooks } from '../looks.js';
import { styleLook, styleFromReference, colourFromPixels, designerFor, onDesigner } from '../edit-styles.js';
import { myStyles, saveMyStyles } from './styles-ui.js';
import { analyzeAsset, grabFramesAt } from '../media.js';
import { watchReference, referenceTimes } from '../ai-team.js';
import { styleFromSpec } from '../team.js';
import { keepMyBrand, applyWish } from '../free-design.js';
import { drawComposite } from '../preview.js';
import { loadLookFonts } from '../look.js';
import { hasClaudeKey, claudeKeyState } from '../ai-claude.js';
import { formatSeconds } from '../time.js';

const LENGTHS = [['auto', 'Auto'], [15, '15 s'], [30, '30 s'], [45, '45 s'], [60, '60 s']];

// The steps of a run, in four parts anyone can follow (autopilot STEPS ids under each).
const STAGES = [
  ['listen', 'Listening to you', ['transcribe']],
  ['measure', 'Finding your face and the pauses', ['measure']],
  ['edit', 'Cutting, captions, zooms and music', ['edit', 'assemble']],
  ['make', 'Making the video', ['render', 'caption']],
];

const clock = (ms) => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

async function frameBitmap(asset) {
  const id = asset?.thumbFrameId || asset?.frameIds?.[0];
  const url = id ? await frameUrl(id).catch(() => null) : null;
  if (!url) return null;
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

/** A small picture of what a look does: your frame in its colour, its captions on top. */
function lookThumb(look, img) {
  const W = 180;
  const H = 320;
  const c = h('canvas', { class: 'look-thumb', width: W, height: H, 'aria-hidden': 'true' });
  const ctx = c.getContext('2d');
  const style = styleOfLook(look);
  const L = { ...styleLook(style), ...(look.look || {}) };
  let src = null;
  if (img) src = { image: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height };
  else {
    // No video yet: a soft stand-in picture.
    const g = document.createElement('canvas');
    g.width = 90;
    g.height = 160;
    const gx = g.getContext('2d');
    const grad = gx.createLinearGradient(0, 0, 0, 160);
    grad.addColorStop(0, '#4b4f7a');
    grad.addColorStop(1, '#1d1f38');
    gx.fillStyle = grad;
    gx.fillRect(0, 0, 90, 160);
    gx.fillStyle = 'rgba(255,255,255,0.18)';
    gx.beginPath();
    gx.arc(45, 66, 20, 0, Math.PI * 2);
    gx.fill();
    gx.fillRect(18, 92, 54, 60);
    src = { image: g, width: 90, height: 160 };
  }
  const words = look.sample.split(/\s+/).map((w, i) => ({ w, a: i * 0.25, k: i === look.sample.split(/\s+/).length - 1 ? 1 : 0 }));
  const items = [{ text: look.sample, role: 'caption', auto: true, words, t: words.length * 0.25 - 0.05, dur: 3 }];
  if (style.recipe.hook === 'headline') items.push({ text: look.sample.toUpperCase(), role: 'title', t: 1.2, dur: 4 });
  try {
    drawComposite(ctx, W, H, src, { zoom: 1 }, items, L);
  } catch {
    ctx.drawImage(src.image, 0, 0, W, H);
  }
  return c;
}

export async function renderMake(view) {
  const fonts = loadLookFonts?.();
  const recordings = (await listAssets()).filter((a) => a.kind === 'video' && a.blobId && a.role === 'source').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  let chosen = recordings.find((a) => a.id === q.asset) || null;
  let mine = (await myStyles()).map(lookFromCopied);
  let lookId = (await getMeta('makeLook', null)) || 'talking-head';
  let lengthSel = (await getMeta('makeLength', 'auto')) ?? 'auto';
  let thumbImg = null;
  let showAll = false;
  const keyState = await claudeKeyState();
  const brandAccent = (await activeDna())?.prefs?.look?.accent || null;
  // A template (from the Templates screen) is a look too: tpl:<id>.
  const tplOf = (id) => (String(id || '').startsWith('tpl:') ? templateById(String(id).slice(4)) : null);
  const findLook = (id) => lookById(id) || mine.find((m) => m.id === id) || moreLooks().find((m) => m.id === id) || (tplOf(id) ? lookFromTemplate(tplOf(id), { brandAccent }) : null);
  if (templateById(q.template)) {
    lookId = `tpl:${q.template}`;
    await setMeta('makeLook', lookId);
  }
  if (!findLook(lookId)) lookId = 'talking-head';

  // 1. The video.
  const fileInput = h('input', { type: 'file', accept: 'video/*,.mp4,.mov,.m4v,.webm,.mkv', hidden: true, id: 'make-file' });
  const dropText = h('span', { class: 'make-drop-text' }, h('strong', null, 'Drop your video here'), h('span', { class: 'muted small' }, 'or tap to choose one. A phone video of you talking works best.'));
  const drop = h('button', { type: 'button', class: 'make-drop', id: 'make-drop' }, h('span', { class: 'make-drop-icon', 'aria-hidden': 'true' }, '＋'), dropText);
  const recBtn = h('button', { type: 'button', class: 'btn', id: 'make-record', disabled: !recordingSupported() }, 'Record one now');
  const importing = h('p', { class: 'small muted', 'aria-live': 'polite', id: 'make-importing' });
  const chosenBox = h('div', { class: 'make-chosen', id: 'make-chosen', hidden: true });
  const recent = h('div', { class: 'make-recent', id: 'make-recent' });
  const step1 = h('section', { class: 'panel make-step', id: 'make-step-video' },
    h('h2', { class: 'make-step-title' }, h('span', { class: 'make-num' }, '1'), 'Your video'),
    drop, chosenBox, h('div', { class: 'actions' }, recBtn), importing, recent, fileInput);

  // 2. The look.
  const suggestRow = h('div', { class: 'look-grid', id: 'make-suggested', role: 'radiogroup', 'aria-label': 'Suggested looks' });
  const mineRow = h('div', { class: 'look-grid', id: 'make-mine', role: 'radiogroup', 'aria-label': 'Copied from videos you like' });
  const allRow = h('div', { class: 'look-grid', id: 'make-all', role: 'radiogroup', 'aria-label': 'All looks', hidden: true });
  const allBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'make-all-btn' }, 'See all looks');
  const refInput = h('input', { type: 'file', accept: 'video/*,.mp4,.mov,.m4v,.webm,.mkv', hidden: true, id: 'make-ref-file' });
  const copyStatus = h('p', { class: 'small muted', 'aria-live': 'polite', id: 'make-copy-status' });
  const copyBtn = h('button', { type: 'button', class: 'make-copy', id: 'make-copy' },
    h('strong', null, 'Copy a video you like'),
    h('span', { class: 'small muted' }, 'Drop a TikTok or Reel you saved, or paste its link below. The app copies its format, pace, captions, graphics, zooms, transitions, colour, music, sound effects and feel. Free: it reads the video on this device.'));
  const linkInput = h('input', { type: 'url', id: 'make-copy-link', inputmode: 'url', autocomplete: 'off', placeholder: 'Or paste its TikTok, Instagram or Facebook link', 'aria-label': 'Link to the video you like' });
  const linkAdd = h('button', { type: 'button', class: 'btn btn-small', id: 'make-copy-link-go' }, 'Copy from link');
  const linkRow = h('div', { class: 'link-row make-copy-link' }, linkInput, linkAdd);
  // Make it yours: your brand on the copied look, and what you want different.
  const keepBrand = h('input', { type: 'checkbox', id: 'make-keep-brand' });
  const wishBox = h('input', { type: 'text', id: 'make-wish', maxlength: 200, placeholder: 'e.g. captions bigger, no music, warmer, more graphics', 'aria-label': 'What to change from the video you copy', autocomplete: 'off' });
  const copyMine = h('details', { class: 'make-more make-copy-mine', id: 'make-copy-mine' },
    h('summary', { class: 'small' }, 'Make the copy yours (optional)'),
    h('label', { class: 'small check-row' }, keepBrand, ' Keep my brand: my caption look, colour and @handle (from My style)'),
    h('p', { class: 'small muted' }, 'What to change, in your words (English or Tagalog):'), wishBox);
  const suggestNote = h('p', { class: 'small muted', id: 'make-suggest-note' });
  // The template you picked: what it does and what to say.
  const tplBox = h('div', { class: 'make-template', id: 'make-template', hidden: true });
  const tplLink = h('a', { class: 'make-copy make-templates-link', id: 'make-templates-link', href: '#templates' },
    h('strong', null, 'Templates for fitness, motivation and life advice'),
    h('span', { class: 'small muted' }, 'Myth vs fact, a workout in 4 moves, the hard truth, things I wish I knew… Each with a preview of its motion graphics.'));
  const step2 = h('section', { class: 'panel make-step', id: 'make-step-look' },
    h('h2', { class: 'make-step-title' }, h('span', { class: 'make-num' }, '2'), 'Pick a look'),
    tplBox, suggestNote, suggestRow,
    tplLink, copyBtn, linkRow, copyMine, refInput, copyStatus, mineRow,
    h('div', { class: 'actions' }, allBtn), allRow);

  // 3. Length and go.
  const lengthRow = h('div', { class: 'choice-row', role: 'radiogroup', 'aria-label': 'Length', id: 'make-length' });
  const endLine = h('input', { type: 'text', id: 'make-end', maxlength: 80, placeholder: 'e.g. Follow for part 2', 'aria-label': 'Ending line' });
  const goBtn = h('button', { type: 'button', class: 'btn btn-primary btn-big make-go', id: 'make-go' }, 'Edit my video');
  const goWhy = h('p', { class: 'small muted', id: 'make-go-why', 'aria-live': 'polite' });
  const step3 = h('section', { class: 'panel make-step', id: 'make-step-go' },
    h('h2', { class: 'make-step-title' }, h('span', { class: 'make-num' }, '3'), 'Edit it'),
    h('p', { class: 'small make-label' }, 'Length'), lengthRow,
    h('details', { class: 'make-more' }, h('summary', { class: 'small' }, 'Ending line (optional)'),
      h('p', { class: 'small muted' }, 'Shown at the end. Leave it empty for the look’s own.'), endLine),
    goBtn, goWhy,
    keyState === 'refused' ? h('p', { class: 'small muted', id: 'make-key-note' }, 'Your Claude key was refused, so the app edits on its own (everything works). ', h('a', { href: '#settings' }, 'Fix the key')) : null,
    h('p', { class: `small make-team${keyState === 'ok' ? ' is-on' : ''}`, id: 'make-team' }, keyState === 'ok'
      ? 'AI team on: the word checker, story editor, graphics designer and reviewer each work on this video.'
      : ['Free mode: the app edits it on this device, with no cost. Copy a video you like and it follows that video’s captions, graphics, zooms, transitions and music. ', h('a', { href: '#settings' }, keyState === 'refused' ? 'Fix the Claude key' : 'Add a Claude key'), ' (optional, paid) for the AI team to check words and design each video.']));

  // The run: progress, then your edit to watch, then the video.
  const progress = h('section', { class: 'panel make-progress', id: 'make-progress', 'aria-live': 'polite', hidden: true });
  const results = h('section', { class: 'make-results', id: 'make-results' });
  let watching = null;

  function lookCard(look) {
    const on = look.id === lookId;
    const card = h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: `look-card${on ? ' is-on' : ''}`, dataset: { look: look.id } },
      lookThumb(look, thumbImg),
      h('span', { class: 'look-name' }, look.name),
      h('span', { class: 'look-what small muted' }, look.what));
    card.addEventListener('click', async () => {
      lookId = look.id;
      await setMeta('makeLook', lookId);
      paintLooks();
      paintGo();
    });
    return card;
  }

  function paintTemplate() {
    const t = tplOf(lookId);
    tplBox.hidden = !t;
    if (!t) return tplBox.replaceChildren();
    tplBox.replaceChildren(
      h('p', { class: 'make-template-name' }, h('span', { 'aria-hidden': 'true' }, `${t.emoji} `), h('strong', null, `Template: ${t.name}`)),
      h('p', { class: 'small' }, t.what),
      h('details', { class: 'make-more', open: !chosen }, h('summary', { class: 'small' }, 'What to say'),
        h('ol', { class: 'tpl-script small' }, ...t.script.map((l) => h('li', null, l))),
        ...(t.tips || []).map((x) => h('p', { class: 'small muted' }, x))),
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn-small', href: `#templates?open=${encodeURIComponent(t.id)}`, id: 'make-template-preview' }, 'See its preview'),
        h('button', { type: 'button', class: 'btn btn-small', id: 'make-template-off', onclick: async () => {
          lookId = 'talking-head';
          await setMeta('makeLook', lookId);
          paintLooks();
          paintGo();
        } }, 'No template')));
  }

  async function paintLooks() {
    paintTemplate();
    await fonts;
    const analysis = chosen ? await get('analyses', chosen.id) : null;
    const tr = chosen ? await get('transcripts', chosen.id) : null;
    const fresh = chosen ? await get('assets', chosen.id) : null;
    const last = await getMeta('makeLook', null);
    const top = suggestLooks({ analysis, asset: fresh || chosen, text: tr?.text || '', last, mine });
    suggestNote.textContent = chosen
      ? analysis ? 'Suggested for this video, from what it is like. Tap one to use it.' : 'Suggested looks. They get better once the app has listened to your video.'
      : 'Each look is a whole edit: pace, captions, zooms, colour and music.';
    suggestRow.replaceChildren(...top.map(lookCard));
    mineRow.replaceChildren(...mine.map(lookCard));
    mineRow.hidden = !mine.length;
    const rest = [...LOOKS, ...moreLooks()].filter((l) => !top.some((t) => t.id === l.id));
    allRow.replaceChildren(...rest.map(lookCard));
    allRow.hidden = !showAll;
    allBtn.textContent = showAll ? 'Fewer looks' : `See all looks (${rest.length} more)`;
    // The chosen one is always visible.
    if (!top.some((t) => t.id === lookId) && !mine.some((m) => m.id === lookId) && !showAll) {
      const l = findLook(lookId);
      if (l) suggestRow.append(lookCard(l));
    }
  }

  async function paintChosen() {
    chosenBox.replaceChildren();
    if (!chosen) {
      chosenBox.hidden = true;
      drop.hidden = false;
      return;
    }
    drop.hidden = true;
    chosenBox.hidden = false;
    thumbImg = await frameBitmap(chosen);
    const pic = thumbImg ? h('img', { src: thumbImg.src, alt: '', class: 'make-chosen-pic' }) : h('span', { class: 'make-chosen-pic' });
    const status = h('span', { class: 'small muted', id: 'make-prep' });
    chosenBox.append(pic,
      h('span', { class: 'make-chosen-text' }, h('strong', null, chosen.title), h('span', { class: 'small muted' }, formatSeconds(chosen.durationSec)), status),
      h('button', { type: 'button', class: 'btn btn-small', id: 'make-change', onclick: () => {
        chosen = null;
        paintChosen();
        paintLooks();
        paintGo();
      } }, 'Change'));
    if (blackPicture(chosen)) chosenBox.after(blackPictureNotice([chosen], async (next) => {
      if (chosen?.id !== next.id) return;
      chosen = next;
      paintChosen();
      paintGo();
    }, { where: ' in this browser' }));
    // Listening and measuring start now, while you pick a look.
    if (!run.active && !blackPicture(chosen)) prepareAhead(chosen);
    paintPrep();
  }

  // While you choose: what the app has done with your video so far.
  async function paintPrep() {
    const el = view.querySelector('#make-prep');
    if (!el || !chosen) return;
    const p = preparingState(chosen.id);
    const heard = await get('transcripts', chosen.id);
    el.textContent = heard ? ' · listened to ✓' : p ? ` · ${p}` : '';
  }

  function paintRecent() {
    const list = recordings.filter((a) => a.id !== chosen?.id).slice(0, 6);
    recent.replaceChildren();
    if (!list.length) return;
    recent.append(h('p', { class: 'small muted' }, 'Or one you added before:'),
      h('div', { class: 'make-recent-row' }, ...list.map((a) => {
        const b = h('button', { type: 'button', class: 'make-recent-item', dataset: { asset: a.id }, title: a.title },
          h('span', { class: 'make-recent-pic' }), h('span', { class: 'small' }, a.title), h('span', { class: 'small muted' }, formatSeconds(a.durationSec)));
        frameBitmap(a).then((img) => img && b.querySelector('.make-recent-pic').replaceWith(h('img', { src: img.src, alt: '', class: 'make-recent-pic' })));
        b.addEventListener('click', async () => {
          chosen = a;
          await paintChosen();
          paintRecent();
          paintLooks();
          paintGo();
        });
        return b;
      })));
  }

  function paintLength() {
    lengthRow.replaceChildren(...LENGTHS.map(([v, label]) => {
      const on = String(v) === String(lengthSel);
      return h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: `choice${on ? ' is-on' : ''}`, dataset: { length: v }, onclick: async () => {
        lengthSel = v;
        await setMeta('makeLength', v);
        paintLength();
        paintGo();
      } }, label);
    }));
  }

  // The button says what it will do, or why it can't yet.
  function paintGo() {
    const look = findLook(lookId);
    const why = run.active ? 'Working on your video…' : !chosen ? 'Add your video first (step 1).' : blackPicture(chosen) ? 'The video is being converted so it plays here. It unlocks by itself.' : '';
    goBtn.disabled = !!why;
    goWhy.textContent = why || `${look?.name || 'Talking head'} look, ${lengthSel === 'auto' ? `about ${Math.min(look?.lengthSec || 30, Math.round(chosen.durationSec))} s` : `${lengthSel} s`}. You watch it before the video is made.`;
  }

  async function addVideo(files, how) {
    const f = [...(files || [])].find(isVideoFile) || files?.[0];
    if (!f) return;
    importing.textContent = how === 'record' ? 'Saving your take…' : 'Adding your video…';
    drop.disabled = recBtn.disabled = true;
    try {
      let why = null;
      const [a] = await importFiles([f], 'source', (x, err) => { if (err) why = err; }, (file, pct, m) => (importing.textContent = `${m || 'Adding'} (${Math.round(pct)}%)`));
      // Say why, so a video never just disappears.
      if (!a) throw new Error(`That video could not be added${why?.message ? `: ${why.message}` : '.'} Try another file, or record one here.`);
      chosen = a;
      recordings.unshift(a);
      importing.textContent = '';
      await paintChosen();
      paintRecent();
      paintLooks();
      paintGo();
      step2.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      importing.textContent = e.message;
      toast(e.message, 'error', 6000);
    } finally {
      drop.disabled = false;
      recBtn.disabled = !recordingSupported();
    }
  }

  // Copy a video you like: measure it, read its colour, save it as a look of yours.
  // files: the video dropped in; or added: a reference already added (recorded from a link).
  async function copyVideo(files, added = null) {
    const f = added ? null : [...(files || [])].find(isVideoFile) || files?.[0];
    if (!f && !added) return;
    copyBtn.disabled = true;
    try {
      copyStatus.textContent = 'Adding the video you like…';
      const [ref] = added ? [added] : await importFiles([f], 'reference', null, (file, pct, m) => (copyStatus.textContent = `${m || 'Adding'} (${Math.round(pct)}%)`));
      if (!ref) throw new Error('That video could not be added.');
      copyStatus.textContent = 'Measuring its cuts, pace and sound…';
      const analysis = (await get('analyses', ref.id)) || (await analyzeAsset(ref, (p, m) => (copyStatus.textContent = `${m} (${Math.round(p)}%)`)));
      copyStatus.textContent = 'Reading its colour…';
      const colour = await colourOf(analysis);
      let style = styleFromReference(analysis, { from: ref.title, colour });
      // With your Claude key, the reference watcher looks at it too: its captions, headline,
      // graphics, zooms and colour, not only its pace.
      let watched = '';
      let spec = null;
      if (await hasClaudeKey()) {
        try {
          const times = referenceTimes(ref.durationSec, analysis);
          copyStatus.textContent = `The reference watcher is looking at ${times.length} frames of it…`;
          const frames = await grabFramesAt(ref, times, 512);
          spec = await watchReference(ref, analysis, frames);
        } catch (e) {
          watched = ` (The reference watcher didn’t look at it: ${e.message}. The app read it itself.)`;
        }
      }
      // Free, on this device: the app reads its captions, graphics, zooms, transitions, colour,
      // music and feel itself.
      if (!spec) {
        try {
          const { readReferenceOnDevice } = await import('../ref-reader.js');
          spec = await readReferenceOnDevice(ref, analysis, { onStep: (m) => (copyStatus.textContent = m) });
          // Kept with the reference, so the Reference Lab shows the same reading with its proof.
          const { LOOK_V } = await import('./ref-look-ui.js');
          await put('analyses', { ...((await get('analyses', ref.id)) || analysis), look: { ...spec, readAt: Date.now() }, lookV: LOOK_V }).catch(() => {});
        } catch (e) {
          watched += ` (The app couldn’t read its look: ${e.message}. Copied from its pace only.)`;
        }
      }
      if (spec) {
        style = styleFromSpec(style, spec);
        // One of the designer looks (Designer edits): copied whole, not rebuilt from parts.
        style = onDesigner(style, designerFor(analysis, spec));
        if (keepBrand.checked) style = keepMyBrand(style, (await activeDna())?.prefs?.look || null);
        const wish = wishBox.value.trim();
        if (wish) {
          const w = applyWish(style, wish);
          style = w.style;
          if (w.did.length) watched += ` Your changes: ${w.did.join(', ')}.`;
        }
        if (spec.cannotCopy?.length) watched += ` Not in the app yet, so film or add it yourself: ${spec.cannotCopy.slice(0, 3).join('; ')}.`;
      }
      const list = await myStyles();
      await saveMyStyles([...list.filter((x) => x.name !== style.name), style], `My style: ${style.name}`);
      mine = (await myStyles()).map(lookFromCopied);
      lookId = `mine:${style.id}`;
      await setMeta('makeLook', lookId);
      copyStatus.textContent = `Copied: ${style.what}${watched}`;
      toast(`“${style.name}” is ready: your video will be edited like it.`, 'ok', 6000);
      paintLooks();
      paintGo();
    } catch (e) {
      copyStatus.textContent = `Couldn’t copy that video: ${e.message}`;
      toast(copyStatus.textContent, 'error', 7000);
    } finally {
      copyBtn.disabled = false;
    }
  }

  async function go() {
    if (!chosen || run.active) return;
    const look = findLook(lookId) || lookById('talking-head');
    const lengthSec = lengthSel === 'auto' ? look.lengthSec : Number(lengthSel);
    results.replaceChildren();
    delete results.dataset.draft;
    // The long list of looks folds away (the one you picked stays shown) so the edit is next.
    if (showAll) {
      showAll = false;
      paintLooks();
    }
    startQuick(chosen, {
      formatId: look.formatId,
      lengthSec,
      brief: '',
      action: endLine.value.trim() || look.action || '',
      useClaude: await hasClaudeKey(),
      sound: look.sound === 'auto' ? null : look.sound,
      shorts: 1,
      styleId: look.style ? null : look.styleId,
      style: look.style || null,
      look: look.look || null,
      template: look.template || null,
      watchFirst: true,
    });
    progress.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  async function paintRun() {
    paintGo();
    if (!run.active && !run.posts.length && !run.error && !run.draft) {
      progress.hidden = true;
      return;
    }
    progress.hidden = false;
    const stage = STAGES.map(([id, label, ids]) => {
      const st = ids.map((x) => run.steps.get(x) || { state: 'waiting' });
      const state = st.every((s) => s.state === 'done' || s.state === 'skipped') ? 'done' : st.some((s) => s.state === 'running') ? 'running' : st.some((s) => s.state === 'done') ? 'running' : 'waiting';
      const now = st.find((s) => s.state === 'running');
      return { id, label, state, message: now?.message || '', fraction: now?.fraction || 0 };
    });
    const drafted = !!run.draft && !run.active;
    const parts = drafted ? 3 : 4;
    const done = stage.slice(0, parts).filter((s) => s.state === 'done').length;
    const running = stage.slice(0, parts).find((s) => s.state === 'running');
    const pct = Math.round(((done + (running ? Math.min(0.95, running.fraction || 0.3) : 0)) / parts) * 100);
    progress.replaceChildren(...[
      h('h2', { class: 'make-step-title' }, run.active ? 'Editing your video' : run.error ? 'That didn’t work' : drafted ? 'Your edit is ready' : 'Your video is ready'),
      h('div', { class: 'make-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': run.error ? 0 : run.active ? pct : 100 }, h('span', { style: `width:${run.error ? 0 : run.active ? pct : 100}%` })),
      h('p', { class: 'small muted mono', id: 'make-clock' }, `${run.active ? 'Working' : 'Took'} ${clock((run.active ? Date.now() : run.endedAt || Date.now()) - run.startedAt)}${run.active ? ' · you can leave this screen, keep the app open' : ''}`),
      h('ol', { class: 'make-stages' }, ...stage.slice(0, run.draft || run.active ? 4 : 4).map((s) => h('li', { class: `make-stage is-${s.state}`, dataset: { stage: s.id } },
        h('span', { class: 'make-stage-dot', 'aria-hidden': 'true' }, s.state === 'done' ? '✓' : ''),
        h('span', null, h('strong', null, s.label), s.state === 'running' && s.message ? h('span', { class: 'small muted' }, ` · ${s.message}`) : null)))),
      run.error ? h('div', { class: 'make-error' },
        h('p', { class: 'error-text' }, run.error.message),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: go }, 'Try again'),
          run.error.projectId ? h('button', { type: 'button', class: 'btn', onclick: () => state.openProject(run.error.projectId, 'timeline') }, 'Open the edit') : null)) : null,
    ].filter(Boolean));

    // Your edit, to watch before the video is made.
    if (drafted && !run.error && results.dataset.draft !== run.draft.projectId) {
      results.dataset.draft = run.draft.projectId;
      watching?.destroy();
      results.replaceChildren();
      const proj = await get('projects', run.draft.projectId);
      if (proj?.quickDraft) {
        watching = await watchPanel(proj.id);
        results.append(watching.el,
          h('div', { class: 'actions make-after' },
            h('button', { type: 'button', class: 'btn', id: 'make-another-look', onclick: () => {
              watching?.destroy();
              watching = null;
              results.replaceChildren();
              delete results.dataset.draft;
              run.draft = null;
              progress.hidden = true;
              step2.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
              toast('Pick another look, then tap Edit my video. It is faster the second time.', 'ok', 5000);
            } }, 'Try another look')),
          h('details', { class: 'make-what' }, h('summary', { class: 'small' }, 'What the edit did'), editDoneCard({ id: proj.id, projectId: proj.id, edit: run.draft.edit || proj.quickDraft.edit })));
        results.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
    }
    if (run.active && results.dataset.draft) {
      watching?.destroy();
      watching = null;
      delete results.dataset.draft;
      results.replaceChildren();
    }
    // The finished video.
    if (!run.active && run.posts.length && !results.querySelector('.post-card, [data-post]')) {
      watching?.destroy();
      watching = null;
      delete results.dataset.draft;
      results.replaceChildren(h('h2', { class: 'make-step-title' }, 'Your video'));
      for (const post of run.posts) {
        const fresh = await get('posts', post.id);
        if (fresh) results.append(await postCard(fresh, { onChange: () => state.go('today') }));
      }
      results.append(h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-primary', id: 'make-new', onclick: () => {
          run.posts = [];
          run.error = null;
          results.replaceChildren();
          chosen = null;
          paintChosen();
          paintRecent();
          paintLooks();
          paintRun();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } }, 'Make another video'),
        h('button', { type: 'button', class: 'btn', onclick: () => state.go('today') }, 'All my videos')));
      results.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }

  // Wiring.
  drop.addEventListener('click', async () => addVideo(await pickFiles({ accept: 'video/*', multiple: false }), 'file'));
  copyBtn.addEventListener('click', async () => copyVideo(await pickFiles({ accept: 'video/*', multiple: false })));
  // Or its link: recorded from the platform's player as it plays, then copied the same way.
  async function copyLink() {
    const raw = linkInput.value.trim();
    if (!raw) {
      linkInput.focus();
      toast('Paste a link first. In the app, tap Share → Copy link.', 'error');
      return;
    }
    linkAdd.disabled = true;
    try {
      const { addLinkReference } = await import('../links.js');
      const { recordFromPlayer, saveRecording } = await import('./link-record.js');
      const link = await addLinkReference(raw);
      linkInput.value = '';
      const r = await recordFromPlayer(link);
      if (r?.file) {
        copyStatus.textContent = r.picked ? 'Adding the video…' : 'Adding the recording…';
        const v = await saveRecording(link, r, (_f, pct, m) => (copyStatus.textContent = `${m || 'Adding the recording'} (${Math.round(pct)}%)`));
        if (v) await copyVideo(null, v);
        if (v && !r.sound) copyStatus.textContent += r.silent ? ' (No sound reached the recording: is this tab muted? Its music and sound effects weren’t copied; unmute the tab and record it again to copy them.)' : ' (Recorded without sound, so its music and sound effects weren’t copied.)';
      } else if (r?.tap) {
        const { openTapper } = await import('./tapper.js');
        const a = await openTapper(link);
        if (a) {
          const style = styleFromReference(a, { from: link.title });
          const list = await myStyles();
          await saveMyStyles([...list.filter((x) => x.name !== style.name), style], `My style: ${style.name}`);
          mine = (await myStyles()).map(lookFromCopied);
          lookId = `mine:${style.id}`;
          await setMeta('makeLook', lookId);
          copyStatus.textContent = `Copied its pace from your taps: ${style.what} Record it, or drop the saved video, to copy its captions, graphics and sound too.`;
          paintLooks();
          paintGo();
        }
      }
    } catch (e) {
      copyStatus.textContent = `Couldn’t copy that link: ${e.message}`;
      toast(copyStatus.textContent, 'error', 7000);
    } finally {
      linkAdd.disabled = false;
    }
  }
  linkAdd.addEventListener('click', copyLink);
  linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      copyLink();
    }
  });
  recBtn.addEventListener('click', async () => addVideo([await openRecorder({ title: tplOf(lookId)?.name || 'My video', script: templateScript(tplOf(lookId)) })].filter(Boolean), 'record'));
  for (const [zone, fn] of [[step1, addVideo], [copyBtn, copyVideo]]) {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.add('is-over');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('is-over');
      fn([...(e.dataTransfer?.files || [])], 'drop');
    });
  }
  allBtn.addEventListener('click', () => {
    showAll = !showAll;
    paintLooks();
  });
  goBtn.addEventListener('click', go);

  view.append(
    h('header', { class: 'page-head make-head' }, h('div', null,
      h('h1', { class: 'make-title' }, 'Make a video'),
      h('p', { class: 'muted' }, 'Drop your video, pick a look, and the app edits it for you: cuts, captions, zooms, colour and music.'))),
    step1, step2, step3, progress, results);
  await paintChosen();
  paintRecent();
  paintLength();
  paintGo();
  paintLooks();
  paintRun();
  const listener = () => paintRun();
  run.listeners.add(listener);
  const tick = setInterval(() => {
    const c = view.querySelector('#make-clock');
    if (c && run.active) c.textContent = `Working ${clock(Date.now() - run.startedAt)} · you can leave this screen, keep the app open`;
    if (chosen && !run.active) paintPrep();
  }, 1000);
  // Once the app has listened and measured, the suggestions can follow what the video is like.
  let suggestedFor = null;
  const resuggest = setInterval(async () => {
    if (!chosen || suggestedFor === chosen.id) return;
    if (await get('analyses', chosen.id)) {
      suggestedFor = chosen.id;
      thumbImg ||= await frameBitmap(chosen);
      paintLooks();
    }
  }, 2000);
  return () => {
    run.listeners.delete(listener);
    clearInterval(tick);
    clearInterval(resuggest);
    watching?.destroy();
  };
}

// The colour of a measured video, from its sample frames (for a copied style).
async function colourOf(analysis) {
  const frames = (analysis.evidence || []).slice(0, 8);
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = 48;
  const g = c.getContext('2d', { willReadFrequently: true });
  const chunks = [];
  for (const f of frames) {
    const url = await frameUrl(f.frameId).catch(() => null);
    if (!url) continue;
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
      g.drawImage(img, 0, 0, 48, 48);
      chunks.push(g.getImageData(0, 0, 48, 48).data);
    } catch {}
  }
  if (!chunks.length) return null;
  const all = new Uint8ClampedArray(chunks.reduce((n, d) => n + d.length, 0));
  let o = 0;
  for (const d of chunks) {
    all.set(d, o);
    o += d.length;
  }
  return colourFromPixels(all);
}
