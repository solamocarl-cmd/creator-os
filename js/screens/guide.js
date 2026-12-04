// "Make your first video": the five steps from footage to a finished MP4, ticked off from
// what's actually in the library, with one button for whatever comes next.

import { h } from '../ui.js';
import { all, getMeta, setMeta, listProjects } from '../store.js';
import { state } from '../state.js';
import { addFiles, pickFiles } from './add.js';

export async function guideSteps() {
  const [assets, blueprints, timelines, renders, projects, skipRef] = await Promise.all([
    all('assets'), all('blueprints'), all('timelines'), all('renders'), listProjects({ includeArchived: false }), getMeta('guideSkipRef', false),
  ]);
  const withBp = projects.find((p) => blueprints.some((b) => b.projectId === p.id));
  const withTl = projects.find((p) => timelines.some((t) => t.projectId === p.id && t.tracks?.some((tr) => tr.clips.length)));
  const hasBp = blueprints.length > 0;
  return [
    {
      id: 'recording', title: 'Add your recording', done: assets.some((a) => a.role === 'source'),
      text: 'The video you filmed. It stays on this device.',
      action: { label: 'Choose your video', run: async () => addFiles(await pickFiles({ accept: 'video/*,audio/*', multiple: false }), 'source') },
    },
    {
      id: 'reference', title: 'Pick a video to learn from', optional: true, done: assets.some((a) => a.role === 'reference') || skipRef || hasBp,
      text: 'Upload a video whose pacing you like, or paste a TikTok, Instagram or Facebook link. Optional.',
      action: { label: 'Add a reference', run: () => state.go('reference') },
      skip: { label: 'Skip this', run: () => setMeta('guideSkipRef', true) },
    },
    {
      id: 'blueprint', title: 'Make a blueprint', done: hasBp,
      text: 'In the Reference Lab, press Measure both, then Create blueprint. You get a shot-by-shot plan.',
      action: { label: 'Open the Reference Lab', run: () => state.go('reference') },
    },
    {
      id: 'timeline', title: 'Approve the shots', done: !!withTl,
      text: 'Approve, edit or reject each suggested shot, then send them to the timeline.',
      action: { label: 'Review the blueprint', run: () => (withBp ? state.openProject(withBp.id, 'blueprint') : state.go('projects')) },
    },
    {
      id: 'render', title: 'Render your video', done: renders.length > 0,
      text: 'Make the MP4 right here in the browser, even on a phone.',
      action: { label: 'Open Render', run: () => {
        if (withTl) state.projectId = withTl.id;
        state.go('render');
      } },
    },
  ];
}

// The guide card for the Studio. onChange re-renders it after a step's button is used.
export async function guideCard({ onChange } = {}) {
  if (await getMeta('guideHidden', false)) return null;
  const steps = await guideSteps();
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const card = h('section', { class: 'panel guide', id: 'guide', 'aria-labelledby': 'guide-title' });
  const hide = h('button', { class: 'link small guide-hide', type: 'button', onclick: async () => {
    await setMeta('guideHidden', true);
    card.remove();
  } }, 'Hide guide');
  const bar = h('div', { class: 'guide-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': steps.length, 'aria-valuenow': doneCount, 'aria-label': 'Steps done' },
    h('span', { style: { width: `${(doneCount / steps.length) * 100}%` } }));
  card.append(h('div', { class: 'guide-head' },
    h('div', null,
      h('h2', { class: 'panel-title', id: 'guide-title' }, next ? 'Make your first video' : 'You made a video!'),
      h('p', { class: 'muted small' }, next ? `${doneCount} of ${steps.length} done. The highlighted step is next.` : 'Every step is done. Start another one from Projects, or hide this guide.')),
    hide), bar);
  const list = h('ol', { class: 'guide-steps' });
  steps.forEach((s, i) => {
    const current = s === next;
    const run = (fn) => async () => {
      await fn();
      onChange?.();
    };
    list.append(h('li', { class: `guide-step${s.done ? ' is-done' : ''}${current ? ' is-next' : ''}` },
      h('span', { class: 'guide-num', 'aria-hidden': 'true' }, s.done ? '✓' : String(i + 1)),
      h('div', { class: 'guide-body' },
        h('strong', null, s.title, s.optional ? h('span', { class: 'muted small' }, ' (optional)') : null, s.done ? h('span', { class: 'visually-hidden' }, ' (done)') : null),
        current ? h('p', { class: 'small muted' }, s.text) : null,
        current ? h('div', { class: 'actions-inline' },
          h('button', { class: 'btn btn-primary btn-small', type: 'button', id: `guide-${s.id}`, onclick: run(s.action.run) }, s.action.label),
          s.skip ? h('button', { class: 'btn btn-small', type: 'button', onclick: run(s.skip.run) }, s.skip.label) : null) : null)));
  });
  card.append(list);
  return card;
}
