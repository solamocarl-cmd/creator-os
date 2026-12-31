// The editing style library on screen: in the Reference Lab (browse the 21 styles, make one
// your style for new videos, use one on a video, see which styles a measured reference is
// closest to) and in the editor (pick the video's style; the editor's notes follow it).

import { h, toast, select } from '../ui.js';
import { activeDna, saveDnaVersion, listProjects, saveProject, listAssets } from '../store.js';
import { state } from '../state.js';
import { EDIT_STYLES, STYLE_GROUPS, MINE, styleById, styleOf, styleDoes, styleLook, matchStyles, styleFromReference, colourFromPixels, designerFor, onDesigner } from '../edit-styles.js';
import { CAPTION_STYLES } from '../look.js';
import { frameUrl, blobUrl } from '../db.js';
import { TemplatePreview } from '../template-preview.js';
import { stylePreviewSpec } from '../style-preview.js';

// The previews playing in the library on screen (one library at a time).
let livePreviews = new Map();
let liveSeen = null;
import { styleFromSpec } from '../team.js';

// Your own styles (copied from references), kept in your Editing DNA.
export async function myStyles() {
  return (await activeDna())?.prefs?.myStyles || [];
}
export async function saveMyStyles(list, reason) {
  const cur = await activeDna();
  await saveDnaVersion({ ...cur.prefs, myStyles: list }, reason);
}

async function myStyle() {
  return (await activeDna())?.prefs?.look?.editStyle || null;
}

async function makeMyStyle(style) {
  const cur = await activeDna();
  const look = { ...(cur.prefs.look || {}) };
  if (style) Object.assign(look, styleLook(style, look));
  else {
    delete look.editStyle;
    delete look.customStyle;
  }
  await saveDnaVersion({ ...cur.prefs, look }, style ? `My editing style: ${style.name}` : 'No editing style');
}

