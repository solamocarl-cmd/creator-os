// More: every other tool, for when you want more control than the Make screen gives.

import { h } from '../ui.js';

const TOOLS = [
  ['today', 'Today', 'Your week, your ready videos, ideas and what to post next.'],
  ['projects', 'Projects', 'Every video you made. Open one to fine-tune it on the timeline.'],
  ['templates', 'Templates', 'Formats for fitness, motivation and life advice, each with a preview of its motion graphics.'],
  ['quick', 'Quick Post (all options)', 'The full set of choices: series, kind of post, several posts from one recording.'],
  ['footage', 'Footage', 'Your recordings, B-roll, music and the videos you copied.'],
  ['reference', 'Learn from a video', 'Measure a video you like in detail: cuts, pace, sound, colour.'],
  ['dna', 'My style', 'Your editing style, brand colour, caption face and @handle.'],
  ['studio', 'Studio', 'The crew at work, and the advanced pipeline step by step.'],
  ['render', 'Render queue', 'Videos being made, and exports for the desktop worker.'],
  ['settings', 'Settings', 'Speech model, Claude key, backup, sync and storage.'],
];

export async function renderMore(view) {
  view.append(
    h('header', { class: 'page-head make-head' }, h('div', null, h('h1', { class: 'make-title' }, 'More tools'),
      h('p', { class: 'muted' }, 'Everything else. For most videos, the Make screen is all you need.'))),
    h('nav', { class: 'more-grid', 'aria-label': 'More tools' }, ...TOOLS.map(([id, name, what]) =>
      h('a', { class: 'more-item panel', href: `#${id}`, dataset: { tool: id } }, h('strong', null, name), h('span', { class: 'small muted' }, what)))));
}
