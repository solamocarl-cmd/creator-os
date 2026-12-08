// "What is this video for?": the goal the edit is cut toward, used by the blueprint form,
// the project Overview and Quick Post.
import { h, field, select } from '../ui.js';
import { GOALS, goalById } from '../goals.js';

// goal = { id, audience, action } | null. Returns { el, value() }.
export function goalFields(goal, { idPrefix = 'goal', compact = false } = {}) {
  const sel = select([['', 'Not set: tidy and tighten only'], ...GOALS.map((g) => [g.id, g.label])], goal?.id || '', { id: `${idPrefix}-id` });
  const hint = h('small', { class: 'hint' });
  const action = h('input', { type: 'text', id: `${idPrefix}-action`, value: goal?.action || '', placeholder: 'e.g. Follow for part 2 · Book a free call · Try the recipe' });
  const audience = h('input', { type: 'text', id: `${idPrefix}-audience`, value: goal?.audience || '', placeholder: 'e.g. first-time home baristas' });
  const actionField = field('What should viewers do at the end?', action, 'Shown as the end card and placed last. Leave empty for no call to action.');
  const audienceField = field('Who is it for?', audience, 'Optional. Helps Claude judge which lines matter to them.');
  const update = () => {
    const g = goalById(sel.value);
    hint.textContent = g ? g.hint : 'Without a goal, only greetings, sign-offs, pauses and retakes go, and the order stays as recorded.';
    actionField.hidden = !g || g.id === 'tidy';
    audienceField.hidden = compact || !g || g.id === 'tidy';
  };
  sel.addEventListener('change', update);
  update();
  const el = h('div', { class: 'goal-fields' },
    h('div', { class: 'field' }, h('label', { for: sel.id }, 'What is this video for?'), sel, hint),
    actionField,
    audienceField);
  return {
    el,
    value: () => (sel.value ? { id: sel.value, action: goalById(sel.value)?.id === 'tidy' ? '' : action.value.trim(), audience: audience.value.trim() } : null),
  };
}
