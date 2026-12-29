// Quick Post: a recording in, a finished post out. Record (with a teleprompter), choose a
// file, or pick a recording you already have; choose a format and a length; one button.
// The run keeps going if you leave the screen, and the video lands on your Today shelf.

import { h, toast, select } from '../ui.js';
import { listAssets, get, put, getMeta, setMeta, getTimeline, assetsMap } from '../store.js';
import { now } from '../db.js';
import { state } from '../state.js';
import { FORMATS, LENGTHS, formatById } from '../posts.js';
import { STEPS, makePost, makeShorts, shortsAvailable, finishPost, prepareAhead } from '../autopilot.js';
import { listSeries, saveSeries, nextEpisode } from '../series.js';
import { EDIT_STYLES, DEFAULT_STYLE } from '../edit-styles.js';
import { TimelinePlayer } from '../preview.js';
import { importFiles } from './footage.js';
import { pickFiles } from './add.js';
import { openRecorder, recordingSupported } from './recorder.js';
import { postCard } from './post-ui.js';
import { blackPicture, blackPictureNotice } from './convert-ui.js';
import { hasClaudeKey } from '../ai-claude.js';
import { formatSeconds, formatTimecode } from '../time.js';
import { timelineDuration } from '../timeline.js';
import { MOODS } from '../soundtrack.js';
import { editLog, lengthChange } from '../edit-stats.js';

// The crew: who does each step, as an editor would say it.
const CREW = {
  transcribe: ['Transcriber', 'Listens to every word'],
  measure: ['Analyst', 'Measures pauses and loudness'],
  edit: ['Cutter', 'Picks the hook, cuts retakes and pauses'],
  assemble: ['Captions & sound', 'Captions, cards, music and effects'],
  render: ['Renderer', 'Makes the MP4 and checks it'],
  caption: ['Writer', 'Writes the post caption'],
};
const clock = (ms) => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

// The run in progress (it outlives the screen). listeners repaint whichever screen shows it.
// draft: an edit made with “watch it first”, waiting for you ({ projectId, edit }).
const run = { active: false, steps: new Map(), part: null, posts: [], draft: null, error: null, listeners: new Set(), startedAt: 0, log: [], stats: null };
const emit = () => run.listeners.forEach((fn) => fn());
export const quickRunning = () => run.active;
// The run engine, shared with the Make screen (make.js).
export { run as quickRun, start as startQuick, finish as finishQuick };
state.quickRunning = quickRunning;

