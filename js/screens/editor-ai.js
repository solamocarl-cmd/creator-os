// The editor's notes and the finishing touches, on the Timeline tab.
// - Editor's notes: the app reviews the whole edit (review.js) and scores it: hook, pacing,
//   captions, sound, ending and finish, with a fix you can apply in one tap. Claude can review it
//   more deeply and take instructions in your own words ("make the start punchier"). Every change
//   is one step you can undo.
// - Finishing touches: the picture (brightness, contrast, colour, warmth, or a ready finish) and
//   the captions' size and height. The preview changes as you drag; renders follow.

import { h, toast } from '../ui.js';
import { reviewEdit, applyFix, actionsToFixes, editSheet, AREAS } from '../review.js';
import { hasClaudeKey, reviewWithClaude } from '../ai-claude.js';
import { formatSeconds, secondsToFrames, framesToSeconds } from '../time.js';
import { editDuration } from '../timeline.js';
import { lookFor, captionPlace, CAPTION_SIZE_RANGE, CAPTION_Y_RANGE, CAPTION_X_RANGE } from '../look.js';
import { styleChooser } from './styles-ui.js';
import { styleLook } from '../edit-styles.js';
import { pictureOf, isNeutral, PICTURE_PRESETS, PICTURE_RANGE, DEFAULT_PICTURE, describePicture } from '../picture.js';

const MARK = { fix: '!', tip: '•', good: '✓' };
const LEVEL_LABEL = { fix: 'Fix', tip: 'Tip', good: 'Good' };

/**
 * ctx: {
 *   project, rate, timeline() → tl, assets() → Map, transcripts() → Promise<Map>, dna() → prefs,
 *   apply(tl, message, lookPatch) → Promise (one undoable step), seek(frame), frames(times) →
 *   Promise<[{ sec, blob }]>, soundtrack(mood) → Promise
 * }
 * Returns { el, refresh() }: refresh() runs the review again (after every edit).
 */
