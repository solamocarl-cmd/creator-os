import { h, chip, emptyState, field, select, dialog, fmtAgo, toast } from '../ui.js';
import { listProjects, createProject, projectStage, assetsMap, activeDna } from '../store.js';
import { STANDARD_RATES, rateKey, parseRateKey, rateLabel } from '../time.js';
import { frameUrl } from '../db.js';
import { state } from '../state.js';

export const ASPECTS = [['9:16', '9:16 vertical'], ['1:1', '1:1 square'], ['4:5', '4:5 portrait'], ['16:9', '16:9 landscape']];
export const RATE_OPTIONS = STANDARD_RATES.map((r) => [rateKey(r), rateLabel(r)]);

export async function newProjectDialog() {
  const dna = await activeDna();
  const title = h('input', { type: 'text', placeholder: 'e.g. Morning routine reel', required: true, id: 'np-title' });
  const aspect = select(ASPECTS, dna.prefs.aspect || '9:16', { id: 'np-aspect' });
  const rate = select(RATE_OPTIONS, '30/1', { id: 'np-rate' });
  const notes = h('textarea', { rows: 3, placeholder: 'What is this video for?', id: 'np-notes' });
  const res = await dialog({
    title: 'New project',
    body: h('div', { class: 'form' }, field('Title', title), h('div', { class: 'row-2' }, field('Format', aspect), field('Frame rate', rate, 'Most phones record 30 fps.')), field('Notes', notes)),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Create project', kind: 'primary', value: () => ({ title: title.value.trim(), aspect: aspect.value, rate: parseRateKey(rate.value), notes: notes.value }) }],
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
