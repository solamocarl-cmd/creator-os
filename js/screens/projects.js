import { h, chip, emptyState, field, select, dialog, fmtAgo, toast } from '../ui.js';
import { listProjects, createProject, projectStage, assetsMap, activeDna } from '../store.js';
import { STANDARD_RATES, rateKey, parseRateKey, rateLabel, parseAspect, aspectOfSize } from '../time.js';
import { frameUrl } from '../db.js';
import { state } from '../state.js';

export const ASPECTS = [
  ['9:16', '9:16 vertical (Reels, TikTok, Shorts)'],
  ['4:5', '4:5 portrait (Instagram feed)'],
  ['3:4', '3:4 portrait'],
  ['2:3', '2:3 tall'],
  ['1:1', '1:1 square'],
  ['4:3', '4:3 classic'],
  ['3:2', '3:2 photo'],
  ['16:9', '16:9 landscape (YouTube)'],
  ['1.91:1', '1.91:1 wide (link posts)'],
  ['21:9', '21:9 cinema'],
];

/**
 * A format picker: the common ratios, “Match the video” (when a video is given), and any
 * ratio you type (“5:4”, “1080x1350”). .value is the chosen ratio such as "4:5", or null
 * while a typed one isn't valid. onChange(ratio) when a valid one is picked.
 */
export function aspectPicker(current, { video = null, id = 'aspect', onChange = null } = {}) {
  const own = video?.width && video?.height ? aspectOfSize(video.width, video.height) : null;
  const opts = [...ASPECTS];
  if (current && !opts.some(([k]) => k === current)) opts.push([current, `${current} (custom)`]);
  if (own) opts.push(['original', `Match the video (${own})`]);
  opts.push(['custom', 'Any ratio…']);
  const sel = select(opts, current || '9:16', { id, 'aria-label': 'Format' });
  const input = h('input', { type: 'text', id: `${id}-custom`, placeholder: 'e.g. 5:4 or 1080x1350', 'aria-label': 'Ratio, like 5:4', inputmode: 'text', autocomplete: 'off' });
  input.hidden = true;
  const msg = h('span', { class: 'error-text small', 'aria-live': 'polite' });
  const wrap = h('span', { class: 'control-group aspect-picker' }, sel, input, msg);
  let last = current;
  const value = () => (sel.value === 'original' ? own : sel.value === 'custom' ? parseAspect(input.value)?.key || null : sel.value);
  const emit = () => {
    const v = value();
    msg.textContent = sel.value === 'custom' && input.value.trim() && !v ? 'Type a ratio like 5:4, or a size like 1080x1350 (from 3:1 wide to 1:3 tall).' : '';
    if (v && v !== last) {
      last = v;
      onChange?.(v);
    }
  };
  sel.addEventListener('change', () => {
    input.hidden = sel.value !== 'custom';
    if (!input.hidden) input.focus();
    emit();
  });
  input.addEventListener('change', emit);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), emit()));
  Object.defineProperty(wrap, 'value', { get: value });
  return wrap;
}
export const RATE_OPTIONS = STANDARD_RATES.map((r) => [rateKey(r), rateLabel(r)]);

export async function newProjectDialog() {
  const dna = await activeDna();
  const title = h('input', { type: 'text', placeholder: 'e.g. Morning routine reel', required: true, id: 'np-title' });
  const aspect = aspectPicker(dna.prefs.aspect || '9:16', { id: 'np-aspect' });
  const rate = select(RATE_OPTIONS, '30/1', { id: 'np-rate' });
  const notes = h('textarea', { rows: 3, placeholder: 'What is this video for?', id: 'np-notes' });
  const res = await dialog({
    title: 'New project',
    body: h('div', { class: 'form' }, field('Title', title), h('div', { class: 'row-2' }, field('Format', aspect), field('Frame rate', rate, 'Most phones record 30 fps.')), field('Notes', notes)),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Create project', kind: 'primary', value: () => ({ title: title.value.trim(), aspect: aspect.value || dna.prefs.aspect || '9:16', rate: parseRateKey(rate.value), notes: notes.value }) }],
  });
  if (!res) return null;
  const p = await createProject(res);
  toast(`Created “${p.title}”`);
  return p;
}

export async function renderProjects(view) {
  const showArchived = h('input', { type: 'checkbox', id: 'show-archived' });
  const list = h('div', { class: 'card-grid' });
  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'Productions'), h('h1', null, 'Projects')),
      h('div', { class: 'head-actions' },
        h('label', { class: 'check' }, showArchived, ' Show archived'),
        h('button', { class: 'btn btn-primary', onclick: async () => {
          const p = await newProjectDialog();
          if (p) state.openProject(p.id, 'overview');
        } }, 'New project'))),
    list,
  );
  const assets = await assetsMap();
  async function paint() {
    list.replaceChildren();
    const projects = (await listProjects()).filter((p) => showArchived.checked || !p.archived);
    if (!projects.length) {
      list.append(emptyState('No projects yet', 'A project holds one edit: its source recording, blueprint, timeline, and render reports.',
        h('button', { class: 'btn btn-primary', onclick: async () => {
          const p = await newProjectDialog();
          if (p) state.openProject(p.id, 'overview');
        } }, 'Create your first project')));
      return;
    }
    for (const p of projects) {
      const stage = await projectStage(p);
      const src = p.sourceAssetId ? assets.get(p.sourceAssetId) : null;
      const thumb = h('div', { class: 'card-thumb' });
      const url = await frameUrl(src?.thumbFrameId);
      if (url) thumb.append(h('img', { src: url, alt: '' }));
      list.append(h('article', { class: 'card card-click', tabindex: 0, onclick: () => state.openProject(p.id), onkeydown: (e) => e.key === 'Enter' && state.openProject(p.id) },
        thumb,
        h('div', { class: 'card-body' },
          h('div', { class: 'card-top' }, h('h3', null, p.title), chip(stage.label, stage.id)),
          h('p', { class: 'muted small' }, `${p.aspect} · ${rateLabel(p.rate)} · ${src ? src.title : 'No source yet'}`),
          h('p', { class: 'muted small' }, `Updated ${fmtAgo(p.updatedAt)}`))));
    }
  }
  showArchived.addEventListener('change', paint);
  await paint();
}