/** The library panel. Returns the section; it repaints itself when you pick. */
export async function styleLibraryPanel() {
  let group = 'ref';
  let mine = await myStyle();
  let own = await myStyles();
  if (own.length) group = MINE[0];
  const projects = (await listProjects({ includeArchived: false })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const head = h('p', { class: 'small', id: 'style-mine', 'aria-live': 'polite' });
  // Each style plays a short sample in its look and pace: over a stand-in, or one of your videos.
  for (const pv of livePreviews.values()) pv.destroy();
  liveSeen?.disconnect();
  livePreviews = new Map();
  const previews = livePreviews;
  const brandLook = (await activeDna())?.prefs?.look || {};
  const videos = (await listAssets()).filter((a) => a.kind === 'video' && a.blobId && a.role === 'source').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 8);
  let bgUrl = null;
  const bgSel = h('select', { id: 'style-bg', 'aria-label': 'Play the style previews on' },
    h('option', { value: '' }, 'A stand-in (you talking)'),
    ...videos.map((v) => h('option', { value: v.id }, `My video: ${v.title}`)));
  bgSel.disabled = !videos.length;
  bgSel.addEventListener('change', async () => {
    const v = videos.find((x) => x.id === bgSel.value);
    bgUrl = v ? await blobUrl(v.blobId) : null;
    for (const pv of previews.values()) pv.useVideo(bgUrl);
  });
  // Only the previews you can see play.
  const seen = (liveSeen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const pv = previews.get(e.target.dataset.style);
      if (!pv || pv.held) continue;
      if (e.isIntersecting && e.intersectionRatio > 0.5) pv.play();
      else pv.pause();
    }
  }, { threshold: [0, 0.5, 0.9] }));
  const tabs = h('div', { class: 'style-tabs', role: 'tablist' });
  const grid = h('div', { class: 'style-grid', id: 'style-grid' });

  function paintHead() {
    const s = styleById(mine, own);
    head.replaceChildren(...(s
      ? ['Your style for new videos: ', h('strong', null, s.name), ' ', h('button', { type: 'button', class: 'linkish', id: 'style-clear', onclick: () => pick(null) }, 'Clear')]
      : ['No style picked: the editor’s notes use the usual pace. Pick one below and every new video starts in it.']));
  }
  function paintTabs() {
    tabs.replaceChildren(...[...(own.length ? [MINE] : []), ...STYLE_GROUPS].map(([id, label]) => h('button', {
      type: 'button', role: 'tab', class: `area-chip style-tab${group === id ? ' on' : ''}`, 'aria-selected': String(group === id), dataset: { group: id },
      onclick: () => {
        group = id;
        paintTabs();
        paintGrid();
      },
    }, label)));
  }
  function paintGrid() {
    for (const pv of previews.values()) pv.destroy();
    previews.clear();
    grid.replaceChildren(...(group === MINE[0] ? own : EDIT_STYLES.filter((s) => s.group === group)).map(card));
  }
  function card(s) {
    const on = mine === s.id;
    const use = h('select', { class: 'style-use', 'aria-label': `Use ${s.name} on a video` },
      h('option', { value: '' }, projects.length ? 'Use on a video…' : 'No videos yet'),
      ...projects.slice(0, 30).map((p) => h('option', { value: p.id }, p.title)));
    use.disabled = !projects.length;
    use.addEventListener('change', async () => {
      const p = projects.find((x) => x.id === use.value);
      use.value = '';
      if (!p) return;
      p.look = { ...(p.look || {}), ...styleLook(s, p.look) };
      await saveProject(p);
      toast(`“${p.title}” is now in the ${s.name} style. Open it: the editor’s notes show what to change, and “Apply the style” does it.`, 'ok', 8000, { label: 'Open the timeline', run: () => state.openProject(p.id, 'timeline') });
    });
    const canvas = h('canvas', { class: 'tpl-canvas', width: 270, height: 480 });
    let pv = null;
    try {
      pv = new TemplatePreview(canvas, null, { spec: stylePreviewSpec(s, { brandLook }) });
      if (bgUrl) pv.useVideo(bgUrl);
      previews.set(s.id, pv);
    } catch (e) {
      console.warn('style preview', s.id, e);
    }
    // Tap to pause or play it.
    const screen = h('button', { type: 'button', class: 'tpl-screen style-screen', 'aria-label': `Preview of ${s.name}: tap to pause or play`, onclick: () => {
      if (!pv) return;
      if (pv.playing) {
        pv.pause();
        pv.held = true;
      } else {
        pv.held = false;
        pv.play();
      }
      screen.classList.toggle('paused', !pv.playing);
    } }, canvas, h('span', { class: 'tpl-play', 'aria-hidden': 'true' }, '⏯'));
    const el = h('article', { class: `style-card${on ? ' on' : ''}`, dataset: { style: s.id } },
      screen,
      h('h3', null, s.name),
      h('p', { class: 'small' }, s.what),
      h('p', { class: 'small style-sub' }, 'The app does'),
      h('ul', { class: 'small style-does' }, ...styleDoes(s).map((t) => h('li', null, t))),
      h('p', { class: 'small style-sub' }, 'Yours to do'),
      h('ul', { class: 'small muted style-yours' }, ...s.yours.map((t) => h('li', null, t))),
      h('div', { class: 'style-actions' },
        h('button', { type: 'button', class: `btn btn-small${on ? ' btn-primary' : ''}`, 'aria-pressed': String(on), dataset: { pick: s.id }, onclick: () => pick(on ? null : s) }, on ? 'My style ✓' : 'Make it my style'),
        use,
        s.mine ? h('button', { type: 'button', class: 'btn btn-small btn-ghost', dataset: { remove: s.id }, onclick: () => removeOwn(s) }, 'Delete') : null));
    seen.observe(el);
    return el;
  }
  async function removeOwn(s) {
    own = own.filter((x) => x.id !== s.id);
    await saveMyStyles(own, `Deleted my style ${s.name}`);
    if (mine === s.id) await pick(null);
    if (!own.length) group = 'ref';
    paintTabs();
    paintGrid();
    toast(`Deleted “${s.name}”. Videos already in it keep it.`, 'ok', 4000);
  }
  async function pick(s) {
    await makeMyStyle(s);
    mine = s?.id || null;
    paintHead();
    paintGrid();
    toast(s ? `${s.name} is your style: new videos start in it, and the editor’s notes judge by its pace.` : 'No editing style: the usual pace again.', 'ok', 5000);
  }
  paintHead();
  paintTabs();
  paintGrid();
  return h('section', { class: 'panel', id: 'style-library' },
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, 'Editing style library')),
    h('p', { class: 'muted small' }, 'Your own styles (copied from a reference above) and 21 styles short videos are edited in. Each one says what the app does for it (the pace, the pause cuts, the punch-ins, the captions, the colour, the music) and, plainly, what it can’t do, so you know what to film or add yourself. Measure a reference above and the app tells you which styles it is closest to.'),
    head, h('label', { class: 'small tpl-bg-label' }, 'Play the previews on ', bgSel), tabs, grid);
}