export function editorNotesPanel(ctx) {
  const scoreEl = h('div', { class: 'review-score', id: 'review-score', 'aria-live': 'polite' });
  const areasEl = h('div', { class: 'review-areas', id: 'review-areas' });
  const listEl = h('ul', { class: 'review-list', id: 'review-list' });
  const fixAllBtn = h('button', { class: 'btn btn-primary btn-small', type: 'button', id: 'review-fix-all' }, 'Fix everything');
  const showGood = h('input', { type: 'checkbox', id: 'review-good' });
  let report = null;
  let filter = null;
  let busy = false;

  async function refresh() {
    const project = ctx.project;
    const tl = ctx.timeline();
    report = reviewEdit({ timeline: tl, project, assets: ctx.assets(), transcripts: await ctx.transcripts(), look: lookFor(project, tl, project.look), dna: ctx.dna() });
    paint();
    chooser.paint();
  }

  // Your editing style: the notes judge the edit by it; "Apply the style" does all it asks.
  const chooser = styleChooser({
    project: ctx.project,
    report: () => report,
    myStyles: () => ctx.dna()?.myStyles || [],
    setStyle: async (id) => {
      const s = chooser.find(id);
      // Picking a style brings its captions and colour at once; "Apply the style" then does the
      // edit (pause cuts, punch-ins, captions).
      const look = ctx.project.look || {};
      await ctx.apply(ctx.timeline(), s ? `Editing style: ${s.name}, with its captions and colour. The notes now judge the edit by it. Undo takes it back.` : 'No editing style. Undo takes it back.', s ? styleLook(s, look) : { editStyle: null, customStyle: null });
      await refresh();
    },
    applyStyle: async () => {
      if (report?.style?.fixes?.length) await runFixes(report.style.fixes, document.getElementById('edit-style-apply'));
    },
  });

  function paint() {
    const fixes = report.notes.filter((n) => n.fix && n.level !== 'good');
    scoreEl.replaceChildren(
      h('span', { class: `score-num score-${report.score >= 90 ? 'ok' : report.score >= 70 ? 'mid' : 'low'}` }, String(report.score)),
      h('span', { class: 'score-text' }, h('strong', null, report.grade), h('span', { class: 'small muted' }, `${report.notes.filter((n) => n.level === 'fix').length} to fix · ${report.notes.filter((n) => n.level === 'tip').length} tips · ${report.notes.filter((n) => n.level === 'good').length} good`)));
    areasEl.replaceChildren(...report.areas.map((a) => h('button', {
      type: 'button', class: `area-chip${filter === a.id ? ' on' : ''} area-${a.score >= 90 ? 'ok' : a.score >= 70 ? 'mid' : 'low'}`, 'aria-pressed': String(filter === a.id), dataset: { area: a.id },
      onclick: () => {
        filter = filter === a.id ? null : a.id;
        paint();
      },
    }, `${a.label} ${a.score}`)));
    const shown = report.notes.filter((n) => (!filter || n.area === filter) && (showGood.checked || n.level !== 'good' || filter));
    listEl.replaceChildren(...(shown.length ? shown.map(noteRow) : [h('li', { class: 'muted small' }, filter ? 'Nothing here.' : 'Nothing to fix. Tick “Show what works” to see why.')]));
    fixAllBtn.hidden = fixes.filter((n) => n.fix.kind !== 'soundtrack').length < 2;
    fixAllBtn.textContent = `Fix everything (${fixes.filter((n) => n.fix.kind !== 'soundtrack').length})`;
  }

  function noteRow(n) {
    const area = AREAS.find(([id]) => id === n.area)?.[1] || '';
    return h('li', { class: `review-note level-${n.level}`, dataset: { id: n.id } },
      h('span', { class: 'review-mark', 'aria-label': LEVEL_LABEL[n.level] }, MARK[n.level]),
      h('div', { class: 'review-text' },
        h('strong', null, n.title),
        n.why ? h('span', { class: 'small muted' }, n.why) : null,
        h('span', { class: 'small review-meta' }, area,
          Number.isFinite(n.frame) ? [' · ', h('button', { type: 'button', class: 'linkish', title: 'Show this moment', onclick: () => ctx.seek(n.frame) }, formatSeconds(framesToSeconds(n.frame, ctx.rate)))] : null)),
      n.fix && n.level !== 'good' ? h('button', { class: 'btn btn-small review-fix', type: 'button', onclick: (e) => runFixes([n.fix], e.currentTarget) }, n.fix.label || 'Fix') : null);
  }

  async function runFixes(fixes, btn = null) {
    if (busy) return;
    busy = true;
    if (btn) btn.disabled = true;
    try {
      const sound = fixes.find((f) => f.kind === 'soundtrack');
      const rest = fixes.filter((f) => f.kind !== 'soundtrack');
      if (rest.length) {
        const res = applyFix(rest, { timeline: ctx.timeline(), project: ctx.project, assets: ctx.assets(), transcripts: await ctx.transcripts() });
        if (res.changed) await ctx.apply(res.timeline, `${res.message}. Undo takes it back.`, res.lookPatch);
        else toast(res.message || 'Nothing to change', 'ok', 2500);
      }
      if (sound) await ctx.soundtrack(sound.mood || null);
      await refresh();
    } catch (e) {
      toast(`Couldn't apply that: ${e.message}`, 'error', 6000);
    } finally {
      busy = false;
      if (btn && document.body.contains(btn)) btn.disabled = false;
    }
  }
  fixAllBtn.addEventListener('click', () => runFixes(report.notes.filter((n) => n.fix && n.level !== 'good' && n.fix.kind !== 'soundtrack').map((n) => n.fix), fixAllBtn));
  showGood.addEventListener('change', paint);

  // ---- Claude ----
  const claudeEl = h('div', { class: 'review-claude', id: 'review-claude' });
  const ask = h('textarea', { rows: 2, id: 'ask-editor', placeholder: 'Ask the editor: “make the start punchier”, “cut the part about my warm-up”, “captions bigger and higher”, “warmer picture”…', maxlength: 1000 });
  const askBtn = h('button', { class: 'btn btn-small', type: 'button', id: 'ask-send' }, 'Ask');
  const deepBtn = h('button', { class: 'btn btn-small', type: 'button', id: 'review-claude-btn' }, 'Deeper review with Claude');
  const claudeStatus = h('p', { class: 'small muted', id: 'review-claude-status', 'aria-live': 'polite' });

  async function claude(instruction = '') {
    if (!(await hasClaudeKey())) {
      claudeStatus.textContent = 'Claude needs your Anthropic API key: add it in Settings → Claude. The notes above work without it.';
      return;
    }
    deepBtn.disabled = true;
    askBtn.disabled = true;
    claudeStatus.textContent = instruction ? 'Claude is working on it…' : 'Claude is watching the edit… (sampling frames, then reading the transcript and timeline)';
    try {
      const project = ctx.project;
      const tl = ctx.timeline();
      const transcripts = await ctx.transcripts();
      const look = lookFor(project, tl, project.look);
      if (!report) await refresh();
      const total = framesToSeconds(editDuration(tl), ctx.rate);
      // Frames of the edit as it looks (captions, grade and all), spread over its length.
      const n = Math.min(8, Math.max(2, Math.round(total / 4)));
      const times = Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * total * 100) / n) / 100);
      const frames = instruction ? [] : await ctx.frames(times).catch(() => []);
      const sheet = editSheet({ timeline: tl, project, assets: ctx.assets(), transcripts, look, report });
      const res = await reviewWithClaude({ sheet, goal: project.goal || null, brief: project.notes || '', title: project.title, frames, instruction });
      const actions = actionsToFixes(res.actions, { report, totalSec: total });
      paintClaude(res, actions, instruction);
      claudeStatus.textContent = '';
      if (instruction) ask.value = '';
    } catch (e) {
      claudeStatus.textContent = `Claude couldn't do that: ${e.message}`;
    } finally {
      deepBtn.disabled = false;
      askBtn.disabled = false;
    }
  }

  function paintClaude(res, actions, instruction) {
    const checks = actions.map(() => h('input', { type: 'checkbox', checked: true }));
    const applyBtn = h('button', { class: 'btn btn-primary btn-small', type: 'button', id: 'claude-apply' }, instruction ? 'Do it' : 'Apply selected');
    applyBtn.addEventListener('click', async () => {
      const picked = actions.filter((_, i) => checks[i].checked).map((a) => a.fix);
      if (!picked.length) return toast('Nothing selected', 'ok', 2000);
      await runFixes(picked, applyBtn);
      applyBtn.textContent = 'Applied';
      applyBtn.disabled = true;
    });
    claudeEl.replaceChildren(...[
      h('div', { class: 'panel-head' },
        h('h3', { class: 'small strong' }, instruction ? `You asked: “${instruction}”` : `Claude's review · ${res.score}/100`),
        h('span', { class: 'small muted' }, res.model)),
      res.reply ? h('p', { class: 'claude-reply' }, res.reply) : null,
      res.summary && !instruction ? h('p', null, res.summary) : null,
      res.notes.length && !instruction ? h('ul', { class: 'review-list' }, res.notes.map((n) => h('li', { class: `review-note level-${n.level}` },
        h('span', { class: 'review-mark', 'aria-label': LEVEL_LABEL[n.level] }, MARK[n.level]),
        h('div', { class: 'review-text' }, h('strong', null, n.title), n.why ? h('span', { class: 'small muted' }, n.why) : null,
          n.atSec !== null ? h('button', { type: 'button', class: 'linkish small', onclick: () => ctx.seek(secondsToFrames(n.atSec, ctx.rate)) }, formatSeconds(n.atSec)) : null)))) : null,
      actions.length ? h('div', { class: 'claude-actions' },
        h('p', { class: 'small strong' }, instruction ? 'What Claude will change:' : 'Changes Claude suggests:'),
        h('ul', { class: 'action-list' }, actions.map((a, i) => h('li', null, h('label', { class: 'check' }, checks[i], ` ${a.label}`), a.why ? h('span', { class: 'small muted' }, ` ${a.why}`) : null))),
        h('div', { class: 'row-actions' }, applyBtn, h('span', { class: 'small muted' }, 'All in one step: Undo takes it back.'))) : h('p', { class: 'small muted' }, instruction ? 'Nothing to change for that.' : 'No changes suggested.'),
    ].filter(Boolean));
  }
  deepBtn.addEventListener('click', () => claude(''));
  askBtn.addEventListener('click', () => ask.value.trim() && claude(ask.value.trim()));
  ask.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) askBtn.click();
  });

  const el = h('details', { class: 'panel editor-notes', id: 'editor-notes', open: true },
    h('summary', { class: 'panel-title' }, "Editor's notes"),
    chooser.el,
    h('div', { class: 'review-head' }, scoreEl, h('div', { class: 'row-actions' }, fixAllBtn, h('label', { class: 'check small' }, showGood, ' Show what works'))),
    areasEl,
    listEl,
    h('div', { class: 'review-ask' },
      h('h3', { class: 'small strong' }, 'Ask Claude'),
      h('p', { class: 'small muted' }, 'Claude looks at frames of the edit and reads what you say, the captions and the timeline, then suggests changes you approve. Uses your own Anthropic API key.'),
      h('div', { class: 'ask-row' }, ask, h('div', { class: 'ask-btns' }, askBtn, deepBtn)),
      claudeStatus,
      claudeEl));
  return { el, refresh, report: () => report };
}

