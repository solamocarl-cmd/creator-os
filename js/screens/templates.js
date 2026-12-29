// Templates on screen: the formats that work for fitness, motivation and life advice, each with
// a preview that plays its motion graphics. Use one with a video you have, record one from its
// script, or put it on a video you already made.

import { h, toast } from '../ui.js';
import { activeDna, listAssets, listProjects, getTimeline, saveTimeline, saveTimelineVersion, saveProject, get } from '../store.js';
import { blobUrl } from '../db.js';
import { state } from '../state.js';
import { TEMPLATES, NICHES, templateById, templateLook, templateScript, applyTemplate } from '../templates.js';
import { TemplatePreview } from '../template-preview.js';
import { addonById } from '../addons.js';
import { iconById } from '../icons.js';
import { styleById, styleLook } from '../edit-styles.js';
import { openRecorder, recordingSupported } from './recorder.js';
import { importFiles } from './footage.js';

/** The motion graphics a template has, in a few words each. */
export function motionList(t) {
  const out = [];
  if (t.look.titleLook === 'headline') out.push('Headline hook');
  if (t.start) out.push(addonById(t.start)?.label);
  const chips = [...new Set([t.chip, ...(t.markers || []).map((m) => m.chip)].filter(Boolean))];
  if (chips.length || t.sample.beats.some((b) => b.chip)) out.push(chips.length ? `${chips.join(' / ')} cards` : 'Chapter cards');
  const per = [...new Set([t.point, ...(t.markers || []).map((m) => m.addon)].filter(Boolean))];
  for (const a of per) out.push(addonById(a)?.label);
  if (t.sample.beats.some((b) => b.big)) out.push('Big words');
  for (const b of t.sample.beats) if (b.icon) out.push(`${iconById(b.icon)?.name || 'Icon'} icon`);
  out.push(`${{ fitness: 'Fitness', motivation: 'Motivation', advice: 'Life advice', bold: 'Bold', word: 'One word' }[t.look.captionStyle] || 'Animated'} captions`);
  if (t.look.progressBar) out.push('Progress bar');
  if (t.end) out.push(addonById(t.end)?.label);
  if (t.sample.endAddon) out.push(addonById(t.sample.endAddon)?.label);
  return [...new Set(out.filter(Boolean))];
}

/** Puts a template on a video you made: its look on the project, its cards and animations on the edit. */
export async function useOnProject(projectId, t) {
  const p = await get('projects', projectId);
  if (!p) throw new Error('That video is gone.');
  const brandAccent = (await activeDna())?.prefs?.look?.accent || null;
  const tl = await getTimeline(p.id);
  // The edit as it was, kept as a version you can go back to.
  await saveTimelineVersion(p, tl, `Before the “${t.name}” template`);
  const style = styleById(t.styleId);
  const look = { ...(p.look || {}), ...(style ? styleLook(style, p.look) : {}), ...templateLook(t, { brandAccent: brandAccent || p.look?.accent || null }) };
  const { timeline, added } = applyTemplate(tl, t, p.rate);
  if (timeline.look) timeline.look = { ...timeline.look, ...templateLook(t, { brandAccent: brandAccent || timeline.look.accent || null }) };
  await saveProject({ ...p, look, template: t.id });
  await saveTimeline(timeline);
  return added;
}