// Where the screen was opened from: #quick?asset=…, ?idea=…, ?shorts=…
function params() {
  const q = location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

// About how long it takes here: transcription (if needed) + render, roughly.
function estimate(asset, lengthSec, count, transcribed) {
  const d = asset?.durationSec || 30;
  const sec = (transcribed ? 0 : 10 + d * 0.8) + 15 + count * (lengthSec * 0.6 + 8);
  return sec < 60 ? 'about a minute' : `about ${Math.round(sec / 60)} minutes`;
}

async function start(asset, opts) {
  run.active = true;
  run.steps = new Map(STEPS.map(([id]) => [id, { state: 'waiting', message: '' }]));
  run.part = null;
  run.posts = [];
  run.draft = null;
  run.error = null;
  run.startedAt = Date.now();
  run.log = [];
  run.stats = null;
  emit();
  const say = (who, text) => run.log.push({ t: Date.now() - run.startedAt, who, text });
  const onStep = (id, st, message, fraction, facts) => {
    const was = run.steps.get(id)?.state;
    run.steps.set(id, { state: st, message: message || '', fraction });
    const who = CREW[id]?.[0] || id;
    // The log: each crew member starting and finishing, and what the edit did.
    if (st !== was) {
      if (st === 'running') say(who, message || 'Started');
      else if (st === 'done' || st === 'skipped') say(who, message || 'Done');
    }
    if (facts) {
      run.stats = facts;
      for (const line of editLog(facts)) say('Editor', line);
    }
    emit();
  };
  try {
    if (opts.shorts > 1) {
      run.posts = await makeShorts(asset, { count: opts.shorts, formatId: opts.formatId, lengthSec: opts.lengthSec, action: opts.action, useClaude: opts.useClaude, sound: opts.sound, styleId: opts.styleId, seriesId: opts.seriesId, onStep, onPart: (i, n, seg) => {
        run.part = { i, n, title: seg.title };
        run.stats = null;
        run.log.push({ t: Date.now() - run.startedAt, who: 'Planner', text: `Post ${i + 1} of ${n}: “${seg.title}”` });
        for (const id of ['edit', 'assemble', 'render', 'caption']) run.steps.set(id, { state: 'waiting', message: '' });
        emit();
      } });
    } else {
      const made = await makePost(asset, { formatId: opts.formatId, lengthSec: opts.lengthSec, brief: opts.brief || '', action: opts.action, title: (opts.brief || '').split('\n')[0], useClaude: opts.useClaude, sound: opts.sound, styleId: opts.styleId, style: opts.style || null, look: opts.look || null, seriesId: opts.seriesId, template: opts.template || null, watchFirst: opts.watchFirst, onStep });
      if (made.draft) run.draft = { projectId: made.projectId, edit: made.edit };
      else run.posts = [made];
    }
    if (opts.ideaId) {
      const idea = await get('ideas', opts.ideaId);
      if (idea) await put('ideas', { ...idea, usedAt: now(), postIds: run.posts.map((p) => p.id) });
    }
    if (run.draft) toast('Your edit is ready to watch.', 'ok', 6000, location.hash.startsWith('#quick') ? null : { label: 'Watch', run: () => state.go(`quick?draft=${run.draft.projectId}`) });
    else toast(run.posts.length > 1 ? `${run.posts.length} posts are ready on your Today shelf.` : 'Your post is ready.', 'ok', 6000, location.hash.startsWith('#quick') ? null : { label: 'Open', run: () => state.go('today') });
  } catch (e) {
    console.error(e);
    run.error = e;
    toast(e.message, 'error', 9000);
  } finally {
    run.active = false;
    run.endedAt = Date.now();
    emit();
  }
}

// Makes the video of an edit you watched (with anything you fine-tuned in the editor).
async function finish(projectId) {
  if (run.active) return;
  run.active = true;
  run.error = null;
  run.posts = [];
  run.startedAt = Date.now();
  for (const id of ['render', 'caption']) run.steps.set(id, { state: 'waiting', message: '' });
  emit();
  try {
    run.posts = [await finishPost(projectId, { onStep: (id, st, message, fraction) => {
      run.steps.set(id, { state: st, message: message || '', fraction });
      if (st === 'done') run.log.push({ t: Date.now() - run.startedAt, who: CREW[id]?.[0] || id, text: message || 'Done' });
      emit();
    } })];
    run.draft = null;
    toast('Your post is ready.', 'ok', 6000, location.hash.startsWith('#quick') ? null : { label: 'Open', run: () => state.go('today') });
  } catch (e) {
    console.error(e);
    run.error = e;
    toast(e.message, 'error', 9000);
  } finally {
    run.active = false;
    run.endedAt = Date.now();
    emit();
  }
}

/** Your edit in a player, before the video file is made: watch it, make it, or fine-tune it. */
export async function watchPanel(projectId) {
  const project = await get('projects', projectId);
  const tl = await getTimeline(projectId);
  const amap = await assetsMap();
  const canvas = h('canvas', { class: 'preview-canvas watch-canvas', id: 'watch-canvas', 'aria-label': 'Your edit' });
  const time = h('span', { class: 'mono small', id: 'watch-time' });
  const total = Math.max(1, timelineDuration(tl));
  const playBtn = h('button', { class: 'btn btn-primary', id: 'watch-play', type: 'button' }, 'Play');
  const player = new TimelinePlayer({ canvas, project, timeline: tl, assets: amap, onTime: (f) => {
    time.textContent = `${formatTimecode(f, project.rate)} / ${formatTimecode(total, project.rate)}`;
    playBtn.textContent = player.playing ? 'Pause' : f >= total - 1 ? 'Watch again' : 'Play';
  } });
  player.setSize(300);
  playBtn.addEventListener('click', async () => {
    if (player.playing) {
      player.pause();
      playBtn.textContent = 'Play';
    } else {
      await player.play();
      playBtn.textContent = 'Pause';
    }
  });
  const makeBtn = h('button', { class: 'btn btn-primary btn-big', id: 'watch-make', type: 'button', onclick: () => { player.pause(); finish(projectId); } }, 'Looks good: make the video');
  const tuneBtn = h('button', { class: 'btn', id: 'watch-tune', type: 'button', onclick: () => { player.pause(); state.openProject(projectId, 'timeline'); } }, 'Fine-tune it first');
  const el = h('section', { class: 'panel watch-panel', id: 'watch', dataset: { project: projectId } },
    h('p', { class: 'eyebrow' }, 'Watch it first'),
    h('h2', { class: 'panel-title' }, project?.title || 'Your edit'),
    h('div', { class: 'watch-stage' }, canvas),
    h('div', { class: 'actions watch-controls' }, playBtn, time),
    h('p', { class: 'small muted' }, 'This is the edit as it will be, with sound. Nothing is made yet: when it looks right, make the video. Anything you change in the editor is in the video too.'),
    h('div', { class: 'actions' }, makeBtn, tuneBtn));
  await player.load();
  return { el, destroy: () => player.destroy() };
}

// The counters: what the edit has done so far.
function counters(st) {
  const box = (id, n, label) => h('div', { class: 'crew-count', dataset: { count: id } }, h('strong', null, st ? String(n) : '–'), h('span', { class: 'small muted' }, label));
  return h('div', { class: 'crew-counts', id: 'quick-counts' },
    box('cuts', st?.cuts, 'cuts'), box('captions', st?.captions, 'captions'), box('sfx', st?.sfx, 'sound effects'), box('graphics', (st?.animations || 0) + (st?.cards || 0) + (st?.graphics || 0), 'graphics'));
}

// "Edit done": the recording's length and the post's, and what was done to get there.
export function editDoneCard(post) {
  const st = post.edit;
  const len = lengthChange(st);
  return h('section', { class: 'panel edit-done', dataset: { post: post.id } },
    h('p', { class: 'eyebrow' }, 'Edit done'),
    h('p', { class: 'edit-done-len' }, h('strong', { class: 'mono' }, len.text), len.shorter ? h('span', { class: 'small muted' }, ` · ${len.shorter}% shorter`) : null),
    counters(st),
    st?.message ? h('p', { class: 'small edit-done-message' }, 'Main message: ', h('strong', null, `“${st.message}”`)) : '',
    h('ul', { class: 'small edit-done-log' }, ...editLog(st).map((l) => h('li', null, l))),
    st?.headline ? h('p', { class: 'small edit-done-headline' }, 'Headline: ', h('strong', null, `“${st.headline}”`),
      st.headlines?.length ? h('span', { class: 'muted' }, ` · other choices in the editor: ${st.headlines.map((x) => `“${x}”`).join(', ')}`) : '') : '',
    h('div', { class: 'actions' }, h('button', { class: 'btn btn-small', onclick: () => state.openProject(post.projectId, 'timeline') }, 'Open the edit to fine-tune it')));
}

export async function renderQuick(view) {
  const p = params();
  const assets = (await listAssets()).filter((a) => a.kind === 'video' && a.blobId && a.role !== 'music');
  const recordings = assets.filter((a) => a.role === 'source').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const idea = p.idea ? await get('ideas', p.idea) : null;
  const hasKey = await hasClaudeKey();
  let chosen = assets.find((a) => a.id === (p.asset || p.shorts)) || null;
  let formatId = await getMeta('quickFormat', 'tip');
  let lengthSec = Number(await getMeta('quickLength', formatById(formatId).lengthSec));
  const series = await listSeries();
  let seriesId = await getMeta('quickSeries', null);
  if (!series.some((s) => s.id === seriesId)) seriesId = null;
  let watching = null;
  // Opened to watch an edit that is waiting (from Today).
  if (p.draft && !run.active) {
    const d = await get('projects', p.draft);
    if (d?.quickDraft) {
      run.draft = { projectId: d.id, edit: d.quickDraft.edit };
      run.posts = [];
      run.error = null;
    }
  }

  const picked = h('div', { class: 'quick-picked' });
  const lib = select([['', recordings.length ? 'Or pick a recording you have…' : 'No recordings yet'], ...recordings.map((a) => [a.id, `${a.title} · ${formatSeconds(a.durationSec)}`])], chosen?.id || '', { id: 'quick-library', 'aria-label': 'Pick a recording you already have', disabled: !recordings.length });
  const recBtn = h('button', { class: 'btn btn-primary', id: 'quick-record', type: 'button', disabled: !recordingSupported() }, idea ? 'Record it now' : 'Record now');
  const fileBtn = h('button', { class: 'btn', id: 'quick-file', type: 'button' }, 'Choose a video');
  const importing = h('p', { class: 'muted small', 'aria-live': 'polite' });

  const formats = h('div', { class: 'choice-row', role: 'radiogroup', 'aria-label': 'Format' });
  const lengths = h('div', { class: 'choice-row', role: 'radiogroup', 'aria-label': 'Length' });
  const formatHint = h('p', { class: 'muted small' });
  const brief = h('input', { type: 'text', id: 'quick-brief', placeholder: 'Optional: a title for the opening card, e.g. “3 lighting mistakes”', value: idea?.text?.split('\n')[0] || '' });
  const action = h('input', { type: 'text', id: 'quick-action', placeholder: 'Optional, e.g. Follow for part 2 · Link in bio', value: await getMeta('quickAction', '') });
  action.addEventListener('change', () => setMeta('quickAction', action.value.trim()));
  const actionRow = h('div', { class: 'quick-action' }, h('label', { class: 'small quick-label', for: 'quick-action' }, 'End with'), action);
  const useClaude = h('input', { type: 'checkbox', id: 'quick-claude', checked: hasKey, disabled: !hasKey });
  // Music in the mood of the post and sound effects, under your voice.
  const soundSel = select([['auto', 'Music to fit the video + sound effects'], ...MOODS.map((m) => [m.id, `${m.label} music + sound effects`]), ['off', 'No music or sound effects']], await getMeta('quickSound', 'auto'), { id: 'quick-sound', 'aria-label': 'Music and sound effects' });
  soundSel.addEventListener('change', () => setMeta('quickSound', soundSel.value));
  const soundOpt = () => (soundSel.value === 'off' ? false : soundSel.value === 'auto' ? null : soundSel.value);
  // Your series: one tap sets the kind of post, its length, style, music and ending.
  const seriesRow = h('div', { class: 'choice-row series-row', role: 'radiogroup', 'aria-label': 'Series', id: 'quick-series' });
  const episode = h('p', { class: 'small muted', id: 'quick-episode' });
  const styleSel = select([['', 'My editing style (or the talking-head one)'], ...EDIT_STYLES.map((s) => [s.id, s.name])], await getMeta('quickStyle', ''), { id: 'quick-style', 'aria-label': 'Editing style' });
  styleSel.addEventListener('change', () => setMeta('quickStyle', styleSel.value));
  const watchFirst = h('input', { type: 'checkbox', id: 'quick-watch', checked: await getMeta('quickWatch', true) });
  watchFirst.addEventListener('change', () => setMeta('quickWatch', watchFirst.checked));
  const watchRow = h('label', { class: 'check quick-watch' }, watchFirst, ' Let me watch the edit before the video is made');
  const seriesName = h('input', { type: 'text', id: 'series-name', maxlength: 40, placeholder: 'e.g. Leg day Mondays', 'aria-label': 'Series name' });
  const saveSeriesBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'series-save' }, 'Save these choices as a series');
  saveSeriesBtn.addEventListener('click', async () => {
    try {
      const s = await saveSeries(seriesName.value, { formatId, lengthSec, styleId: styleSel.value || null, sound: soundSel.value, action: action.value.trim() });
      series.splice(0, series.length, ...(await listSeries()));
      seriesId = s.id;
      await setMeta('quickSeries', s.id);
      seriesName.value = '';
      toast(`Saved the series “${s.label}”.`, 'ok');
      paintChoices();
    } catch (e) {
      toast(e.message, 'error');
    }
  });
  const shortsSel = select([['1', 'One post'], ['2', '2 posts'], ['3', '3 posts'], ['4', '4 posts'], ['5', '5 posts']], p.shorts ? '3' : '1', { id: 'quick-shorts', 'aria-label': 'How many posts from this recording' });
  const shortsRow = h('div', { class: 'quick-shorts' }, h('label', { for: 'quick-shorts' }, 'From this recording, make '), shortsSel, h('span', { class: 'muted small' }, ' (the strongest parts, each its own post)'));
  const goBtn = h('button', { class: 'btn btn-primary btn-big', id: 'quick-go', type: 'button' }, 'Make my video');
  const eta = h('p', { class: 'muted small' });
  const progress = h('section', { class: 'panel quick-progress', 'aria-live': 'polite' });
  const results = h('section', { class: 'quick-results' });

  async function paintSeries() {
    seriesRow.replaceChildren(
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(!seriesId), class: `choice${!seriesId ? ' is-on' : ''}`, dataset: { series: '' }, onclick: async () => {
        seriesId = null;
        await setMeta('quickSeries', null);
        paintChoices();
      } }, 'No series'),
      ...series.map((s) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(s.id === seriesId), class: `choice${s.id === seriesId ? ' is-on' : ''}`, dataset: { series: s.id }, title: s.hint || '', onclick: async () => {
        seriesId = s.id;
        // The series' choices, all at once.
        if (s.formatId) formatId = s.formatId;
        if (s.lengthSec) lengthSec = Number(s.lengthSec);
        if (s.sound) soundSel.value = s.sound;
        if (s.action != null) action.value = s.action;
        styleSel.value = s.styleId || '';
        await Promise.all([setMeta('quickSeries', s.id), setMeta('quickFormat', formatId), setMeta('quickLength', lengthSec), setMeta('quickSound', soundSel.value), setMeta('quickAction', action.value), setMeta('quickStyle', styleSel.value)]);
        paintChoices();
      } }, `${s.emoji || ''} ${s.label}`.trim())));
    const s = series.find((x) => x.id === seriesId);
    episode.textContent = s ? `Episode ${await nextEpisode(s.id)} of “${s.label}”. ${s.hint || ''}` : 'Pick a series to set everything below in one tap.';
  }

  function paintChoices() {
    paintSeries();
    formats.replaceChildren(...FORMATS.map((f) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(f.id === formatId), class: `choice${f.id === formatId ? ' is-on' : ''}`, dataset: { format: f.id }, onclick: async () => {
      formatId = f.id;
      lengthSec = f.lengthSec;
      await setMeta('quickFormat', formatId);
      await setMeta('quickLength', lengthSec);
      paintChoices();
    } }, f.label)));
    lengths.replaceChildren(...LENGTHS.map((n) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === lengthSec), class: `choice${n === lengthSec ? ' is-on' : ''}`, dataset: { length: n }, onclick: async () => {
      lengthSec = n;
      await setMeta('quickLength', n);
      paintChoices();
    } }, `${n}s`)));
    formatHint.textContent = formatById(formatId).hint;
    actionRow.hidden = formatById(formatId).goal === 'tidy';
    paintPicked();
  }

  async function paintPicked() {
    picked.replaceChildren();
    if (!chosen) {
      picked.append(h('p', { class: 'muted' }, 'No recording chosen yet.'));
      goBtn.disabled = true;
      shortsRow.hidden = true;
      eta.textContent = '';
      return;
    }
    const transcribed = !!(await get('transcripts', chosen.id));
    picked.append(h('div', { class: 'quick-chosen' },
      h('strong', null, chosen.title),
      h('span', { class: 'muted small mono' }, ` ${formatSeconds(chosen.durationSec)}${transcribed ? ' · transcribed' : ''}`)));
    // Converts on its own; the button unlocks when the picture plays.
    if (blackPicture(chosen)) picked.append(blackPictureNotice([chosen], async (next) => {
      if (chosen?.id !== next.id) return;
      chosen = next;
      paintPicked();
    }, { where: ' in this browser' }));
    const can = shortsAvailable(chosen, lengthSec);
    shortsRow.hidden = can < 2;
    if (can < 2) shortsSel.value = '1';
    for (const o of shortsSel.options) o.disabled = Number(o.value) > Math.max(1, can);
    goBtn.disabled = run.active || blackPicture(chosen);
    // Listening and measuring start now, while you choose the rest: Make picks them up.
    if (!run.active && !blackPicture(chosen)) prepareAhead(chosen);
    const many = Number(shortsSel.value) > 1;
    watchRow.hidden = many;
    goBtn.textContent = many ? `Make ${shortsSel.value} videos` : watchFirst.checked ? 'Make my edit' : 'Make my video';
    eta.textContent = `Takes ${estimate(chosen, lengthSec, Number(shortsSel.value), transcribed)}. You can leave this screen; keep the app open.`;
  }

  async function addTake(files, how) {
    if (!files?.length) return;
    importing.textContent = how === 'record' ? 'Saving your take…' : 'Adding the video…';
    recBtn.disabled = fileBtn.disabled = true;
    const [a] = await importFiles([files[0]], 'source', null, (f, pct, m) => (importing.textContent = `${m || 'Adding'} (${Math.round(pct)}%)`));
    recBtn.disabled = !recordingSupported();
    fileBtn.disabled = false;
    importing.textContent = '';
    if (!a) {
      toast('That video could not be added.', 'error');
      return;
    }
    chosen = a;
    lib.append(h('option', { value: a.id }, `${a.title} · ${formatSeconds(a.durationSec)}`));
    lib.value = a.id;
    lib.disabled = false;
    paintPicked();
  }

  recBtn.addEventListener('click', async () => addTake([await openRecorder({ script: idea?.script || idea?.text || '', title: idea?.text?.split('\n')[0] || 'Quick post' })].filter(Boolean), 'record'));
  fileBtn.addEventListener('click', async () => addTake(await pickFiles({ accept: 'video/*', multiple: false }), 'file'));
  lib.addEventListener('change', () => {
    chosen = assets.find((a) => a.id === lib.value) || null;
    paintPicked();
  });
  shortsSel.addEventListener('change', paintPicked);
  watchFirst.addEventListener('change', paintPicked);
  goBtn.addEventListener('click', () => {
    if (!chosen || run.active) return;
    results.replaceChildren();
    watching?.destroy();
    watching = null;
    start(chosen, { formatId, lengthSec, brief: brief.value.trim(), action: actionRow.hidden ? '' : action.value.trim(), useClaude: useClaude.checked, sound: soundOpt(), shorts: Number(shortsSel.value), ideaId: idea?.id || null, styleId: styleSel.value || null, seriesId, watchFirst: watchFirst.checked && Number(shortsSel.value) === 1 });
  });

  async function paintRun() {
    if (!run.active && !run.posts.length && !run.error && !run.draft) {
      progress.hidden = true;
      return;
    }
    // An edit to watch: the player, then the button that makes the video.
    if (!run.active && run.draft && !run.error && results.dataset.draft !== run.draft.projectId) {
      results.dataset.draft = run.draft.projectId;
      watching?.destroy();
      results.replaceChildren();
      const proj = await get('projects', run.draft.projectId);
      if (proj?.quickDraft) {
        results.append(editDoneCard({ id: proj.id, projectId: proj.id, edit: run.draft.edit || proj.quickDraft.edit }));
        watching = await watchPanel(proj.id);
        results.append(watching.el);
        results.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
    }
    if (run.active && results.dataset.draft) {
      watching?.destroy();
      watching = null;
      delete results.dataset.draft;
      results.replaceChildren();
    }
    progress.hidden = false;
    const total = STEPS.length;
    const doneN = [...run.steps.values()].filter((s) => s.state === 'done').length;
    // (replaceChildren would print a null as the word "null": leave the empty parts out.)
    progress.replaceChildren(...[
      h('h2', { class: 'panel-title' }, run.active ? (run.part ? `Making post ${run.part.i + 1} of ${run.part.n}: “${run.part.title}”` : 'Making your video') : run.error ? 'Stopped' : run.draft ? 'Your edit is ready: watch it below' : 'Done'),
      h('div', { class: 'guide-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': doneN }, h('span', { style: `width:${(doneN / total) * 100}%` })),
      h('p', { class: 'small muted mono quick-clock', id: 'quick-clock' }, `${run.active ? 'Working' : 'Took'} ${clock((run.active ? Date.now() : run.endedAt || Date.now()) - run.startedAt)}`),
      // The crew at work: each step is someone, with what they're doing right now.
      h('ol', { class: 'quick-steps crew', id: 'quick-crew' }, STEPS.map(([id, label]) => {
        const s = run.steps.get(id) || { state: 'waiting' };
        const [who, does] = CREW[id] || [label, ''];
        return h('li', { class: `quick-step crew-card is-${s.state}`, dataset: { step: id } },
          h('span', { class: 'quick-dot crew-avatar', 'aria-hidden': 'true' }, s.state === 'done' ? '✓' : who.charAt(0)),
          h('span', { class: 'crew-text' },
            h('strong', null, who), h('span', { class: 'small muted crew-does' }, ` · ${label}`),
            h('span', { class: 'small crew-now' }, s.state === 'waiting' ? does : `${s.message || (s.state === 'done' ? 'Done' : 'Working')}${s.state === 'running' && s.fraction ? ` (${Math.round(s.fraction * 100)}%)` : ''}`),
            s.state === 'running' && s.fraction ? h('span', { class: 'crew-bar' }, h('span', { style: `width:${Math.round(s.fraction * 100)}%` })) : null));
      })),
      counters(run.stats),
      run.log.length ? h('details', { class: 'quick-log', id: 'quick-log', open: true },
        h('summary', { class: 'small' }, `What the editor did (${run.log.length})`),
        h('ol', { class: 'small mono' }, ...run.log.slice(-40).map((l) => h('li', null, h('span', { class: 'muted' }, clock(l.t)), ' ', h('strong', null, l.who), ' ', l.text)))) : null,
      run.error ? h('div', { class: 'panel-inner' },
        h('p', { class: 'error-text' }, run.error.message),
        run.error.projectId ? h('button', { class: 'btn btn-small', onclick: () => state.openProject(run.error.projectId, 'qa') }, 'Open the edit to fix it') : null) : null,
    ].filter(Boolean));
    goBtn.disabled = run.active || !chosen;
    if (!run.active && run.posts.length && !results.childElementCount) {
      results.append(h('h2', { class: 'section-title' }, run.posts.length > 1 ? 'Your posts' : 'Your post'));
      for (const post of run.posts) {
        const fresh = await get('posts', post.id);
        if (!fresh) continue;
        if (fresh.edit) results.append(editDoneCard(fresh));
        results.append(await postCard(fresh, { onChange: () => state.go('today') }));
      }
      results.append(h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => state.go('today') }, 'See all ready posts'),
        h('button', { class: 'btn', onclick: () => {
          run.posts = [];
          run.error = null;
          results.replaceChildren();
          paintRun();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } }, 'Make another')));
      results.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }

  view.append(...[
    h('header', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow' }, 'One tap'), h('h1', null, 'Quick Post'))),
    idea ? h('section', { class: 'panel callout-soft' }, h('p', { class: 'small' }, h('strong', null, 'Your idea: '), idea.text), idea.script ? h('p', { class: 'small muted' }, 'Its script is on the teleprompter when you record.') : null) : null,
    h('section', { class: 'panel quick-card' },
      h('h2', { class: 'panel-title' }, '1. Your recording'),
      h('div', { class: 'actions' }, recBtn, fileBtn, lib),
      !recordingSupported() ? h('p', { class: 'muted small' }, 'This browser can\'t record here. Record with your camera app, then choose the file.') : null,
      importing,
      picked),
    h('section', { class: 'panel quick-card' },
      h('h2', { class: 'panel-title' }, '2. What kind of post'),
      h('p', { class: 'small quick-label' }, 'Your series'), seriesRow, episode,
      h('p', { class: 'small quick-label' }, 'Kind of post'),
      formats, formatHint,
      actionRow,
      h('p', { class: 'small quick-label' }, 'Length'), lengths,
      shortsRow,
      h('details', { class: 'quick-more' }, h('summary', null, 'More options'),
        h('div', { class: 'form' },
          h('label', { class: 'small', for: 'quick-brief' }, 'Opening title card'), brief,
          h('label', { class: 'small', for: 'quick-sound' }, 'Sound'), soundSel,
          h('label', { class: 'small', for: 'quick-style' }, 'Editing style'), styleSel,
          h('div', { class: 'row series-save' }, seriesName, saveSeriesBtn),
          h('label', { class: 'check' }, useClaude, hasKey ? ' Let Claude direct the edit and write the caption' : ' Let Claude direct (add your key in Settings to use this)'),
          h('p', { class: 'muted small' }, 'Without Claude, the app edits toward the kind of post you picked: it opens on the strongest line, keeps whole sentences, cuts greetings, asides, pauses and retakes, ends on your call to action, and writes the caption from what you said.')))),
    h('section', { class: 'panel quick-card quick-go' }, watchRow, goBtn, eta),
    progress,
    results,
  ].filter(Boolean));
  paintChoices();
  paintRun();
  const listener = () => paintRun();
  run.listeners.add(listener);
  // The clock ticks while it works.
  const tick = setInterval(() => {
    const c = view.querySelector('#quick-clock');
    if (c && run.active) c.textContent = `Working ${clock(Date.now() - run.startedAt)}`;
  }, 1000);
  if (p.shorts && chosen) shortsSel.value = String(Math.min(3, Math.max(1, shortsAvailable(chosen, lengthSec))));
  paintPicked();
  return () => {
    run.listeners.delete(listener);
    clearInterval(tick);
    watching?.destroy();
  };
}