/** For a measured reference: the three closest styles, with a button to make one yours. */
export function styleMatchBlock(analysis, look = null) {
  const top = matchStyles(analysis, look).slice(0, 3);
  if (!top.length) return null;
  const note = h('p', { class: 'small muted', 'aria-live': 'polite' });
  return h('div', { class: 'style-match', id: 'style-match' },
    h('h3', { class: 'chart-title' }, look ? 'Closest editing styles, by its pace and its look' : 'Closest editing styles, by its pace'),
    h('p', { class: 'small muted' }, top[0].why),
    h('ol', { class: 'style-match-list' }, ...top.map(({ style, score }) => h('li', { dataset: { style: style.id } },
      h('strong', null, style.name), h('span', { class: 'small muted' }, ` ${score}% match · ${style.what}`), ' ',
      h('button', { type: 'button', class: 'btn btn-small', onclick: async () => {
        await makeMyStyle(style);
        note.textContent = `${style.name} is your style for new videos.`;
        document.querySelector('#style-library')?.replaceWith(await styleLibraryPanel());
      } }, 'Make it my style')))),
    note);
}

/**
 * Copy a measured reference into your own style: its pace, pauses, captions and sound, its
 * colour (from its frames), with your name, colour, caption face and handle. Saved in your
 * Editing DNA; shows in the library and the editor.
 */
export function copyStyleBlock(ref, analysis) {
  if (!(analysis?.avgShotSec > 0)) return null;
  const dnaLook = {};
  const name = h('input', { type: 'text', id: 'copy-name', maxlength: 40, value: `Like ${String(ref.title || 'my reference').slice(0, 30)}`, 'aria-label': 'Name of your style' });
  const accent = h('input', { type: 'color', id: 'copy-accent', value: '#FFD21F', 'aria-label': 'Your colour' });
  const face = select([['', 'As the reference (picked for its pace)'], ...CAPTION_STYLES], '', { id: 'copy-face', 'aria-label': 'Caption face' });
  const handle = h('input', { type: 'text', id: 'copy-handle', placeholder: '@yourname', 'aria-label': 'Your handle' });
  const asMine = h('input', { type: 'checkbox', id: 'copy-default', checked: true });
  const preview = h('ul', { class: 'small style-does', id: 'copy-preview' });
  const status = h('p', { class: 'small muted', id: 'copy-status', 'aria-live': 'polite' });
  let colour = null;
  let accentTouched = false;
  accent.addEventListener('input', () => {
    accentTouched = true;
    paint();
  });
  // With the reference's look read (ref-look-ui.js), its captions, graphics, zooms,
  // transitions, music and feel come too; your colour, caption face and handle stay yours.
  const build = () => {
    const opts = { name: name.value, accent: accentTouched ? accent.value : colour?.accent || accent.value, captionStyle: face.value || undefined, handle: handle.value, colour, from: ref.title };
    let s = styleFromReference(analysis, opts);
    if (analysis.look) {
      s = styleFromSpec(s, analysis.look);
      // One of the designer looks: copied whole (your face, if you pick one, still wins).
      s = onDesigner(s, designerFor(analysis, analysis.look));
      s.name = opts.name || s.name;
      if (face.value) s.recipe.look.captionStyle = face.value;
      if (accentTouched) s.recipe.look.accent = accent.value;
      if (handle.value) s.recipe.look.handle = handle.value.replace(/^@/, '');
    }
    return s;
  };
  function paint() {
    try {
      const s = build();
      if (!accentTouched && /^#[0-9a-f]{6}$/i.test(s.recipe.look.accent || '')) accent.value = s.recipe.look.accent.toLowerCase();
      preview.replaceChildren(...styleDoes(s).map((t) => h('li', null, t)), h('li', null, `Colour ${s.recipe.look.accent || 'yours'}${s.recipe.look.handle ? ` · @${s.recipe.look.handle}` : ''}`),
        analysis.look ? h('li', { id: 'copy-look' }, `Its look: ${analysis.look.summary}`) : h('li', { class: 'muted' }, 'Its look is still being read (above); until then only its pace is copied.'));
    } catch (e) {
      preview.replaceChildren(h('li', null, e.message));
    }
  }
  for (const el of [name, handle]) el.addEventListener('input', paint);
  face.addEventListener('change', paint);
  // The reference's colour, from its evidence frames.
  (async () => {
    const dna = await activeDna();
    Object.assign(dnaLook, dna?.prefs?.look || {});
    if (dnaLook.handle && !handle.value) handle.value = dnaLook.handle;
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
      } catch {
        /* a frame that won't decode is skipped */
      }
    }
    if (chunks.length) {
      const all = new Uint8ClampedArray(chunks.reduce((n, d) => n + d.length, 0));
      let o = 0;
      for (const d of chunks) {
        all.set(d, o);
        o += d.length;
      }
      colour = colourFromPixels(all);
      if (colour.accent && !accentTouched) accent.value = colour.accent.toLowerCase();
      status.textContent = `Colour read from ${chunks.length} frame${chunks.length === 1 ? '' : 's'} of the reference${colour.accent ? `; its strong colour is ${colour.accent}` : ''}.`;
    }
    paint();
  })();
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-small', id: 'copy-save', onclick: async () => {
    save.disabled = true;
    try {
      const s = build();
      const list = await myStyles();
      await saveMyStyles([...list.filter((x) => x.name !== s.name), s], `My style: ${s.name}`);
      if (asMine.checked) await makeMyStyle(s);
      status.textContent = `Saved “${s.name}”.${asMine.checked ? ' New videos start in it.' : ''} Find it under My styles in the library below and in the editor’s Editing style.`;
      toast(`Saved your style “${s.name}”.`, 'ok', 5000);
      document.querySelector('#style-library')?.replaceWith(await styleLibraryPanel());
    } catch (e) {
      status.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  } }, 'Save as my style');
  paint();
  const el = h('details', { class: 'copy-style', id: 'copy-style' },
    h('summary', null, h('strong', null, 'Copy this edit as my style')),
    h('p', { class: 'small muted' }, 'Turns this reference into a style of your own: how it is cut (its pace and pauses) and how it looks and sounds (its captions, headline, graphics, zooms, transitions, colour, music and sound effects, as read above), with your colour, caption face and handle if you set them.'),
    h('div', { class: 'copy-form' },
      h('label', { class: 'small', for: 'copy-name' }, 'Name'), name,
      h('label', { class: 'small', for: 'copy-accent' }, 'Your colour'), accent,
      h('label', { class: 'small', for: 'copy-face' }, 'Captions'), face,
      h('label', { class: 'small', for: 'copy-handle' }, 'Handle'), handle),
    h('p', { class: 'small style-sub' }, 'Your style will'), preview,
    h('label', { class: 'check small' }, asMine, ' Start every new video in it'),
    h('div', { class: 'row-actions' }, save), status);
  el.refresh = paint;
  return el;
}