export async function renderTemplates(view) {
  const brandAccent = (await activeDna())?.prefs?.look?.accent || null;
  const videos = (await listAssets()).filter((a) => a.kind === 'video' && a.blobId && a.role === 'source').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 8);
  const projects = (await listProjects({ includeArchived: false })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 30);
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  let niche = NICHES.some(([id]) => id === q.niche) ? q.niche : 'all';
  let bgUrl = null;
  const previews = new Map();

  const tabs = h('div', { class: 'style-tabs tpl-tabs', role: 'tablist', id: 'tpl-tabs' });
  const grid = h('div', { class: 'tpl-grid', id: 'tpl-grid' });
  const bgSel = h('select', { id: 'tpl-bg', 'aria-label': 'Play the previews on' },
    h('option', { value: '' }, 'A stand-in (you talking)'),
    ...videos.map((v) => h('option', { value: v.id }, `My video: ${v.title}`)));
  bgSel.disabled = !videos.length;

  // Only the previews you can see play (a phone stays cool).
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const pv = previews.get(e.target.dataset.template);
      if (!pv) continue;
      if (e.isIntersecting && e.intersectionRatio > 0.5) pv.play();
      else pv.pause();
    }
  }, { threshold: [0, 0.5, 0.9] });

  function paintTabs() {
    tabs.replaceChildren(...[['all', 'All', '✨'], ...NICHES].map(([id, label, emoji]) => h('button', {
      type: 'button', role: 'tab', class: `area-chip style-tab${niche === id ? ' on' : ''}`, 'aria-selected': String(niche === id), dataset: { niche: id },
      onclick: () => {
        niche = id;
        paintTabs();
        paintGrid();
      },
    }, `${emoji} ${label}`)));
  }

  function paintGrid() {
    for (const pv of previews.values()) pv.destroy();
    previews.clear();
    seen.disconnect();
    const list = TEMPLATES.filter((t) => niche === 'all' || t.niche === niche);
    grid.replaceChildren(...list.map(card));
  }

  async function record(t) {
    const file = await openRecorder({ script: templateScript(t), title: t.name });
    if (!file) return;
    toast('Saving your take…', 'ok', 2500);
    const [a] = await importFiles([file], 'source', null, () => {});
    if (!a) return toast('That take could not be saved. Try again.', 'error', 6000);
    location.hash = `#make?asset=${encodeURIComponent(a.id)}&template=${encodeURIComponent(t.id)}`;
  }

  function actions(t) {
    const use = h('a', { class: 'btn btn-primary btn-small tpl-use', href: `#make?template=${encodeURIComponent(t.id)}`, dataset: { use: t.id } }, 'Use with my video');
    const rec = h('button', { type: 'button', class: 'btn btn-small tpl-record', disabled: !recordingSupported(), onclick: () => record(t) }, 'Record with the script');
    const onto = h('select', { class: 'tpl-onto', 'aria-label': `Put ${t.name} on a video you made` },
      h('option', { value: '' }, projects.length ? 'Put it on a video I made…' : 'No videos made yet'),
      ...projects.map((p) => h('option', { value: p.id }, p.title)));
    onto.disabled = !projects.length;
    onto.addEventListener('change', async () => {
      const id = onto.value;
      onto.value = '';
      if (!id) return;
      try {
        const added = await useOnProject(id, t);
        const p = projects.find((x) => x.id === id);
        toast(`“${p.title}” is in the ${t.name} template now${added.cards || added.animations ? ` (${[added.cards && `${added.cards} card${added.cards === 1 ? '' : 's'}`, added.animations && `${added.animations} animation${added.animations === 1 ? '' : 's'}`].filter(Boolean).join(', ')} added)` : ''}. The edit before it is kept as a version.`, 'ok', 8000, { label: 'Open it', run: () => state.openProject(id, 'timeline') });
      } catch (e) {
        toast(e.message, 'error', 6000);
      }
    });
    return h('div', { class: 'tpl-actions' }, use, rec, onto);
  }

  function card(t) {
    const canvas = h('canvas', { class: 'tpl-canvas', width: 360, height: 640, 'aria-label': `Preview of ${t.name}` });
    const pv = new TemplatePreview(canvas, t, { brandAccent });
    if (bgUrl) pv.useVideo(bgUrl);
    previews.set(t.id, pv);
    const open = h('button', { type: 'button', class: 'tpl-screen', 'aria-label': `Watch ${t.name} bigger`, onclick: () => watch(t) }, canvas, h('span', { class: 'tpl-play', 'aria-hidden': 'true' }, '⤢'));
    const el = h('article', { class: 'tpl-card', dataset: { template: t.id, niche: t.niche } },
      open,
      h('div', { class: 'tpl-info' },
        h('h3', { class: 'tpl-name' }, h('span', { 'aria-hidden': 'true' }, `${t.emoji} `), t.name),
        h('p', { class: 'small muted tpl-seen' }, t.seen),
        h('p', { class: 'small tpl-what' }, t.what),
        h('ul', { class: 'tpl-motion', 'aria-label': 'Motion graphics' }, ...motionList(t).map((m) => h('li', null, m))),
        actions(t)));
    seen.observe(el);
    return el;
  }

  // Watch bigger: play, pause and scrub, with the script to film.
  function watch(t) {
    for (const pv of previews.values()) pv.pause();
    const canvas = h('canvas', { class: 'tpl-big-canvas', width: 540, height: 960, 'aria-label': `Preview of ${t.name}` });
    const playBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'tpl-big-play' }, 'Pause');
    const scrub = h('input', { type: 'range', id: 'tpl-big-scrub', min: 0, max: 1000, value: 0, 'aria-label': 'Preview time' });
    const time = h('span', { class: 'mono small', id: 'tpl-big-time' });
    const pv = new TemplatePreview(canvas, t, { brandAccent, onTime: (s, total) => {
      scrub.value = String(Math.round((s / total) * 1000));
      time.textContent = `${s.toFixed(1)} / ${total.toFixed(1)} s`;
    } });
    if (bgUrl) pv.useVideo(bgUrl);
    pv.seek(0);
    pv.play();
    playBtn.addEventListener('click', () => {
      if (pv.playing) pv.pause();
      else pv.play();
      playBtn.textContent = pv.playing ? 'Pause' : 'Play';
    });
    scrub.addEventListener('input', () => {
      pv.pause();
      playBtn.textContent = 'Play';
      pv.seek((Number(scrub.value) / 1000) * pv.total);
    });
    const dlg = h('dialog', { class: 'dlg dlg-wide tpl-dlg', id: 'tpl-watch' });
    const close = () => {
      pv.destroy();
      dlg.close();
      dlg.remove();
      for (const [id, p] of previews) if (grid.querySelector(`[data-template="${id}"]`)) p.play();
    };
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    dlg.append(
      h('div', { class: 'dlg-head' }, h('h2', null, `${t.emoji} ${t.name}`), h('button', { class: 'icon-btn', 'aria-label': 'Close', id: 'tpl-close', onclick: close }, '×')),
      h('div', { class: 'dlg-body tpl-big' },
        h('div', { class: 'tpl-big-player' }, canvas, h('div', { class: 'tpl-big-bar' }, playBtn, scrub, time)),
        h('div', { class: 'tpl-big-side' },
          h('p', { class: 'small muted' }, t.seen),
          h('p', { class: 'small' }, t.what),
          h('h3', { class: 'small' }, 'Motion graphics'),
          h('ul', { class: 'tpl-motion' }, ...motionList(t).map((m) => h('li', null, m))),
          h('h3', { class: 'small' }, 'What to say'),
          h('ol', { class: 'tpl-script', id: 'tpl-script' }, ...t.script.map((l) => h('li', null, l))),
          ...(t.tips || []).map((x) => h('p', { class: 'small muted' }, x)),
          h('p', { class: 'small muted' }, `${t.lengthSec} s · ${t.sound} music · ends on “${t.action}”. The colour is ${brandAccent ? 'your brand colour' : 'the template’s own (set yours in My style)'}.`),
          actions(t))));
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('.tpl-use')?.addEventListener('click', close);
  }

  bgSel.addEventListener('change', async () => {
    const v = videos.find((x) => x.id === bgSel.value);
    bgUrl = v ? await blobUrl(v.blobId) : null;
    for (const pv of previews.values()) pv.useVideo(bgUrl);
  });

  paintTabs();
  paintGrid();
  view.append(
    h('header', { class: 'page-head' }, h('div', null,
      h('h1', null, 'Templates'),
      h('p', { class: 'muted' }, 'The formats that work for fitness tips, motivation and life advice on TikTok, Reels and Shorts, each a whole edit with motion graphics. The previews play them; tap one to watch it bigger and see what to say.'))),
    h('section', { class: 'panel tpl-head' }, tabs, h('label', { class: 'small tpl-bg-label' }, 'Play the previews on ', bgSel)),
    grid);
  if (q.open && templateById(q.open)) setTimeout(() => watch(templateById(q.open)), 50);
  return () => {
    seen.disconnect();
    for (const pv of previews.values()) pv.destroy();
    previews.clear();
  };
}