/**
 * Finishing touches: the picture and the captions' size and height.
 * ctx: { project, live(patch) (preview only), save(patch, message) (one undoable step) }.
 * Returns { el, repaint() } (after an undo changed the look).
 */
export function finishingPanel(ctx) {
  const outs = {};
  const sliders = {};
  const LABEL = { brightness: 'Brightness', contrast: 'Contrast', saturation: 'Colour', warmth: 'Warmth' };
  const fmt = {
    brightness: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 400)}`,
    contrast: (v) => `${v > 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`,
    saturation: (v) => (v === 0 ? 'B&W' : `${v > 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`),
    warmth: (v) => (v === 0 ? '0' : v > 0 ? `warm ${Math.round(v * 100)}` : `cool ${Math.round(-v * 100)}`),
  };
  const picture = () => pictureOf(ctx.project.look);
  for (const k of Object.keys(DEFAULT_PICTURE)) {
    const [min, max] = PICTURE_RANGE[k];
    sliders[k] = h('input', { type: 'range', min, max, step: k === 'brightness' ? 0.005 : 0.01, id: `pic-${k}`, 'aria-label': LABEL[k] });
    outs[k] = h('output', { class: 'mono small' });
    sliders[k].addEventListener('input', () => {
      outs[k].textContent = fmt[k](Number(sliders[k].value));
      ctx.live({ picture: { ...picture(), [k]: Number(sliders[k].value) } });
    });
    sliders[k].addEventListener('change', () => ctx.save({ picture: { ...picture(), [k]: Number(sliders[k].value) } }, `${LABEL[k]} ${fmt[k](Number(sliders[k].value))}`));
    sliders[k].addEventListener('dblclick', () => ctx.save({ picture: { ...picture(), [k]: DEFAULT_PICTURE[k] } }, `${LABEL[k]} back to normal`));
  }
  const presets = h('div', { class: 'pic-presets', role: 'group', 'aria-label': 'Ready finishes' });
  const picNote = h('p', { class: 'small muted', id: 'pic-note' });
  const size = h('input', { type: 'range', min: CAPTION_SIZE_RANGE[0], max: CAPTION_SIZE_RANGE[1], step: 0.05, id: 'cap-size', 'aria-label': 'Caption size' });
  const ypos = h('input', { type: 'range', min: CAPTION_Y_RANGE[0], max: CAPTION_Y_RANGE[1], step: 0.01, id: 'cap-y', 'aria-label': 'Caption height' });
  const xpos = h('input', { type: 'range', min: CAPTION_X_RANGE[0], max: CAPTION_X_RANGE[1], step: 0.01, id: 'cap-x', 'aria-label': 'Caption left or right' });
  const xOut = h('output', { class: 'mono small' });
  const xText = (v) => (Math.abs(v) < 0.005 ? 'centre' : v < 0 ? `${Math.round(-v * 100)}% left` : `${Math.round(v * 100)}% right`);
  xpos.addEventListener('input', () => {
    xOut.textContent = xText(Number(xpos.value));
    ctx.live({ captionX: Number(xpos.value) });
  });
  xpos.addEventListener('change', () => ctx.save({ captionX: Number(xpos.value) }, `Captions ${xText(Number(xpos.value))}`));
  const sizeOut = h('output', { class: 'mono small' });
  const yOut = h('output', { class: 'mono small' });
  const yText = (v) => (Math.abs(v) < 0.005 ? 'usual' : v < 0 ? `${Math.round(-v * 100)}% higher` : `${Math.round(v * 100)}% lower`);
  size.addEventListener('input', () => {
    sizeOut.textContent = `${Math.round(size.value * 100)}%`;
    ctx.live({ captionSize: Number(size.value) });
  });
  size.addEventListener('change', () => ctx.save({ captionSize: Number(size.value) }, `Captions at ${Math.round(size.value * 100)}%`));
  ypos.addEventListener('input', () => {
    yOut.textContent = yText(Number(ypos.value));
    ctx.live({ captionY: Number(ypos.value) });
  });
  ypos.addEventListener('change', () => ctx.save({ captionY: Number(ypos.value) }, `Captions ${yText(Number(ypos.value))}`));

  function repaint() {
    const p = picture();
    for (const k of Object.keys(DEFAULT_PICTURE)) {
      sliders[k].value = p[k];
      outs[k].textContent = fmt[k](p[k]);
    }
    presets.replaceChildren(...PICTURE_PRESETS.map(([id, label, values]) => {
      const on = Object.keys(DEFAULT_PICTURE).every((k) => Math.abs(values[k] - p[k]) < 1e-3);
      return h('button', { type: 'button', class: `btn btn-small pic-preset${on ? ' on' : ''}`, 'aria-pressed': String(on), dataset: { preset: id },
        onclick: () => ctx.save({ picture: { ...values } }, `Picture: ${label}`) }, label);
    }));
    picNote.textContent = isNeutral(p) ? 'As shot. Pick a finish, or drag a slider (double-click a slider to reset it).' : `${describePicture(p)}. In the preview and every render; captions keep their colours.`;
    const place = captionPlace(ctx.project.look);
    size.value = place.size;
    ypos.value = place.y;
    sizeOut.textContent = `${Math.round(place.size * 100)}%`;
    yOut.textContent = yText(place.y);
    xpos.value = place.x;
    xOut.textContent = xText(place.x);
  }
  repaint();
  const row = (k) => h('label', { class: 'fin-row small' }, h('span', null, LABEL[k]), sliders[k], outs[k]);
  const el = h('details', { class: 'panel finishing', id: 'finishing', open: true },
    h('summary', { class: 'panel-title' }, 'Finishing touches'),
    h('div', { class: 'look-grid' },
      h('div', { class: 'look-col' },
        h('h3', { class: 'small strong' }, 'Picture'),
        presets,
        ...Object.keys(DEFAULT_PICTURE).map(row),
        picNote),
      h('div', { class: 'look-col' },
        h('h3', { class: 'small strong' }, 'Captions'),
        h('label', { class: 'fin-row small' }, h('span', null, 'Size'), size, sizeOut),
        h('label', { class: 'fin-row small' }, h('span', null, 'Height'), ypos, yOut),
        h('label', { class: 'fin-row small' }, h('span', null, 'Left – right'), xpos, xOut),
        h('div', { class: 'row-actions' }, h('button', { class: 'btn btn-small', type: 'button', id: 'cap-reset', onclick: () => ctx.save({ captionSize: 1, captionY: 0, captionX: 0 }, 'Captions back to their usual size and place') }, 'Usual size and place')),
        h('p', { class: 'small muted' }, 'This moves every caption. To style or move one caption on its own, select it on the tracks.'),
        h('p', { class: 'small muted' }, 'Title and end cards stay put. To trim a shot by a single frame, select it: the clip panel has frame-by-frame buttons.'))));
  return { el, repaint };
}
