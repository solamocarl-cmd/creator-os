// The editing style library on screen: in the Reference Lab (browse the 15 styles, make one
// your style for new videos, use one on a video, see which styles a measured reference is
// closest to) and in the editor (pick the video's style; the editor's notes follow it).

import { h, toast } from '../ui.js';
import { activeDna, saveDnaVersion, listProjects, saveProject } from '../store.js';
import { state } from '../state.js';
import { EDIT_STYLES, STYLE_GROUPS, styleById, styleDoes, styleLook, matchStyles } from '../edit-styles.js';

async function myStyle() {
  return (await activeDna())?.prefs?.look?.editStyle || null;
}

async function makeMyStyle(style) {
  const cur = await activeDna();
  const look = { ...(cur.prefs.look || {}) };
  if (style) Object.assign(look, styleLook(style, look));
  else delete look.editStyle;
  await saveDnaVersion({ ...cur.prefs, look }, style ? `My editing style: ${style.name}` : 'No editing style');
}

/** The library panel. Returns the section; it repaints itself when you pick. */
export async function styleLibraryPanel() {
  let group = 'story';
  let mine = await myStyle();
  const projects = (await listProjects({ includeArchived: false })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const head = h('p', { class: 'small', id: 'style-mine', 'aria-live': 'polite' });
  const tabs = h('div', { class: 'style-tabs', role: 'tablist' });
  const grid = h('div', { class: 'style-grid', id: 'style-grid' });

  function paintHead() {
    const s = styleById(mine);
    head.replaceChildren(...(s
      ? ['Your style for new videos: ', h('strong', null, s.name), ' ', h('button', { type: 'button', class: 'linkish', id: 'style-clear', onclick: () => pick(null) }, 'Clear')]
      : ['No style picked: the editor’s notes use the usual pace. Pick one below and every new video starts in it.']));
  }
  function paintTabs() {
    tabs.replaceChildren(...STYLE_GROUPS.map(([id, label]) => h('button', {
      type: 'button', role: 'tab', class: `area-chip style-tab${group === id ? ' on' : ''}`, 'aria-selected': String(group === id), dataset: { group: id },
      onclick: () => {
        group = id;
        paintTabs();
        paintGrid();
      },
    }, label)));
  }
  function paintGrid() {
    grid.replaceChildren(...EDIT_STYLES.filter((s) => s.group === group).map(card));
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
    return h('article', { class: `style-card${on ? ' on' : ''}`, dataset: { style: s.id } },
      h('h3', null, s.name),
      h('p', { class: 'small' }, s.what),
      h('p', { class: 'small style-sub' }, 'The app does'),
      h('ul', { class: 'small style-does' }, ...styleDoes(s).map((t) => h('li', null, t))),
      h('p', { class: 'small style-sub' }, 'Yours to do'),
      h('ul', { class: 'small muted style-yours' }, ...s.yours.map((t) => h('li', null, t))),
      h('div', { class: 'style-actions' },
        h('button', { type: 'button', class: `btn btn-small${on ? ' btn-primary' : ''}`, 'aria-pressed': String(on), dataset: { pick: s.id }, onclick: () => pick(on ? null : s) }, on ? 'My style ✓' : 'Make it my style'),
        use));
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
    h('p', { class: 'muted small' }, '15 styles short videos are edited in. Each one says what the app does for it (the pace, the pause cuts, the punch-ins, the captions, the colour, the music) and, plainly, what it can’t do, so you know what to film or add yourself. Measure a reference above and the app tells you which styles it is closest to.'),
    head, tabs, grid);
}

/** For a measured reference: the three closest styles, with a button to make one yours. */
export function styleMatchBlock(analysis) {
  const top = matchStyles(analysis).slice(0, 3);
  if (!top.length) return null;
  const note = h('p', { class: 'small muted', 'aria-live': 'polite' });
  return h('div', { class: 'style-match', id: 'style-match' },
    h('h3', { class: 'chart-title' }, 'Closest editing styles'),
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
 * The editor's style picker, above the notes. ctx: { project, setStyle(id|null) → Promise,
 * applyStyle() → Promise, report() → review report }.
 */
export function styleChooser(ctx) {
  const sel = h('select', { id: 'edit-style', 'aria-label': 'Editing style' },
    h('option', { value: '' }, 'No style (the usual pace)'),
    ...STYLE_GROUPS.map(([g, label]) => h('optgroup', { label }, ...EDIT_STYLES.filter((s) => s.group === g).map((s) => h('option', { value: s.id }, s.name)))));
  const what = h('p', { class: 'small muted', id: 'edit-style-what' });
  const applyBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'edit-style-apply', onclick: () => ctx.applyStyle() }, 'Apply the style');
  sel.addEventListener('change', () => ctx.setStyle(sel.value || null));
  function paint() {
    const s = styleById(ctx.project.look?.editStyle);
    sel.value = s?.id || '';
    what.textContent = s ? `${styleDoes(s).join(' · ')}. Yours to do: ${s.yours[0]}` : 'Pick a style: its captions and colour come at once, the notes judge the edit by its pace, and “Apply the style” cuts and punches in to match.';
    const n = ctx.report()?.style?.fixes?.length || 0;
    applyBtn.hidden = !s || !n;
    applyBtn.textContent = `Apply the style (${n} change${n === 1 ? '' : 's'})`;
  }
  const el = h('div', { class: 'edit-style-row' },
    h('label', { class: 'small', for: 'edit-style' }, 'Editing style'), sel, applyBtn, what);
  return { el, paint };
}