/**
 * The editor's style picker, above the notes. ctx: { project, setStyle(id|null) → Promise,
 * applyStyle() → Promise, report() → review report }.
 */
export function styleChooser(ctx) {
  const sel = h('select', { id: 'edit-style', 'aria-label': 'Editing style' });
  // Yours (from the DNA, and the one this video is in, even if you deleted it since), then the library.
  const own = () => {
    const list = [...(ctx.myStyles?.() || [])];
    const cur = ctx.project.look?.customStyle;
    if (cur && !list.some((s) => s.id === cur.id)) list.unshift(cur);
    return list;
  };
  function options() {
    const mine = own();
    sel.replaceChildren(h('option', { value: '' }, 'No style (the usual pace)'),
      ...(mine.length ? [h('optgroup', { label: MINE[1] }, ...mine.map((s) => h('option', { value: s.id }, s.name)))] : []),
      ...STYLE_GROUPS.map(([g, label]) => h('optgroup', { label }, ...EDIT_STYLES.filter((s) => s.group === g).map((s) => h('option', { value: s.id }, s.name)))));
  }
  options();
  const find = (id) => styleById(id, own());
  const what = h('p', { class: 'small muted', id: 'edit-style-what' });
  const applyBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'edit-style-apply', onclick: () => ctx.applyStyle() }, 'Apply the style');
  sel.addEventListener('change', () => ctx.setStyle(sel.value || null));
  function paint() {
    options();
    const s = styleOf(ctx.project.look);
    sel.value = s?.id || '';
    what.textContent = s ? `${styleDoes(s).join(' · ')}. Yours to do: ${s.yours[0]}` : 'Pick a style: its captions and colour come at once, the notes judge the edit by its pace, and “Apply the style” cuts and punches in to match.';
    const n = ctx.report()?.style?.fixes?.length || 0;
    applyBtn.hidden = !s || !n;
    applyBtn.textContent = `Apply the style (${n} change${n === 1 ? '' : 's'})`;
  }
  const el = h('div', { class: 'edit-style-row' },
    h('label', { class: 'small', for: 'edit-style' }, 'Editing style'), sel, applyBtn, what);
  return { el, paint, find };
}
