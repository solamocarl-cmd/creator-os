import { h, chip, field, select, dialog, confirmDialog, toast, emptyState, fmtDate, fmtAgo } from '../ui.js';
import {
  get, put, listAssets, assetsMap, saveProject, deleteProject, getTimeline, saveTimeline, listBlueprints,
  blueprintSuggestions, recordFeedback, createBlueprint, saveTimelineVersion, listTimelineVersions, projectStage, byIndex, alignedTranscripts,
  activeDna,
  saveDnaVersion,
} from '../store.js';
import { applyAutoCaptions } from '../words.js';
import { uid, frameUrl } from '../db.js';
import { runJob } from '../jobs.js';
import {
  formatTimecode, parseTime, framesToSeconds, secondsToFrames, convertFrames, rateLabel, rateKey, parseRateKey, sameRate,
  FIT_MODES, aspectSize, placeRect,
} from '../time.js';
import { clipFraming, splitIn } from '../preview.js';
import {
  TRACKS, trackInfo, withAllTracks, getTrack, findClip, clipEnd, sourceDuration, timelineDuration, rippleMain, convertTimelineRate, checkTimeline, sortTrack, removeMainClip,
} from '../timeline.js';
import { DIRECTIONS, suggestionsToTimeline } from '../blueprint.js';
import { buildSoundtrack, soundOf, freshSoundtrack, soundtrackStale, autoMood } from '../soundtrack-build.js';
import { clipPreview, musicPreview } from './blueprint-preview.js';
import { MOODS, themeFor } from '../soundtrack.js';
import { CAPTION_STYLES, ACCENTS, lookOf, lookFor, captionKeys, KIND_MOOD, CAPTION_FONTS, CAPTION_INKS, cleanCaptionStyle, captionPlace, CAPTION_X_RANGE, CAPTION_Y_RANGE, CAPTION_SIZE_RANGE, TRANSITIONS } from '../look.js';
import { TimelinePlayer } from '../preview.js';
import { ADDONS, ADDON_THUMBS, DEFAULT_ACCENT, addonById, addonPlacement, addonFrame, sheetCell, loadAddon, loadLayers, drawLayers, suggestAddons } from '../addons.js';
import { aspectPicker, RATE_OPTIONS } from './projects.js';
import { state } from '../state.js';
import { blackPicture, blackPictureNotice, conversionState, whileShown } from './convert-ui.js';
import { goalFields } from './goal-ui.js';
import { goalById } from '../goals.js';
import { editorNotesPanel, finishingPanel } from './editor-ai.js';
import { trimClip } from '../review.js';
import { safeZonesBar, mixerPanel, revisionsPanel, headlinePanel } from './editor-tools.js';
import { importFiles } from './footage.js';
import { findFocus } from '../face.js';
import { createTrackView } from './track-view.js';
import { splitClip, deleteClip, duplicateClip, trimClip as trimEdge } from '../edit-ops.js';
import { ICONS, iconFor } from '../icons.js';
import { FADE_CHOICES } from '../mix.js';

const TABS = [['overview', 'Overview'], ['blueprint', 'Blueprint'], ['timeline', 'Timeline'], ['qa', 'QA']];
const ACTION_LABEL = { cut: 'Hook', main_clip: 'Main shot', broll: 'B-roll', caption: 'Caption', captions: 'Captions', graphic: 'Graphic', transition: 'Transition', audio: 'Audio', note: 'Note' };
const STATUS_KIND = { pending: 'waiting', approved: 'done', modified: 'working', rejected: 'error' };

// A timecode text input that commits whole frames.
function timeInput(frames, rate, onCommit, attrs = {}) {
  const input = h('input', { type: 'text', inputmode: 'decimal', class: 'mono tc-input', value: frames === null || frames === undefined ? '' : formatTimecode(frames, rate), spellcheck: 'false', ...attrs });
  input.addEventListener('change', () => {
    const f = parseTime(input.value, rate);
    if (f === null || f < 0) {
      input.setAttribute('aria-invalid', 'true');
      toast('Use HH:MM:SS:FF, M:SS.ss, or seconds.', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    input.value = formatTimecode(f, rate);
    onCommit(f);
  });
  return input;
}

function assetOptions(assets, track) {
  const list = assets.filter((a) => a.blobId && (track === 'audio' ? true : a.kind === 'video'));
  const order = track === 'main' ? ['source', 'broll', 'reference', 'music'] : track === 'broll' ? ['broll', 'source', 'reference', 'music'] : ['music', 'source', 'broll', 'reference'];
  list.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  return [['', track === 'main' ? 'Choose footage' : 'No footage yet'], ...list.map((a) => [a.id, `${a.title}${a.role === 'reference' ? ' (reference, analysis only)' : ''}`])];
}

// Footage choices for a cutaway: the clips that fit what is said first (best first, with how
// well they match), then the rest of the library.
function matchOptions(assets, alts, track, picked = null) {
  const ids = new Set(alts.map((x) => x.assetId));
  const byId = new Map(assets.map((a) => [a.id, a]));
  const rest = assetOptions(assets, track).filter(([id]) => id && !ids.has(id));
  return [
    ['', 'No footage'],
    ...alts.map((x, i) => [x.assetId, `${i === 0 ? '★ Best match' : 'Also fits'}: ${byId.get(x.assetId).title} (${Math.round(x.score * 100)})${i > 0 && x.assetId === picked ? ' · picked for variety' : ''}`]),
    ...rest.map(([id, label]) => [id, `Other: ${label}`]),
  ];
}

function matchLine(s, a, amap) {
  const best = s.alts[0];
  const others = s.alts.filter((x) => x.assetId !== a.id && amap.get(x.assetId)).slice(0, 2).map((x) => `“${amap.get(x.assetId).title}” ${Math.round(x.score * 100)}`);
  const chosen = s.alts.find((x) => x.assetId === a.id);
  const why = best.assetId === a.id ? 'Best match'
    : s.varied === best.assetId && s.status === 'pending' ? `Picked so “${amap.get(best.assetId)?.title}” (the best match, ${Math.round(best.score * 100)}) isn't shown twice in a row`
      : chosen ? 'Your pick' : 'Your pick (not matched)';
  return `${why} for “${s.said || 'what you say here'}”${chosen ? ` (${Math.round(chosen.score * 100)})` : ''}.${others.length ? ` Also fits: ${others.join(', ')}.` : ''} Choose another under Edit.`;
}

// What is said in a blueprint (its opening line, message and topic), for the music mood.
function saidText(bp) {
  const sm = bp?.summary || {};
  return [sm.hook?.text, sm.focus?.message?.text, ...(sm.focus?.about || [])].filter(Boolean).join(' ');
}

export async function renderProject(view, { rerender }) {
  const project = state.projectId ? await get('projects', state.projectId) : null;
  if (!project) {
    view.append(emptyState('No project open', 'Open a project from the Projects screen.', h('a', { class: 'btn btn-primary', href: '#projects' }, 'Go to projects')));
    return;
  }
  let tab = TABS.some(([id]) => id === state.projectTab) ? state.projectTab : 'overview';
  const stageEl = h('span', null, (await projectStage(project)).label);
  const tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Project sections' });
  const body = h('div', { class: 'tab-body', role: 'tabpanel' });
  let disposeTab = null;

  view.append(
    h('header', { class: 'page-head' },
      h('div', null,
        h('p', { class: 'eyebrow' }, h('a', { href: '#projects' }, 'Projects'), ' / ', stageEl),
        h('h1', null, project.title),
        h('p', { class: 'muted small mono' }, `${project.aspect} · ${project.width}×${project.height} · ${rateLabel(project.rate)}`))),
    tabBar,
    body,
  );

  async function show(id) {
    tab = id;
    state.projectTab = id;
    for (const b of tabBar.children) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    }
    if (disposeTab) disposeTab();
    disposeTab = null;
    body.replaceChildren();
    projectStage(project).then((st) => (stageEl.textContent = st.label));
    const fn = { overview: overviewTab, blueprint: blueprintTab, timeline: timelineTab, qa: qaTab }[id];
    disposeTab = (await fn(body, project, { show, rerender })) || null;
  }
  for (const [id, label] of TABS) {
    tabBar.append(h('button', { role: 'tab', class: 'tab', dataset: { tab: id }, onclick: () => show(id), onkeydown: (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = TABS.findIndex(([t]) => t === tab);
      const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
      show(next).then(() => tabBar.querySelector(`[data-tab="${next}"]`).focus());
    } }, label));
  }
  await show(tab);
  return () => disposeTab && disposeTab();
}

// ---- Overview -------------------------------------------------------------------------

async function overviewTab(body, project, { rerender }) {
  const assets = await listAssets();
  const videos = assets.filter((a) => a.kind === 'video');
  const title = h('input', { type: 'text', value: project.title, id: 'ov-title' });
  const notes = h('textarea', { rows: 3, id: 'ov-notes' }, project.notes || '');
  const goal = goalFields(project.goal, { idPrefix: 'ov-goal' });
  const aspect = aspectPicker(project.aspect, { id: 'ov-aspect', video: assets.find((a) => a.id === project.sourceAssetId) });
  const fit = select(FIT_MODES, project.fit || 'fill', { id: 'ov-fit' });
  const rate = select(RATE_OPTIONS.some(([k]) => k === rateKey(project.rate)) ? RATE_OPTIONS : [[rateKey(project.rate), rateLabel(project.rate)], ...RATE_OPTIONS], rateKey(project.rate), { id: 'ov-rate' });
  const source = select([['', 'None'], ...videos.map((a) => [a.id, a.title])], project.sourceAssetId || '', { id: 'ov-source' });
  const reference = select([['', 'None'], ...videos.map((a) => [a.id, a.title]), ...assets.filter((a) => a.kind === 'link').map((a) => [a.id, `${a.title} (link)`])], project.referenceAssetId || '', { id: 'ov-ref' });
  const tl = await getTimeline(project.id);
  const versions = await listTimelineVersions(project.id);
  const bps = await listBlueprints(project.id);
  const renders = await byIndex('renders', 'projectId', project.id);

  body.append(
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, 'Timeline length'), h('span', { class: 'stat-value mono' }, formatTimecode(timelineDuration(tl), project.rate))),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, 'Clips'), h('span', { class: 'stat-value' }, String(tl.tracks.reduce((s, t) => s + t.clips.length, 0)))),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, 'Saved versions'), h('span', { class: 'stat-value' }, String(versions.length))),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, 'Blueprints'), h('span', { class: 'stat-value' }, String(bps.length))),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, 'Render reports'), h('span', { class: 'stat-value' }, String(renders.length)))),
    h('section', { class: 'panel' },
      h('div', { class: 'form' },
        field('Title', title),
        field('Notes', notes, 'The first line becomes the title card. Words here also pick matching B-roll.'),
        goal.el,
        h('div', { class: 'row-2' }, field('Format', aspect, 'Any ratio. You can also change it next to the preview on the Timeline.'), field('Frame rate', rate, 'Changing it converts every timeline position to the new rate.')),
        field('Pictures that don’t match the format', fit),
        h('div', { class: 'row-2' }, field('Original recording', source), field('Reference', reference, 'Used for measurement only.'))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-primary', onclick: save }, 'Save changes'),
        h('button', { class: 'btn', onclick: async () => {
          project.archived = !project.archived;
          await saveProject(project);
          toast(project.archived ? 'Archived' : 'Restored from archive');
          rerender();
        } }, project.archived ? 'Unarchive' : 'Archive'),
        h('button', { class: 'btn btn-danger-ghost', onclick: async () => {
          if (!(await confirmDialog(`Delete “${project.title}”, its blueprints, timeline, versions and render reports? Your footage stays in the library, and your approve/reject history is kept for Editing DNA.`, { confirm: 'Delete project' }))) return;
          await deleteProject(project);
          state.projectId = null;
          toast('Project deleted');
          state.go('projects');
        } }, 'Delete project'))),
  );

  async function save() {
    const newRate = parseRateKey(rate.value);
    if (!sameRate(newRate, project.rate)) {
      const ok = await confirmDialog(`Convert the timeline from ${rateLabel(project.rate)} to ${rateLabel(newRate)}? Positions are converted exactly and rounded once. Source in/out points don't change.`, { confirm: 'Convert', kind: 'primary', title: 'Change frame rate' });
      if (!ok) return;
      const cur = await getTimeline(project.id);
      await saveTimeline(convertTimelineRate(cur, project.rate, newRate));
      for (const bp of await listBlueprints(project.id)) {
        if (bp.status === 'superseded') continue;
        for (const s of await blueprintSuggestions(bp.id)) {
          const start = convertFrames(s.start || 0, project.rate, newRate);
          const end = convertFrames((s.start || 0) + (s.duration || 0), project.rate, newRate);
          await put('suggestions', { ...s, start, duration: Math.max(s.duration ? 1 : 0, end - start) });
        }
      }
      project.rate = newRate;
    }
    Object.assign(project, { title: title.value.trim() || project.title, notes: notes.value, goal: goal.value(), aspect: aspect.value || project.aspect, fit: fit.value, sourceAssetId: source.value || null, referenceAssetId: reference.value || null });
    await saveProject(project);
    toast('Saved');
    rerender();
  }
}

// ---- Blueprint ------------------------------------------------------------------------

async function blueprintTab(body, project, { show }) {
  const bps = await listBlueprints(project.id);
  const assets = await listAssets();
  const amap = new Map(assets.map((a) => [a.id, a]));
  if (!bps.length) {
    const src = project.sourceAssetId ? amap.get(project.sourceAssetId) : null;
    body.append(emptyState('No blueprint yet',
      'A blueprint is a list of suggested shots, B-roll, captions and audio that you approve or reject one by one. Make one in the Reference Lab, or quickly from your Editing DNA.',
      h('div', { class: 'actions center' },
        h('a', { class: 'btn btn-primary', href: '#reference' }, 'Open Reference Lab'),
        h('button', { class: 'btn', disabled: !src, title: src ? '' : 'Set an original recording in Overview first', onclick: async () => {
          try {
            await runJob({ station: 'director', type: 'blueprint', label: `Blueprint for ${project.title}`, projectId: project.id }, async () => {
              const bp = await createBlueprint(project, { source: src, direction: 'dna', brief: project.notes || '' });
              return { summary: `Blueprint v${bp.version} ready for review` };
            });
            show('blueprint');
          } catch (e) {
            toast(e.message, 'error', 6000);
          }
        } }, src ? `Quick blueprint from “${src.title}”` : 'Quick blueprint (needs a recording)'))));
    return;
  }
  let current = bps.find((b) => b.status !== 'superseded') || bps[0];
  const versionSel = select(bps.map((b) => [b.id, `Version ${b.version}${b.status === 'superseded' ? ' (older)' : ''} · ${fmtDate(b.createdAt)}`]), current.id, { id: 'bp-version', 'aria-label': 'Blueprint version' });
  const filterSel = select([['all', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['modified', 'Modified'], ['rejected', 'Rejected']], 'all', { id: 'bp-filter', 'aria-label': 'Filter suggestions' });
  const head = h('div');
  const list = h('ol', { class: 'suggestions' });
  const foot = h('div', { class: 'sticky-actions' });
  body.append(h('div', { class: 'toolbar' }, versionSel, filterSel), head, list, foot);
  let suggestions = [];
  let srcAnalysis = null;

  versionSel.addEventListener('change', async () => {
    current = bps.find((b) => b.id === versionSel.value);
    await load();
  });
  filterSel.addEventListener('change', paintList);

  async function load() {
    suggestions = await blueprintSuggestions(current.id);
    srcAnalysis = current.sourceAssetId ? await get('analyses', current.sourceAssetId) : null;
    paintHead();
    paintList();
  }

  const readOnly = () => current.status === 'superseded';

  function paintHead() {
    const counts = { pending: 0, approved: 0, modified: 0, rejected: 0 };
    for (const s of suggestions) if (decidable(s)) counts[s.status] = (counts[s.status] || 0) + 1;
    const dir = DIRECTIONS.find((d) => d.id === current.direction);
    const ref = current.referenceAssetId ? amap.get(current.referenceAssetId) : null;
    head.replaceChildren(h('section', { class: 'panel' },
      h('div', { class: 'panel-head' },
        h('h2', { class: 'panel-title' }, `Blueprint version ${current.version}`),
        chip(current.status === 'superseded' ? 'Older version' : current.status === 'applied' ? 'Sent to timeline' : 'In review', current.status === 'superseded' ? 'idle' : current.status === 'applied' ? 'done' : 'waiting')),
      h('p', null, `${dir ? dir.label : 'Editing DNA'}${ref ? ` · reference “${ref.title}”` : ''} · Editing DNA version ${current.dnaVersion}.`),
      h('p', { class: 'muted small' }, [
        `About ${current.summary.totalSec.toFixed(1)}s long. Shots aim for ${current.summary.shotSec.toFixed(1)}s, from ${current.summary.shotWhy}.`,
        current.summary.silenceNote ? ` ${current.summary.silenceNote}.` : '',
        current.sourceMeasured ? '' : ' The recording wasn’t measured, so pauses and the hook weren’t detected. Measure it in the Reference Lab for a tighter plan.',
      ].join('')),
      current.summary.goal ? h('p', { class: 'small' }, h('strong', null, 'Cut toward: '), `${goalById(current.summary.goal)?.label || current.summary.goal}${current.goal?.action ? `, ending on “${current.goal.action}”` : ''}. ${current.summary.kept != null ? `${current.summary.kept} line${current.summary.kept === 1 ? '' : 's'} kept${current.summary.dropped?.length ? `, ${current.summary.dropped.length} left out (see the Edit note below)` : ''}.` : ''}`) : null,
      current.summary.focus?.about?.length ? h('p', { class: 'small', id: 'bp-about' }, h('strong', null, 'About: '), current.summary.focus.about.map((x) => `“${x}”`).join(', ')) : null,
      current.summary.focus?.message?.text ? h('p', { class: 'small', id: 'bp-message' }, h('strong', null, 'Main message: '), `“${current.summary.focus.message.text}”`) : null,
      current.summary.hook?.text ? h('p', { class: 'small' }, h('strong', null, current.summary.hook.ai ? 'Opening line (chosen by Claude): ' : 'Opening line: '), `“${current.summary.hook.text}”`, current.summary.hook.why && !current.summary.hook.ai ? h('span', { class: 'muted' }, ` ${current.summary.hook.why}`) : null) : null,
      current.summary.aiNotes ? h('div', { class: 'callout-soft panel-inner' }, h('p', { class: 'small' }, h('strong', null, 'Claude’s notes: '), current.summary.aiNotes), h('p', { class: 'muted small' }, `${claudeCounts(current.summary)}Written by ${current.summary.aiModel}. Each choice below is a suggestion you can reject.`)) : null,
      current.summary.retakes ? h('p', { class: 'small' }, `${current.summary.retakes} retake${current.summary.retakes === 1 ? '' : 's'} or filler line${current.summary.retakes === 1 ? '' : 's'} left out (found in the transcript; see the note below).`) : null,
      !current.summary.transcribed && current.sourceMeasured ? h('p', { class: 'muted small' }, 'Tip: transcribe the recording in the Footage Library for cuts between words, an opening line, and automatic captions.') : null,
      current.summary.brollNote ? h('p', { class: 'muted small' }, current.summary.brollNote) : null,
      current.summary.brollMatched ? h('p', { class: 'muted small' }, `${current.summary.brollMatched} B-roll clips were placed where your words match what the clip shows.`) : null,
      h('div', { class: 'chips' }, chip(`${counts.pending} pending`, 'waiting'), chip(`${counts.approved} approved`, 'done'), chip(`${counts.modified} modified`, 'working'), chip(`${counts.rejected} rejected`, 'error')),
      current.brief ? h('details', null, h('summary', null, 'Brief'), h('p', { class: 'prewrap' }, current.brief)) : null));
    foot.replaceChildren(
      h('button', { class: 'btn', disabled: readOnly() || !counts.pending, onclick: async () => {
        for (const s of suggestions.filter((x) => x.status === 'pending' && decidable(x))) await decide(s, 'approved', false);
        paintHead();
        paintList();
      } }, 'Approve all pending'),
      h('button', { class: 'btn', disabled: readOnly(), onclick: addSuggestion }, 'Add instruction'),
      h('button', { class: 'btn btn-primary', disabled: readOnly() || !(counts.approved + counts.modified), onclick: sendToTimeline }, `Send ${counts.approved + counts.modified} approved to timeline`),
    );
  }

  async function decide(s, decision, repaint = true) {
    const before = { ...s };
    s.status = decision;
    await put('suggestions', s);
    await recordFeedback(s, decision, before, { ...s });
    if (repaint) {
      paintHead();
      paintList();
    }
  }

  async function edit(s, patch) {
    const before = { ...s };
    Object.assign(s, patch);
    if (s.status !== 'rejected') s.status = 'modified';
    await put('suggestions', s);
    await recordFeedback(s, 'modified', before, { ...s });
    paintHead();
    const node = list.querySelector(`[data-id="${s.id}"]`);
    if (node) node.replaceWith(await card(s));
  }

  async function evidenceThumbs(s) {
    if (!srcAnalysis?.evidence?.length || s.assetId !== current.sourceAssetId || s.srcIn === null) return null;
    const src = amap.get(s.assetId);
    const t = framesToSeconds(s.srcIn, src.rate);
    const near = [...srcAnalysis.evidence].sort((a, b) => Math.abs(a.sec - t) - Math.abs(b.sec - t))[0];
    const url = near && (await frameUrl(near.frameId));
    return url ? h('img', { class: 'sugg-thumb', src: url, alt: `Frame near ${near.sec.toFixed(1)}s` }) : null;
  }

  async function card(s) {
    const ro = readOnly();
    const info = s.track ? trackInfo(s.track) : null;
    const a = s.assetId ? amap.get(s.assetId) : null;
    const rows = [];
    if (s.track) {
      const trackSel = select(TRACKS.map((t) => [t.id, t.name]), s.track, { disabled: ro, 'aria-label': 'Track' });
      trackSel.addEventListener('change', () => edit(s, { track: trackSel.value }));
      rows.push(field('Track', trackSel));
      if (info.media) {
        const alts = (s.alts || []).filter((x) => amap.get(x.assetId)?.blobId);
        const assetSel = select(alts.length ? matchOptions(assets, alts, s.track, s.varied ? s.assetId : null) : assetOptions(assets, s.track), s.assetId || '', { disabled: ro, 'aria-label': 'Footage' });
        assetSel.addEventListener('change', () => {
          const na = amap.get(assetSel.value);
          if (!na) return edit(s, { assetId: null });
          const lenSec = Math.min(framesToSeconds(s.duration, project.rate), na.durationSec);
          // A clip that fits what is said starts at its best moment, else at the start.
          const alt = alts.find((x) => x.assetId === na.id);
          const from = alt ? Math.max(0, Math.min(na.durationSec - lenSec, alt.sec - lenSec / 2)) : 0;
          const srcIn = secondsToFrames(from, na.rate);
          const srcOut = Math.max(srcIn + 1, Math.min(secondsToFrames(from + lenSec, na.rate), secondsToFrames(na.durationSec, na.rate, 'floor')));
          edit(s, { assetId: na.id, srcIn, srcOut, duration: sourceDuration(srcIn, srcOut, na.rate, project.rate), ...(s.track === 'broll' ? { title: `B-roll: ${na.title}` } : {}) });
        });
        rows.push(field('Footage', assetSel));
        if (a) {
          rows.push(h('div', { class: 'row-3' },
            field('Source in', timeInput(s.srcIn, a.rate, (f) => edit(s, { srcIn: f, duration: sourceDuration(f, Math.max(f + 1, s.srcOut), a.rate, project.rate), srcOut: Math.max(f + 1, s.srcOut) }), { disabled: ro })),
            field('Source out', timeInput(s.srcOut, a.rate, (f) => edit(s, { srcOut: Math.max(s.srcIn + 1, f), duration: sourceDuration(s.srcIn, Math.max(s.srcIn + 1, f), a.rate, project.rate) }), { disabled: ro })),
            field('Timeline in', timeInput(s.start, project.rate, (f) => edit(s, { start: f }), { disabled: ro }))));
        } else {
          rows.push(field('Timeline in', timeInput(s.start, project.rate, (f) => edit(s, { start: f }), { disabled: ro })));
        }
        if (s.track !== 'audio') {
          const z = h('input', { type: 'checkbox', checked: (s.zoom || 1) > 1, disabled: ro });
          z.addEventListener('change', () => edit(s, { zoom: z.checked ? 1.12 : 1 }));
          rows.push(h('label', { class: 'check' }, z, ' Punch in 12%'));
        } else {
          const vol = h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: s.volume ?? 1, disabled: ro, 'aria-label': 'Volume' });
          vol.addEventListener('change', () => edit(s, { volume: Number(vol.value) }));
          rows.push(field(`Volume`, vol));
        }
      } else {
        const text = h('textarea', { rows: 2, disabled: ro }, s.text || '');
        text.addEventListener('change', () => edit(s, { text: text.value }));
        rows.push(field('Text', text));
        rows.push(h('div', { class: 'row-2' },
          field('Timeline in', timeInput(s.start, project.rate, (f) => edit(s, { start: f }), { disabled: ro })),
          field('Length', timeInput(s.duration, project.rate, (f) => edit(s, { duration: Math.max(1, f) }), { disabled: ro }))));
      }
    }
    const thumb = await evidenceThumbs(s);
    const node = h('li', { class: `sugg is-${s.status}${decidable(s) ? '' : ' is-note'}`, dataset: { id: s.id } },
      h('div', { class: 'sugg-head' },
        h('span', { class: 'sugg-order mono' }, String(s.order + 1).padStart(2, '0')),
        chip(ACTION_LABEL[s.action] || s.action, s.track || 'note'),
        h('h3', { class: 'sugg-title' }, s.title),
        decidable(s) ? chip(s.status, STATUS_KIND[s.status]) : null),
      h('div', { class: 'sugg-main' },
        thumb,
        h('div', { class: 'sugg-text' },
          s.instruction ? h('p', null, s.instruction) : null,
          h('p', { class: 'muted small' }, h('strong', null, 'Why: '), s.rationale),
          s.track ? h('p', { class: 'mono small muted' }, `${formatTimecode(s.start, project.rate)} → ${formatTimecode(s.start + s.duration, project.rate)} · ${s.duration} frames${a ? ` · ${a.title}` : ''}`) : null,
          s.track === 'broll' && s.alts?.length > 1 && a ? h('p', { class: 'small muted' }, matchLine(s, a, amap)) : null,
          a?.blobId && s.srcIn != null ? clipPreview(a, s.srcIn, s.srcOut, { label: s.track === 'main' ? 'Preview this shot' : s.track === 'broll' ? 'Preview this clip' : 'Preview' }) : null,
          s.action === 'soundtrack' ? musicPreview(s, {
            project,
            auto: autoMood(project, { said: saidText(current), mood: s.mood || null }),
            library: assets.filter((x) => x.role === 'music' && x.blobId && !x.generated),
            totalSec: current.summary?.totalSec || 30,
            disabled: ro,
            onChange: (music) => edit(s, { music }),
          }) : null)),
      s.track ? h('details', { class: 'sugg-edit' }, h('summary', null, 'Edit'), h('div', { class: 'form' }, rows)) : null,
      decidable(s) && !ro ? h('div', { class: 'sugg-actions' },
        h('button', { class: `btn btn-small ${s.status === 'approved' || s.status === 'modified' ? 'btn-on' : ''}`, 'aria-pressed': String(s.status === 'approved' || s.status === 'modified'), onclick: () => decide(s, 'approved') }, 'Approve'),
        h('button', { class: `btn btn-small ${s.status === 'rejected' ? 'btn-off' : ''}`, 'aria-pressed': String(s.status === 'rejected'), onclick: () => decide(s, 'rejected') }, 'Reject'),
        s.userAdded ? h('button', { class: 'btn btn-small btn-danger-ghost', onclick: async () => {
          const { del } = await import('../db.js');
          await del('suggestions', s.id);
          suggestions = suggestions.filter((x) => x.id !== s.id);
          paintHead();
          paintList();
        } }, 'Delete') : null) : null);
    return node;
  }

  async function paintList() {
    const f = filterSel.value;
    list.replaceChildren();
    for (const s of suggestions.filter((x) => f === 'all' || x.status === f)) list.append(await card(s));
    if (!list.children.length) list.append(h('li', { class: 'muted' }, 'Nothing here with this filter.'));
  }

  async function addSuggestion() {
    const type = select([['main', 'Main shot'], ['broll', 'B-roll'], ['captions', 'Caption'], ['audio', 'Audio']], 'captions', { id: 'add-type' });
    const t = await dialog({ title: 'Add instruction', body: h('div', { class: 'form' }, field('Type', type)), buttons: [{ label: 'Cancel', value: null }, { label: 'Add', kind: 'primary', value: () => type.value }] });
    if (!t) return;
    const total = Math.max(0, ...suggestions.filter((x) => x.track === 'main').map((x) => x.start + x.duration));
    const s = {
      id: uid('sg'),
      blueprintId: current.id,
      order: Math.max(-1, ...suggestions.map((x) => x.order)) + 1,
      action: { main: 'main_clip', broll: 'broll', captions: 'caption', audio: 'audio' }[t],
      track: t,
      title: { main: 'New shot', broll: 'New B-roll', captions: 'New caption', audio: 'New audio' }[t],
      instruction: '',
      rationale: 'Added by you.',
      evidence: [],
      assetId: null,
      srcIn: null,
      srcOut: null,
      start: t === 'main' ? total : 0,
      duration: secondsToFrames(2, project.rate),
      zoom: 1,
      text: '',
      volume: 1,
      status: 'approved',
      userAdded: true,
    };
    await put('suggestions', s);
    suggestions.push(s);
    paintHead();
    await paintList();
    list.querySelector(`[data-id="${s.id}"] details`)?.setAttribute('open', '');
  }

  async function sendToTimeline() {
    const tl = await getTimeline(project.id);
    const hasClips = tl.tracks.some((t) => t.clips.length);
    if (hasClips) {
      const ok = await confirmDialog('Replace the current timeline with the approved suggestions? The current timeline is saved as a version first, so you can restore it.', { confirm: 'Replace timeline', kind: 'primary', title: 'Send to timeline' });
      if (!ok) return;
      await saveTimelineVersion(project, tl, 'Before applying a blueprint');
    }
    await runJob({ station: 'editor', type: 'assemble', label: `Assemble ${project.title}`, projectId: project.id }, async () => {
      const ids = suggestions.filter((x) => x.track === 'main' && x.assetId).map((x) => x.assetId);
      const captions = { projectRate: project.rate, assets: await assetsMap(), transcripts: await alignedTranscripts(ids), brief: project.notes || '', action: project.goal?.action || '' };
      let next = suggestionsToTimeline(project.id, suggestions, null, { captions });
      await saveTimeline(next);
      await put('blueprints', { ...current, status: 'applied' });
      // The soundtrack follows the finished cut, so it is made now.
      const st = suggestions.find((x) => x.action === 'soundtrack' && (x.status === 'approved' || x.status === 'modified'));
      let made = '';
      if (st) {
        try {
          // 'auto': the mood you listened to in the blueprint, not a new guess.
          const p = await get('projects', project.id);
          const keep = (st.music || 'auto') === 'auto' ? autoMood(p, { said: saidText(current), mood: st.mood || null }) : null;
          const r = await buildSoundtrack(p, { sound: { music: st.music || 'auto', sfx: st.sfx !== false }, keep });
          if (r.timeline) next = r.timeline;
          made = r.none ? '' : ', with its soundtrack';
        } catch (e) {
          made = ` (no soundtrack: ${e.message})`;
        }
      }
      const { version } = await saveTimelineVersion(await get('projects', project.id), next, `From blueprint v${current.version}`);
      return { summary: `Timeline v${version.version} assembled${made}` };
    });
    toast('Timeline assembled');
    show('timeline');
  }

  await load();
}

// Suggestions you approve or reject: anything on a track, plus captions from the transcript
// (which fill the captions track when the blueprint goes to the timeline).
function decidable(s) {
  return !!s.track || s.action === 'captions' || s.action === 'soundtrack';
}

// ---- Timeline -------------------------------------------------------------------------

async function timelineTab(body, project, { show }) {
  let tl = await getTimeline(project.id);
  let amap = await assetsMap();
  const assets = [...amap.values()];
  const r = project.rate;
  let selected = state.focusClipId;
  state.focusClipId = null;
  const soundUi = {}; // the Look & sound panel's status line, once it's built

  const canvas = h('canvas', { class: 'preview-canvas', 'aria-label': 'Timeline preview' });
  const tcNow = h('span', { class: 'mono tc-now' }, formatTimecode(0, r));
  const tcTotal = h('span', { class: 'mono muted' });
  const scrub = h('input', { type: 'range', min: 0, max: 1, value: 0, step: 1, class: 'scrub', 'aria-label': 'Playhead' });
  const playBtn = h('button', { class: 'btn btn-primary play-btn', 'aria-label': 'Play' }, 'Play');
  // Undo and redo: every edit is a step you can take back (the last 100, while the project is open).
  // A step holds the timeline and the look (caption style, colours, picture), so a finishing
  // touch or an editor's fix that changes both is taken back in one go.
  const undoStack = [];
  const redoStack = [];
  const snap = () => JSON.stringify({ tl, look: project.look || null });
  let savedJson = snap();
  const undoBtn = h('button', { class: 'btn btn-small', id: 'tl-undo', type: 'button', disabled: true, title: 'Undo (Ctrl+Z)', onclick: () => stepHistory(undoStack, redoStack, 'Undone') }, 'Undo');
  const redoBtn = h('button', { class: 'btn btn-small', id: 'tl-redo', type: 'button', disabled: true, title: 'Redo (Ctrl+Shift+Z)', onclick: () => stepHistory(redoStack, undoStack, 'Redone') }, 'Redo');
  const paintUndo = () => {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
  };
  // The timeline changed without being an edit of yours (the soundtrack followed the cut).
  const remember = () => {
    savedJson = snap();
    paintUndo();
  };
  async function stepHistory(from, to, message) {
    if (!from.length) return;
    to.push(snap());
    const step = JSON.parse(from.pop());
    tl = step.tl;
    if (JSON.stringify(project.look || null) !== JSON.stringify(step.look)) {
      if (step.look) project.look = step.look;
      else delete project.look;
      await saveProject(project);
      player.setProject(project);
      await repaintLook();
    }
    if (selected && !findClip(tl, selected)) selected = null;
    await commit(message, { history: true });
  }
  // The tracks, phone-editor style (track-view.js): the playhead in the middle, swipe and pinch,
  // pictures and sound on the clips, handles to trim, drag to move, snapping.
  const view = createTrackView({
    rate: r,
    getTimeline: () => tl,
    getAssets: () => amap,
    getSelected: () => selected,
    select: (id) => {
      selected = id;
      paintTracks();
      paintInspector();
    },
    seek: (f) => playerReady && player.seek(f),
    preview: (f) => playerReady && player.seek(f),
    frame: () => (playerReady ? player.frame : 0),
    playing: () => playerReady && player.playing,
    pause: () => playerReady && player.playing && playBtn.click(),
    labelOf: (t, c) => {
      const a = c.assetId ? amap.get(c.assetId) : null;
      return t.id === 'captions' ? c.text || c.title || 'Caption' : t.id === 'fx' ? addonById(c.addon)?.label || c.title || (c.transition ? 'Transition' : 'Animation') : c.title || a?.title || 'Clip';
    },
    onClipTap: (t, c) => {
      selected = c.id;
      if (!player.playing && !(player.frame >= c.start && player.frame < clipEnd(c))) player.seek(seekFor(t.id, c));
      paintTracks();
      paintInspector();
    },
    // The I/O mark is set up further down; the tracks can paint before that.
    getMark: () => {
      try {
        return markRange;
      } catch {
        return null;
      }
    },
    apply: async (next, message, { select: id } = {}) => {
      tl = next;
      if (id !== undefined) selected = findClip(tl, id) ? id : null;
      await commit(message);
    },
    split: () => {
      const f = selected ? findClip(tl, selected) : null;
      const inside = f && player.frame > f.clip.start && player.frame < clipEnd(f.clip);
      const target = inside ? f : (() => {
        const m = getTrack(tl, 'main').clips.find((c) => player.frame > c.start && player.frame < clipEnd(c));
        return m ? { track: getTrack(tl, 'main'), clip: m } : null;
      })();
      if (target) return split(target.track, target.clip);
    },
    // Q / W: cut away the part of the clip before or after the playhead (the picked clip, or
    // the shot under the playhead). On the main track the rest of the edit closes up.
    cutSide: async (side) => {
      const f = selected ? findClip(tl, selected) : null;
      const at = player.frame;
      const inside = f && at > f.clip.start && at < clipEnd(f.clip);
      const m = inside ? null : getTrack(tl, 'main').clips.find((c) => at > c.start && at < clipEnd(c));
      const target = inside ? f : m ? { track: getTrack(tl, 'main'), clip: m } : null;
      if (!target) return toast('Put the playhead inside a clip first.', 'error', 3000);
      const { track, clip } = target;
      const ctx = { rate: r, assets: amap };
      tl = side === 'left' ? trimEdge(tl, clip.id, 'in', at, ctx) : trimEdge(tl, clip.id, 'out', at, ctx);
      selected = clip.id;
      const main = track.id === 'main';
      await commit(side === 'left'
        ? main ? 'Deleted the part before the playhead. The edit closed up.' : 'Deleted the part before the playhead'
        : main ? 'Deleted the part after the playhead. The edit closed up.' : 'Deleted the part after the playhead');
      // The shot now starts where the cut part began: the playhead goes there.
      if (side === 'left') player.seek(findClip(tl, clip.id)?.clip.start ?? at);
    },
    remove: () => removeSelected(),
    duplicate: async () => {
      if (!selected) return;
      const res = duplicateClip(tl, selected);
      tl = res.timeline;
      selected = res.id;
      await commit('Duplicated');
    },
  });
  const tracksEl = view.el;
  // Export straight from the editor: the MP4 is made here, in this browser, and downloaded.
  // Exporting the same edit again is instant; see export-ui.js.
  const exportBtn = h('button', { class: 'btn btn-primary btn-small', id: 'tl-export', type: 'button', title: 'Make the MP4 of this edit and download it', onclick: async () => {
    if (player.playing) playBtn.click();
    exportBtn.disabled = true;
    try {
      const { exportVideo } = await import('./export-ui.js');
      await exportVideo(project, tl, amap, { from: 'editor' });
    } finally {
      exportBtn.disabled = false;
    }
  } }, 'Export video');
  let playerReady = false;
  async function removeSelected() {
    const f = selected ? findClip(tl, selected) : null;
    if (!f) return;
    selected = null;
    tl = deleteClip(tl, f.clip.id);
    await commit(f.track.id === 'main' ? 'Shot removed. Everything after it moved up, with its captions' : 'Clip removed');
  }
  const inspector = h('div', { class: 'panel inspector' });

  // Format and framing, right at the preview: any ratio, and how pictures that don't match it
  // sit in the frame. The preview changes at once; renders follow.
  const firstMain = getTrack(tl, 'main').clips.find((c) => c.assetId);
  const frameNote = h('span', { class: 'muted small mono', id: 'tl-size' });
  const showSize = () => {
    frameNote.textContent = `${project.width}×${project.height}`;
    const head = document.querySelector('.page-head .mono');
    if (head) head.textContent = `${project.aspect} · ${project.width}×${project.height} · ${rateLabel(project.rate)}`;
  };
  const saveFrame = async (patch, message) => {
    Object.assign(project, patch);
    await saveProject(project);
    player.setProject(project);
    showSize();
    paintInspector();
    toast(message, 'ok', 2000);
  };
  const aspectSel = aspectPicker(project.aspect, {
    id: 'tl-aspect',
    video: amap.get(project.sourceAssetId) || (firstMain && amap.get(firstMain.assetId)),
    onChange: (v) => saveFrame({ aspect: v }, `Format ${v}`),
  });
  const fitSel = select(FIT_MODES, project.fit || 'fill', { id: 'tl-fit', 'aria-label': 'How pictures fit the frame' });
  fitSel.addEventListener('change', () => saveFrame({ fit: fitSel.value }, FIT_MODES.find(([k]) => k === fitSel.value)[1]));
  const frameRow = h('div', { class: 'frame-row' },
    h('label', { class: 'small', for: 'tl-aspect' }, 'Format'), aspectSel,
    h('label', { class: 'small', for: 'tl-fit' }, 'Fit'), h('span', { class: 'frame-fit' }, fitSel, frameNote));
  showSize();
  const versionsEl = h('div');
  let lookPanel = await lookAndSound();
  const dnaNow = await activeDna();
  // Transcripts of what the main track plays, fetched again only when its takes change.
  let heard = { key: null, map: new Map() };
  const transcriptsNow = async () => {
    const ids = [...new Set(getTrack(tl, 'main').clips.map((c) => c.assetId).filter(Boolean))].sort();
    const key = ids.join(',');
    if (heard.key !== key) heard = { key, map: await alignedTranscripts(ids) };
    return heard.map;
  };
  // The editor's notes: a review of the whole edit with one-tap fixes, and Claude on request.
  const notes = editorNotesPanel({
    project,
    rate: r,
    timeline: () => tl,
    assets: () => amap,
    transcripts: transcriptsNow,
    dna: () => dnaNow?.prefs || null,
    seek: (f) => {
      if (player.playing) playBtn.click();
      player.seek(f);
    },
    apply: (next, message, lookPatch) => applyEdit(next, message, lookPatch),
    frames: (times) => framesAt(times),
    soundtrack: async (mood) => soundUi.make?.(mood),
  });
  // One undoable step: a new timeline, and the look too when a fix changed it.
  async function applyEdit(next, message, lookPatch) {
    tl = next;
    if (lookPatch) {
      project.look = { ...(project.look || {}), ...lookPatch };
      await saveProject(project);
      player.setProject(project);
      await repaintLook();
    }
    await commit(message);
  }
  async function framesAt(times) {
    // Pictures of the edit as it plays here: footage, grade, captions and all.
    if (player.playing) playBtn.click();
    const keep = player.frame;
    const out = [];
    for (const sec of times) {
      await player.seek(secondsToFrames(sec, r));
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (blob) out.push({ sec, blob });
    }
    await player.seek(keep);
    return out;
  }
  // Finishing touches: the picture and the captions' size and height.
  const finishing = finishingPanel({
    project,
    live: (patch) => {
      project.look = { ...(project.look || {}), ...patch };
      player.redraw();
    },
    save: async (patch, message) => {
      project.look = { ...(project.look || {}), ...patch };
      await saveProject(project);
      player.setProject(project);
      finishing.repaint();
      await commit(message);
    },
  });
  // After an undo or a fix changed the look: the panels show what is now set.
  async function repaintLook() {
    const fresh = await lookAndSound();
    lookPanel.replaceWith(fresh);
    lookPanel = fresh;
    finishing.repaint();
    safe.refresh();
  }
  // Safe zones over the preview, the mixer by the tracks, and the revisions list.
  const canvasWrap = h('div', { class: 'canvas-wrap' }, canvas);
  const safe = safeZonesBar({
    project,
    timeline: () => tl,
    canvas,
    wrap: canvasWrap,
    saveLook: async (patch, message) => {
      project.look = { ...(project.look || {}), ...patch };
      await saveProject(project);
      player.setProject(project);
      await repaintLook();
      await commit(message);
    },
  });
  const mixer = mixerPanel({ timeline: () => tl, rate: r, apply: (next, message) => applyEdit(next, message) });
  let markRange = null;
  const headline = headlinePanel({
    project,
    timeline: () => tl,
    assets: () => amap,
    transcripts: transcriptsNow,
    apply: (next, message) => applyEdit(next, message),
    saveProject: () => saveProject(project),
  });
  const revisions = revisionsPanel({
    project,
    rate: r,
    timeline: () => tl,
    assets: () => amap,
    transcripts: transcriptsNow,
    playhead: () => player.frame,
    selected: () => (selected ? findClip(tl, selected)?.clip || null : null),
    seek: (f) => {
      if (player.playing) playBtn.click();
      player.seek(f);
    },
    apply: (next, message, lookPatch) => applyEdit(next, message, lookPatch),
    frames: (times) => framesAt(times),
    saveProject: () => saveProject(project),
    mark: (range) => {
      markRange = range;
      paintMark();
    },
  });

  // The tracks sit right by the video (beside it on a wide screen, under it on a phone, where the
  // video stays in view while you scroll the tracks), with the clip you picked next to them. The
  // format, safe zones, notes, headline, revisions, look and finishing touches come after.
  const tracksPanel = h('section', { class: 'panel tl-drop', id: 'tracks-panel', ondragover: onTracksDragOver, ondragleave: (e) => !e.currentTarget.contains(e.relatedTarget) && e.currentTarget.classList.remove('drag-over'), ondrop: onTracksDrop },
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, 'Tracks'),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-small', onclick: () => addClip('main') }, '+ Shot'),
        h('button', { class: 'btn btn-small', onclick: () => addClip('broll') }, '+ B-roll'),
        h('button', { class: 'btn btn-small', onclick: () => addClip('captions') }, '+ Caption'),
        h('button', { class: 'btn btn-small', id: 'add-animation', onclick: () => addClip('fx') }, '+ Animation'),
        h('button', { class: 'btn btn-small', id: 'add-icon', onclick: () => addGraphic('icon') }, '+ Icon'),
        h('button', { class: 'btn btn-small', id: 'add-big', onclick: () => addGraphic('big') }, '+ Big words'),
        h('button', { class: 'btn btn-small', onclick: () => addClip('audio') }, '+ Audio'),
        h('button', { class: 'btn btn-small', onclick: async () => {
          tl = rippleMain(tl);
          await commit('Closed gaps on the main track');
        } }, 'Close gaps'),
        h('button', { class: 'btn btn-small', id: 'auto-captions', onclick: async () => {
          const ids = getTrack(tl, 'main').clips.map((c) => c.assetId).filter(Boolean);
          const transcripts = await alignedTranscripts(ids);
          if (!transcripts.size) {
            toast('No transcript yet. Transcribe the recording in the Footage Library first.', 'error', 6000);
            return;
          }
          const res = applyAutoCaptions(tl, r, amap, transcripts, { brief: project.notes || '', action: project.goal?.action || '' });
          tl = res.timeline;
          await commit(`${res.added} captions from the transcript. Hand-made captions were kept.`);
        } }, 'Captions from transcript'))),
    view.toolbar,
    tracksEl,
    h('p', { class: 'small muted tl-drop-hint' }, 'Drop videos or music here: on a track at the moment you want, or on the main track to add a shot at the end.'),
    mixer.el);
  body.append(
    h('div', { class: 'tl-layout' },
      h('div', { class: 'tl-left' },
        h('section', { class: 'panel player', id: 'tl-player' }, canvasWrap,
          h('div', { class: 'transport' }, playBtn, tcNow, h('span', { class: 'muted' }, '/'), tcTotal, h('span', { class: 'undo-btns' }, undoBtn, redoBtn)),
          scrub,
          exportBtn),
        h('section', { class: 'panel tl-setup', id: 'tl-setup' }, frameRow, safe.el)),
      h('div', { class: 'tl-right' }, tracksPanel, inspector)),
    h('div', { class: 'tl-more', id: 'tl-more' },
      notes.el,
      headline.el,
      revisions.el,
      lookPanel,
      finishing.el,
      h('section', { class: 'panel' }, versionsEl)),
  );

  const usedIds = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
  // Videos this browser shows black convert on their own; the preview shows how far along
  // they are and swaps the picture in when each is done, with no reload.
  const blackNote = blackPictureNotice([...usedIds].map((id) => amap.get(id)), null, { where: ' in this preview' });
  if (blackNote) body.prepend(blackNote);

  let refreshSplit = () => {};
  const player = new TimelinePlayer({ canvas, project, timeline: tl, assets: amap, onTime: (f) => {
    tcNow.textContent = formatTimecode(f, r);
    scrub.value = f;
    refreshSplit();
    view.setTime(f);
  } });
  playerReady = true;
  const total = () => Math.max(1, timelineDuration(tl));
  player.statusFor = (id) => {
    const a = amap.get(id);
    if (!blackPicture(a)) return null;
    const st = conversionState(id);
    if (st?.status === 'running') return { title: 'Converting so the picture plays', detail: `${Math.round(st.p)}% · it appears here by itself`, p: st.p };
    if (st) return { title: 'Converting so the picture plays', detail: 'Waiting for another video to finish', p: 0 };
    return { title: 'This browser shows this video black', detail: a.convertError ? 'Converting it failed: see the note above.' : 'Convert it (above) to see the picture.' };
  };
  whileShown(canvas, {
    progress: () => player.redraw(),
    error: ({ asset }) => {
      amap.set(asset.id, asset);
      player.redraw();
    },
    done: async ({ asset }) => {
      amap.set(asset.id, asset);
      if (player.els.has(asset.id)) await player.replaceAsset(asset);
      paintTracks();
    },
  });
  await player.load();
  notes.refresh().catch(() => {});
  safe.refresh();
  // Recordings from before the face finder: find the person once, in the background, then
  // close shots and push-ins aim at them.
  (async () => {
    const ids = [...new Set(tl.tracks.find((t) => t.id === 'main')?.clips.map((c) => c.assetId).filter(Boolean) || [])];
    for (const id of ids) {
      const a = amap.get(id);
      if (!a || a.kind !== 'video' || a.focus !== undefined) continue;
      const focus = await findFocus(a).catch(() => undefined);
      if (focus === undefined || !document.body.contains(canvas)) return;
      amap.set(id, { ...a, focus });
      player.redraw();
    }
  })();
  player.onEnd = () => (playBtn.textContent = 'Play');
  playBtn.addEventListener('click', async () => {
    if (player.playing) {
      player.pause();
      playBtn.textContent = 'Play';
      playBtn.setAttribute('aria-label', 'Play');
    } else {
      await player.play();
      playBtn.textContent = 'Pause';
      playBtn.setAttribute('aria-label', 'Pause');
    }
  });
  scrub.addEventListener('input', () => {
    if (player.playing) {
      player.pause();
      playBtn.textContent = 'Play';
    }
    player.seek(Number(scrub.value));
  });

  // Look & sound: how captions and cards look and move, and the soundtrack (music in the
  // mood of the video, sound effects on the moments that carry it, both under your voice).
  async function lookAndSound() {
    const dna = await activeDna();
    const look = lookOf(project);
    const styleSel = select(CAPTION_STYLES, look.captionStyle, { id: 'look-style', 'aria-label': 'Caption style' });
    const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Accent colour' });
    const emojis = h('input', { type: 'checkbox', id: 'look-emojis', checked: look.emojis });
    const progress = h('input', { type: 'checkbox', id: 'look-progress', checked: look.progressBar });
    const keyWords = h('input', { type: 'checkbox', id: 'look-keys', checked: look.keyWords });
    const punchText = h('input', { type: 'checkbox', id: 'look-punch', checked: look.punchText });
    const saveLook = async (patch) => {
      project.look = { ...(project.look || {}), ...patch };
      await saveProject(project);
      player.setProject(project);
      await commit();
    };
    // Your own colour (a brand colour), besides the ready ones.
    const ownColor = h('input', { type: 'color', id: 'look-color', value: look.accent, 'aria-label': 'Your own colour', title: 'Your own colour' });
    ownColor.addEventListener('change', async () => {
      await saveLook({ accent: ownColor.value.toUpperCase() });
      paintSwatches();
      for (const g of document.querySelectorAll('.addon-grid')) g.repaint?.();
    });
    const handle = h('input', { type: 'text', id: 'look-handle', value: look.handle || '', maxlength: 40, placeholder: '@yourname', autocomplete: 'off' });
    handle.addEventListener('change', () => saveLook({ handle: handle.value.trim() }));
    const brandNote = h('p', { class: 'small muted', id: 'look-brand-note', 'aria-live': 'polite' });
    const brandBtn = h('button', { class: 'btn btn-small', type: 'button', id: 'look-brand', onclick: async () => {
      const L = lookOf(project);
      const brand = { captionStyle: L.captionStyle, accent: L.accent, handle: L.handle || '', emojis: L.emojis, keyWords: L.keyWords, punchText: L.punchText, progressBar: L.progressBar };
      // The finishing touches travel with your brand: the picture and the captions' size and height.
      for (const k of ['picture', 'captionSize', 'captionY', 'captionX']) if (L[k] !== undefined) brand[k] = L[k];
      const cur = await activeDna();
      await saveDnaVersion({ ...cur.prefs, look: brand }, 'Saved my caption look as my brand');
      brandNote.textContent = 'Saved. Every new video starts with this look. You can still change it per video.';
    } }, 'Use this look for all my new videos');
    const paintSwatches = () => {
      const cur = lookOf(project).accent;
      ownColor.value = /^#[0-9a-f]{6}$/i.test(cur) ? cur.toLowerCase() : '#ffd21f';
      swatches.replaceChildren(...ACCENTS.map(([hex, name]) => h('button', {
        class: `swatch${hex === cur ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(hex === cur), 'aria-label': name, title: name,
        style: { background: hex },
        onclick: async () => {
          await saveLook({ accent: hex });
          paintSwatches();
          for (const g of document.querySelectorAll('.addon-grid')) g.repaint?.();
        },
      })));
    };
    paintSwatches();
    // My brand: which of its looks this video gets, and why.
    const kindNote = h('p', { class: 'small muted', id: 'look-kind', 'aria-live': 'polite' });
    const paintKind = () => {
      const L = lookFor(project, tl, project.look);
      kindNote.hidden = !L.brandKind;
      if (L.brandKind) kindNote.textContent = `This video: ${L.brandWhy} Music: ${KIND_MOOD[L.brandKind]}. Pick Fitness, Life advice or Motivation to choose yourself.`;
    };
    paintKind();
    styleSel.addEventListener('change', async () => {
      // Your brand's looks start in Volt unless you already picked a colour of your own.
      const patch = { captionStyle: styleSel.value };
      if (['brand', 'fitness', 'advice', 'motivation'].includes(styleSel.value) && lookOf(project).accent === '#FFD21F') patch.accent = '#C6FF00';
      await saveLook(patch);
      paintKind();
      paintSwatches();
      for (const g of document.querySelectorAll('.addon-grid')) g.repaint?.();
    });
    emojis.addEventListener('change', () => saveLook({ emojis: emojis.checked }));
    progress.addEventListener('change', () => saveLook({ progressBar: progress.checked }));
    keyWords.addEventListener('change', () => saveLook({ keyWords: keyWords.checked }));
    punchText.addEventListener('change', () => saveLook({ punchText: punchText.checked }));

    // Sound.
    const snd = soundOf(project, dna.prefs);
    const ids = [...new Set(getTrack(tl, 'main').clips.map((c) => c.assetId).filter(Boolean))];
    const said = [...(await alignedTranscripts(ids)).values()].flat().map((w) => w.w).join(' ');
    const theme = themeFor({ goal: project.goal?.id || null, text: said, brief: project.notes || '' });
    const auto = MOODS.find((m) => m.id === theme.mood);
    const library = assets.filter((a) => a.role === 'music' && a.blobId && !a.generated);
    const musicSel = select([
      ['auto', `For this video: ${auto.label}`],
      ...MOODS.map((m) => [m.id, `${m.label}: ${m.hint}`]),
      ...library.map((a) => [`asset:${a.id}`, `Your music: ${a.title}`]),
      ['none', 'No music'],
    ], snd.music, { id: 'snd-music', 'aria-label': 'Music' });
    const level = h('input', { type: 'range', id: 'snd-level', min: 0, max: 0.6, step: 0.05, value: snd.musicVolume, 'aria-label': 'Music level' });
    const levelOut = h('span', { class: 'mono small' }, `${Math.round(snd.musicVolume * 100)}%`);
    const sfx = h('input', { type: 'checkbox', id: 'snd-sfx', checked: snd.sfx !== false });
    const status = h('p', { class: 'small muted', id: 'snd-status', 'aria-live': 'polite' });
    const current = () => getTrack(tl, 'audio').clips.find((c) => c.soundtrack);
    const paintStatus = () => {
      const c = current();
      status.textContent = c ? `${c.title}. ${c.instruction || ''} It follows the cut: change the edit and it's made again to fit.` : `No soundtrack yet. ${theme.why}`;
    };
    soundUi.paintStatus = paintStatus;
    paintStatus();
    level.addEventListener('input', () => (levelOut.textContent = `${Math.round(level.value * 100)}%`));
    // The editor's notes can ask for a soundtrack too (in a mood, or with what is picked here).
    soundUi.make = async (mood) => {
      if (mood && [...musicSel.options].some((o) => o.value === mood)) musicSel.value = mood;
      await makeSoundtrack();
    };
    const makeBtn = h('button', { class: 'btn btn-primary btn-small', id: 'snd-make', type: 'button', onclick: () => makeSoundtrack() }, current() ? 'Make it again' : 'Make soundtrack');
    async function makeSoundtrack() {
      makeBtn.disabled = true;
      try {
        const sound = { music: musicSel.value, sfx: sfx.checked, musicVolume: Number(level.value) };
        const res = await runJob({ station: 'editor', type: 'soundtrack', label: `Soundtrack for ${project.title}`, projectId: project.id }, async (u) => {
          const out = await buildSoundtrack(project, { sound, onProgress: (f, m) => {
            u(f * 100, m);
            status.textContent = m;
          } });
          return { ...out, summary: out.none ? 'Nothing to make' : 'Soundtrack made' };
        });
        project.sound = sound;
        if (res.none) {
          // Music and sound effects both off: take the old soundtrack away.
          const audio = getTrack(tl, 'audio');
          audio.clips = audio.clips.filter((c) => !c.soundtrack);
          await commit('Soundtrack removed');
        } else {
          tl = res.timeline;
          amap = await assetsMap();
          await commit(res.sfx.length ? `Soundtrack made, with ${res.sfx.length} sound effect${res.sfx.length === 1 ? '' : 's'}` : 'Soundtrack made');
        }
        paintStatus();
      } catch (e) {
        status.textContent = `Couldn't make the soundtrack: ${e.message}`;
        toast(e.message, 'error', 6000);
      } finally {
        makeBtn.disabled = false;
      }
    }

    return h('details', { class: 'panel look-sound', id: 'look-sound', open: true },
      h('summary', { class: 'panel-title' }, 'Look & sound'),
      h('div', { class: 'look-grid' },
        h('div', { class: 'look-col' },
          h('h3', { class: 'small strong' }, 'Captions and cards'),
          h('label', { class: 'small', for: 'look-style' }, 'Style'), styleSel, kindNote,
          h('span', { class: 'small' }, 'Colour'), h('div', { class: 'swatch-row' }, swatches, h('label', { class: 'own-color' }, ownColor, h('span', { class: 'small' }, 'Your colour'))),
          h('label', { class: 'small', for: 'look-handle' }, 'Your name or @handle on the video (optional)'), handle,
          h('label', { class: 'check' }, keyWords, ' Highlight the key words'),
          h('label', { class: 'check' }, punchText, ' Big punch text on key lines'),
          h('label', { class: 'check' }, emojis, ' Emoji pops on key words'),
          h('label', { class: 'check' }, progress, ' Progress bar along the top'),
          h('div', { class: 'row-actions' }, brandBtn),
          brandNote),
        h('div', { class: 'look-col' },
          h('h3', { class: 'small strong' }, 'Music and sound effects'),
          h('label', { class: 'small', for: 'snd-music' }, 'Music'), musicSel,
          h('label', { class: 'small', for: 'snd-level' }, 'Music level under your voice'), h('div', { class: 'level-row' }, level, levelOut),
          h('label', { class: 'check' }, sfx, ' Sound effects (pop, whoosh, swish, chime)'),
          h('div', { class: 'row-actions' }, makeBtn),
          status)),
      animationsBlock());
  }

  // Animations: stickers made with Remotion that pop on the video (Follow tap, a heart, an
  // arrow, confetti…). Tap one to add it at the playhead, or let what you say place them.
  function animationsBlock() {
    const note = h('p', { class: 'small muted', id: 'fx-status', 'aria-live': 'polite' });
    const autoBtn = h('button', { class: 'btn btn-small', type: 'button', id: 'fx-auto', onclick: async () => {
      const caps = (getTrack(tl, 'captions')?.clips || []).map((c) => ({ ...c, role: c.role || (c.title === 'Title card' ? 'title' : c.title === 'Call to action' ? 'cta' : 'caption') }));
      const fx = getTrack(tl, 'fx');
      const picks = suggestAddons(caps, r, { existing: fx.clips });
      if (!picks.length) {
        note.textContent = caps.length ? 'Nothing you say asks for one (love, wow, mistake, new, link, comment…). Tap one above to add it yourself.' : 'There are no captions yet to go by. Add captions (transcribe the recording), or tap one above.';
        return;
      }
      for (const p of picks) fx.clips.push({ id: uid('c'), assetId: null, srcIn: null, srcOut: null, zoom: 1, text: '', volume: 1, ...p });
      selected = null;
      await commit(`Added ${picks.length} animation${picks.length === 1 ? '' : 's'}`);
      note.textContent = `Added ${picks.map((p) => `${p.title} at ${formatTimecode(p.start, r)}`).join(', ')}. Select one on the Animations track to move it, resize it or change it.`;
    } }, 'Place them for me');
    return h('div', { class: 'look-anim' },
      h('h3', { class: 'small strong' }, 'Animations'),
      h('p', { class: 'small muted' }, 'Tap one to add it at the playhead. Hover or focus one to see it move. They take your accent colour and play in the preview and in every render.'),
      addonPicker((a) => addAnimation(a), () => lookOf(project).accent),
      h('div', { class: 'row-actions' }, autoBtn),
      note);
  }

  async function commit(message, { history = false } = {}) {
    for (const t of tl.tracks) sortTrack(t);
    const next = snap();
    if (!history && next !== savedJson) {
      undoStack.push(savedJson);
      if (undoStack.length > 100) undoStack.shift();
      redoStack.length = 0;
    }
    savedJson = next;
    paintUndo();
    await saveTimeline(tl);
    await player.update(tl, amap);
    paintTracks();
    paintInspector();
    if (message) toast(message);
    if (soundtrackStale(tl)) followCut();
    mixer.repaint();
    refreshNotes();
  }
  // The notes follow the edit, a moment after each change.
  let notesTimer = null;
  function refreshNotes() {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => {
      if (!document.body.contains(canvas)) return;
      notes.refresh().catch(() => {});
      safe.refresh();
      headline.refresh().catch(() => {});
      revisions.refresh().catch(() => {});
    }, 250);
  }

  // The marked part for a revision, over the tracks.
  function paintMark() {
    view.paint();
  }


  // Drag videos or music from your computer straight onto the tracks.
  function dropTarget(e) {
    const row = e.target.closest?.('.tl-row');
    const idx = row ? [...tracksEl.querySelectorAll('.tl-row:not(.tl-ruler):not(.tl-overlay)')].indexOf(row) : -1;
    const lane = row?.querySelector('.tl-lane');
    let frame = player.frame;
    if (lane) frame = Math.min(total(), view.frameAtClientX(e.clientX));
    return { trackId: idx >= 0 ? tl.tracks[idx]?.id : null, frame };
  }
  function onTracksDragOver(e) {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    e.currentTarget.classList.add('drag-over');
  }
  async function onTracksDrop(e) {
    e.currentTarget.classList.remove('drag-over');
    const files = [...(e.dataTransfer?.files || [])].filter((f) => /^(video|audio)\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv|mp3|m4a|wav|aac|ogg)$/i.test(f.name));
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    if (!files.length) return toast('Drop video or audio files here.', 'error', 4000);
    const target = dropTarget(e);
    toast(`Importing ${files.length} file${files.length === 1 ? '' : 's'}…`, 'ok', 2500);
    const added = [];
    let at = target.frame;
    for (const file of files) {
      const audio = /^audio\//.test(file.type) || /\.(mp3|m4a|wav|aac|ogg)$/i.test(file.name);
      let trackId = target.trackId;
      if (!trackId || (audio && trackId !== 'audio') || (!audio && trackId === 'audio') || trackId === 'captions' || trackId === 'fx') trackId = audio ? 'audio' : 'broll';
      const role = trackId === 'main' ? 'source' : audio ? 'music' : 'broll';
      const [a] = await importFiles([file], role, (asset, err) => err && toast(`Couldn't import ${file.name}: ${err.message}`, 'error', 7000));
      if (!a) continue;
      assets.push(a);
      amap.set(a.id, a);
      const t = getTrack(tl, trackId);
      const full = secondsToFrames(a.durationSec, a.rate, 'floor');
      const len = trackId === 'main' || trackId === 'audio' ? full : Math.min(secondsToFrames(3, a.rate), full);
      const start = trackId === 'main' ? Math.max(0, ...t.clips.map(clipEnd)) : at;
      const c = { id: uid('c'), title: a.title, assetId: a.id, srcIn: 0, srcOut: Math.max(1, len), start, duration: sourceDuration(0, Math.max(1, len), a.rate, r), zoom: 1, text: '', volume: trackId === 'audio' ? 0.3 : 1 };
      t.clips.push(c);
      if (trackId !== 'main') at = start + c.duration;
      added.push(`${a.title} on ${trackInfo(trackId).name}`);
      selected = c.id;
    }
    if (added.length) {
      await player.update(tl, amap);
      await commit(`Added ${added.join(', ')}. Undo takes it back.`);
    }
  }

  // The soundtrack follows the cut: a moment after an edit changes it, the music and sound
  // effects are made again for the new cut, so the music never stops early or runs past the
  // end, and effects stay on the cuts they belong to.
  let followTimer = null;
  let following = null;
  function followCut() {
    clearTimeout(followTimer);
    followTimer = setTimeout(async () => {
      if (following) return followCut();
      following = (async () => {
        try {
          const st = document.getElementById('snd-status');
          const res = await freshSoundtrack(await get('projects', project.id), { onProgress: (f, m) => st && (st.textContent = m) });
          if (!res || !document.body.contains(canvas)) return;
          tl = await getTimeline(project.id);
          remember();
          amap = await assetsMap();
          await player.update(tl, amap);
          paintTracks();
          paintInspector();
          soundUi.paintStatus?.();
        } catch (e) {
          const st = document.getElementById('snd-status');
          if (st) st.textContent = `Couldn't update the soundtrack: ${e.message}`;
        } finally {
          following = null;
        }
      })();
    }, 1200);
  }

  function paintTracks() {
    const T = total();
    scrub.max = String(T - 1);
    tcTotal.textContent = formatTimecode(T, r);
    view.paint();
  }

  // One caption styled on its own: its style, font, colours, outline, size and place. Each
  // change is one step you can undo. The place can then be used for every caption.
  function captionStyler(clip, set) {
    const cs = clip.cs || {};
    const put = (patch, message) => set({ cs: cleanCaptionStyle({ ...cs, ...patch }) }, message);
    const styleSel = select([['', 'The video’s style'], ...CAPTION_STYLES.filter(([id]) => id !== 'brand').map(([id, label]) => [id, label.split(':')[0]])], cs.style || '', { id: 'cs-style', 'aria-label': 'Caption style' });
    styleSel.addEventListener('change', () => put({ style: styleSel.value || undefined }, 'Style changed for this caption'));
    const fontSel = select(CAPTION_FONTS, cs.font || '', { id: 'cs-font', 'aria-label': 'Font' });
    fontSel.addEventListener('change', () => put({ font: fontSel.value || undefined }, 'Font changed for this caption'));
    const outlineSel = select([['', 'Normal'], ['thick', 'Thick'], ['none', 'None']], cs.outline || '', { id: 'cs-outline', 'aria-label': 'Outline' });
    outlineSel.addEventListener('change', () => put({ outline: outlineSel.value || undefined }, 'Outline changed for this caption'));
    const swatches = (key, label, colours) => h('div', { class: 'cs-swatches', role: 'group', 'aria-label': label, id: `cs-${key}` },
      h('button', { type: 'button', class: `cs-swatch cs-auto${!cs[key] ? ' on' : ''}`, title: 'As the video', 'aria-pressed': String(!cs[key]), onclick: () => put({ [key]: undefined }, `${label}: as the video`) }, 'Auto'),
      ...colours.map((c) => h('button', { type: 'button', class: `cs-swatch${cs[key] === c ? ' on' : ''}`, title: c, 'aria-label': `${label} ${c}`, 'aria-pressed': String(cs[key] === c), dataset: { colour: c }, style: { background: c }, onclick: () => put({ [key]: c }, `${label} changed for this caption`) })));
    const size = h('input', { type: 'range', min: 0.6, max: 1.8, step: 0.05, value: cs.size || 1, id: 'cs-size', 'aria-label': 'Size of this caption' });
    const sizeOut = h('output', { class: 'mono small' }, `${Math.round((cs.size || 1) * 100)}%`);
    size.addEventListener('input', () => {
      sizeOut.textContent = `${Math.round(size.value * 100)}%`;
      clip.cs = cleanCaptionStyle({ ...cs, size: Number(size.value) });
      player.redraw();
    });
    size.addEventListener('change', () => put({ size: Number(size.value) }, `This caption at ${Math.round(size.value * 100)}%`));
    const STEP = 0.02;
    const nudge = (dx, dy, label) => h('button', { type: 'button', class: 'btn btn-small cs-nudge', id: `cs-${label}`, title: `Move this caption ${label}`, 'aria-label': `Move this caption ${label}`,
      onclick: () => put({ x: (cs.x || 0) + dx, y: (cs.y || 0) + dy }, `Moved this caption ${label}`) }, { left: '←', right: '→', up: '↑', down: '↓' }[label]);
    const moved = !!(cs.x || cs.y || (cs.size && cs.size !== 1));
    const styled = !!(cs.style || cs.font || cs.ink || cs.accent || cs.outline);
    const allCaps = () => getTrack(tl, 'captions').clips.filter((c) => (!c.role || c.role === 'caption') && c.title !== 'Title card' && c.title !== 'Call to action');
    const useSpot = h('button', { type: 'button', class: 'btn btn-small', id: 'cs-use-spot', disabled: !moved, onclick: async () => {
      // This caption's place becomes where every caption sits; their own nudges are cleared.
      const place = captionPlace(project.look);
      const clampTo = ([a, b], v) => Math.max(a, Math.min(b, v));
      project.look = { ...(project.look || {}),
        captionX: clampTo(CAPTION_X_RANGE, place.x + (cs.x || 0)),
        captionY: clampTo(CAPTION_Y_RANGE, place.y + (cs.y || 0)),
        captionSize: clampTo(CAPTION_SIZE_RANGE, place.size * (cs.size || 1)) };
      for (const c of allCaps()) if (c.cs) c.cs = cleanCaptionStyle({ ...c.cs, x: 0, y: 0, size: 1 });
      await saveProject(project);
      player.setProject(project);
      finishing.repaint();
      await commit('Every caption now sits in this spot');
    } }, 'Use this spot for every caption');
    const useStyle = h('button', { type: 'button', class: 'btn btn-small', id: 'cs-use-style', disabled: !styled, onclick: async () => {
      const pick = { style: cs.style, font: cs.font, ink: cs.ink, accent: cs.accent, outline: cs.outline };
      for (const c of allCaps()) c.cs = cleanCaptionStyle({ ...(c.cs || {}), ...pick });
      await commit('Every caption now has this style');
    } }, 'Use this style for every caption');
    const reset = h('button', { type: 'button', class: 'btn btn-small btn-ghost', id: 'cs-reset', disabled: !clip.cs, onclick: () => set({ cs: undefined }, 'This caption looks like the others again') }, 'Like the others');
    return h('details', { class: 'cs-panel', id: 'cs-panel', open: !!clip.cs },
      h('summary', { class: 'small strong' }, 'Style this caption'),
      h('div', { class: 'form' },
        field('Style', styleSel),
        field('Font', fontSel),
        field('Text colour', swatches('ink', 'Text colour', CAPTION_INKS)),
        field('Highlight colour', swatches('accent', 'Highlight colour', CAPTION_INKS.filter((c) => c !== '#FFFFFF' && c !== '#111111'))),
        field('Outline', outlineSel),
        field('Size', h('div', { class: 'range-row' }, size, sizeOut)),
        field('Move', h('div', { class: 'control-group cs-move' }, nudge(-STEP, 0, 'left'), nudge(0, -STEP, 'up'), nudge(0, STEP, 'down'), nudge(STEP, 0, 'right'),
          h('button', { type: 'button', class: 'btn btn-small', id: 'cs-centre', disabled: !(cs.x || cs.y), onclick: () => put({ x: 0, y: 0 }, 'This caption back in its place') }, 'Back in place')),
          'Moves only this caption. Then you can use its spot for all of them.'),
        h('div', { class: 'row-actions' }, useSpot, useStyle, reset)));
  }

  function paintInspector() {
    inspector.replaceChildren();
    canvas.classList.toggle('can-move', !!(selected && findClip(tl, selected)?.track.id === 'fx'));
    refreshSplit = () => {};
    const found = selected ? findClip(tl, selected) : null;
    if (!found) {
      inspector.append(h('h2', { class: 'panel-title' }, 'Clip'), h('p', { class: 'muted' }, 'Select a clip on the tracks to edit it. Positions are whole frames at ' + rateLabel(r) + '.'));
      return;
    }
    const { track, clip } = found;
    const info = trackInfo(track.id);
    const a = clip.assetId ? amap.get(clip.assetId) : null;
    const set = async (patch, msg) => {
      Object.assign(clip, patch);
      await commit(msg);
    };
    const title = h('input', { type: 'text', value: clip.title || '', 'aria-label': 'Clip title' });
    title.addEventListener('change', () => set({ title: title.value }));
    const rows = [field('Title', title)];
    if (info.media) {
      const assetSel = select(assetOptions(assets, track.id), clip.assetId || '', { 'aria-label': 'Footage' });
      assetSel.addEventListener('change', () => {
        const na = amap.get(assetSel.value);
        if (!na) return set({ assetId: null });
        const want = secondsToFrames(framesToSeconds(clip.duration, r), na.rate);
        const len = Math.max(1, Math.min(want, secondsToFrames(na.durationSec, na.rate, 'floor')));
        set({ assetId: na.id, srcIn: 0, srcOut: len, duration: sourceDuration(0, len, na.rate, r) });
      });
      rows.push(field('Footage', assetSel));
      if (a) {
        rows.push(h('div', { class: 'row-2' },
          field('Source in', timeInput(clip.srcIn, a.rate, (f) => {
            const out = Math.max(f + 1, clip.srcOut);
            set({ srcIn: f, srcOut: out, duration: sourceDuration(f, out, a.rate, r) });
          })),
          field('Source out', timeInput(clip.srcOut, a.rate, (f) => {
            const out = Math.max(clip.srcIn + 1, f);
            set({ srcOut: out, duration: sourceDuration(clip.srcIn, out, a.rate, r) });
          }))));
        // Frame by frame: start or end one frame earlier or later. On the main track the rest
        // follows, so nothing opens a gap.
        const step = Math.max(1, Math.round((a.rate.num / a.rate.den) / (r.num / r.den)));
        const nudge = (edge, dir, label) => h('button', { class: 'btn btn-small nudge', type: 'button', dataset: { nudge: `${edge}${dir > 0 ? '+' : '-'}` }, title: label, 'aria-label': label, onclick: async () => {
          const delta = edge === 'in' ? dir * step : -dir * step;
          tl = trimClip(tl, clip.id, edge, delta, { assetRate: a.rate, rate: r, sourceFrames: secondsToFrames(a.durationSec, a.rate, 'floor') });
          await commit();
          if (!player.playing) {
            const f = findClip(tl, clip.id)?.clip;
            if (f) player.seek(edge === 'in' ? f.start : Math.max(f.start, clipEnd(f) - 1));
          }
        } }, dir < 0 ? '◀' : '▶');
        rows.push(h('div', { class: 'nudge-row' },
          h('span', { class: 'small' }, 'Start'), nudge('in', -1, 'Start one frame earlier'), nudge('in', 1, 'Start one frame later'),
          h('span', { class: 'small' }, 'End'), nudge('out', -1, 'End one frame earlier'), nudge('out', 1, 'End one frame later'),
          h('span', { class: 'small muted' }, '1 frame')));
        rows.push(h('p', { class: 'muted small' }, `Source is ${a.title}, ${rateLabel(a.rate)}${a.rateEstimated ? ' (estimated)' : ''}, ${formatTimecode(secondsToFrames(a.durationSec, a.rate, 'floor'), a.rate)} long.`));
      }
    }
    rows.push(h('div', { class: 'row-2' },
      field('Timeline in', timeInput(clip.start, r, (f) => set({ start: f }))),
      field('Length', timeInput(clip.duration, r, (f) => {
        if (info.media && a) {
          const out = clip.srcIn + Math.max(1, convertFrames(f, r, a.rate));
          set({ duration: Math.max(1, f), srcOut: out });
        } else set({ duration: Math.max(1, f) });
      }))));
    if (track.id === 'captions') {
      const text = h('textarea', { rows: 3, id: 'cap-text' }, clip.text || '');
      text.addEventListener('change', () => {
        // The words keep their timing when only their spelling changed; otherwise the caption
        // shows the new text without word timing.
        const next = text.value.trim().split(/\s+/).filter((x) => x && x !== '|');
        const words = clip.words?.length === next.length ? clip.words.map((w, i) => ({ ...w, w: next[i] })) : null;
        set({ text: text.value, words, ...(words ? {} : { kw: undefined }) });
      });
      rows.push(field('Text', text));
      const role = clip.role || (clip.title === 'Title card' ? 'title' : clip.title === 'Call to action' ? 'cta' : 'caption');
      if (role === 'chapter') {
        // The small label on the card's bar ("IN THIS VIDEO · Protein · 01 / 03").
        const chip = h('input', { type: 'text', id: 'chapter-chip', value: clip.chip || '', maxlength: '24', placeholder: 'e.g. Protein' });
        chip.addEventListener('change', () => set({ chip: chip.value.trim() || undefined }));
        rows.push(field('Label on the bar', chip, 'The point itself is the text above; the cards number themselves (01 / 03).'));
      }
      if (role === 'icon') {
        // The picture on the tile; the text is the word under it.
        const pick = select(ICONS.map((i) => [i.id, i.name]), clip.icon || 'bulb', { id: 'icon-pick', 'aria-label': 'Icon' });
        pick.addEventListener('change', () => set({ icon: pick.value, title: `Icon: ${ICONS.find((i) => i.id === pick.value)?.name || pick.value}` }));
        rows.push(field('Icon', pick, 'The text above is the word under the tile. It pops in as you say it; captions step aside while it is up.'));
      }
      if (role === 'big') {
        rows.push(h('p', { class: 'small muted', id: 'big-help' }, 'Put a | where the big coloured line starts, e.g. “still creating | bad edit”. Without one, the last word is in colour. Captions step aside while it is up.'));
      }
      if (role === 'caption' && clip.words?.length) {
        // Which words are highlighted, and whether the line is shown big.
        const keys = captionKeys(clip);
        const chips = h('div', { class: 'kw-chips', role: 'group', 'aria-label': 'Key words' }, clip.words.map((w, i) => h('button', {
          type: 'button', class: `kw-chip${keys.has(i) ? ' on' : ''}`, 'aria-pressed': String(keys.has(i)), 'data-i': String(i),
          onclick: () => {
            const on = captionKeys(clip);
            if (on.has(i)) on.delete(i);
            else on.add(i);
            set({ kw: 1, words: clip.words.map((x, k) => {
              const { k: _drop, ...rest } = x;
              return on.has(k) ? { ...rest, k: 1 } : rest;
            }) });
          },
        }, w.w)));
        rows.push(field('Key words (highlighted)', chips, 'Tap a word to highlight it or not.'));
        const big = h('input', { type: 'checkbox', id: 'cap-punch', checked: !!clip.emph });
        big.addEventListener('change', () => set({ emph: big.checked || undefined }));
        rows.push(h('label', { class: 'check' }, big, ' Show big: the key word slams in (punch text)'));
      }
      if (role === 'caption') rows.push(captionStyler(clip, set));
    }
    if (track.id === 'fx') rows.push(...animationControls(clip, set));
    if (track.id === 'main' || track.id === 'broll') {
      const z = h('input', { type: 'checkbox', checked: (clip.zoom || 1) > 1 });
      const was = (clip.zoom || 1) > 1 ? clip.zoom : 1.12;
      z.addEventListener('change', () => set({ zoom: z.checked ? was : 1 }));
      rows.push(h('label', { class: 'check' }, z, ` Close shot (${Math.round((was - 1) * 100)}% closer)`));
      // A slow push-in through the shot, toward your face when the app found it.
      const pi = h('input', { type: 'checkbox', id: 'clip-push', checked: (clip.push || 0) > 0 });
      pi.addEventListener('change', () => set({ push: pi.checked ? 0.05 : 0 }));
      rows.push(h('label', { class: 'check' }, pi, ` Slow push-in${a?.focus ? ' toward your face' : ''}`));
      if (track.id === 'broll') {
        // Split screen: this B-roll in the top half, you stay in the bottom half (tall formats).
        const tall = splitIn(project, { layout: 'split' });
        const sp = h('input', { type: 'checkbox', id: 'clip-split', checked: clip.layout === 'split', disabled: !tall });
        sp.addEventListener('change', () => set({ layout: sp.checked ? 'split' : undefined }));
        rows.push(h('label', { class: 'check' }, sp, ' Split screen: this on top, you below', tall ? '' : h('span', { class: 'small muted' }, ' (for tall formats: 9:16 or 4:5)')));
      }
      if (a?.width && a?.height) {
        // Which part of the picture shows when it is cropped (Fill, or a punch-in).
        const { width: W, height: H } = aspectSize(project.aspect, 1080);
        const r0 = placeRect(a.width, a.height, W, H, { ...clipFraming(project, clip), panX: 0, panY: 0 });
        const canX = r0.w > W + 1;
        const canY = r0.h > H + 1;
        const slider = (key, can, label) => {
          const inp = h('input', { type: 'range', min: -1, max: 1, step: 0.02, value: clip[key] || 0, disabled: !can, 'aria-label': label, id: `pan-${key}` });
          inp.addEventListener('input', () => {
            clip[key] = Number(inp.value);
            player.redraw();
          });
          inp.addEventListener('change', () => set({ [key]: Number(inp.value) || 0 }));
          return inp;
        };
        rows.push(field('Position in the frame', h('div', { class: 'control-group pan-row' },
          h('label', { class: 'small' }, 'Left – right ', slider('panX', canX, 'Left to right')),
          h('label', { class: 'small' }, 'Top – bottom ', slider('panY', canY, 'Top to bottom')),
          h('button', { class: 'btn btn-small', type: 'button', disabled: !(clip.panX || clip.panY), onclick: () => set({ panX: 0, panY: 0 }) }, 'Centre')),
        canX || canY ? 'Choose which part shows where the picture is cropped.' : 'The whole picture shows, so there is nothing to move. Choose Fill, or punch in, to crop.'));
      }
    }
    if (track.id === 'main' || track.id === 'audio') {
      const vol = h('input', { type: 'range', min: 0, max: 2, step: 0.05, value: clip.volume ?? 1, 'aria-label': 'Volume' });
      const out = h('output', { class: 'mono small' }, `${Math.round((clip.volume ?? 1) * 100)}%`);
      vol.addEventListener('input', () => (out.textContent = `${Math.round(vol.value * 100)}%`));
      vol.addEventListener('change', () => set({ volume: Number(vol.value) }));
      rows.push(field('Volume', h('div', { class: 'range-row' }, vol, out), 'Up to 200%. The mixer on the left moves a whole group, and mutes or solos it.'));
      if (track.id === 'audio') {
        const fade = (k, label) => {
          const sel = select(FADE_CHOICES.map((v) => [String(v), v ? `${v} s` : 'None']), String(clip[k] || 0), { id: `clip-${k}`, 'aria-label': label });
          sel.addEventListener('change', () => set(Number(sel.value) ? { [k]: Number(sel.value) } : { [k]: undefined }));
          return h('label', { class: 'small' }, `${label} `, sel);
        };
        rows.push(field('Fades', h('div', { class: 'control-group' }, fade('fadeIn', 'Fade in'), fade('fadeOut', 'Fade out'))));
      }
    }
    const splitBtn = h('button', { class: 'btn btn-small', onclick: () => split(track, clip), title: 'Move the playhead inside this clip to split it' }, 'Split at playhead');
    refreshSplit = () => (splitBtn.disabled = !(player.frame > clip.start && player.frame < clipEnd(clip)));
    refreshSplit();
    inspector.append(
      h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, `${info.name} clip`), h('span', { class: 'mono small muted' }, `${formatTimecode(clip.start, r)}–${formatTimecode(clipEnd(clip), r)}`)),
      h('div', { class: 'form' }, rows),
      h('div', { class: 'actions' },
        splitBtn,
        h('button', { class: 'btn btn-small btn-danger-ghost', onclick: () => removeSelected() }, 'Remove clip')));
  }

  // What the inspector shows for an animation: which one, where it sits, how big, mirrored.
  function animationControls(clip, set) {
    if (clip.transition) {
      const kind = select(TRANSITIONS, clip.transition, { id: 'fx-transition', 'aria-label': 'Transition' });
      kind.addEventListener('change', () => set({ transition: kind.value, title: TRANSITIONS.find(([id]) => id === kind.value)[1] }, `Changed to ${kind.value === 'dip' ? 'dip to black' : 'white flash'}`));
      return [field('Transition', kind), h('p', { class: 'small muted' }, 'On the cut: the picture flashes white or dips to black and back. Delete the clip for a plain cut.')];
    }
    const kind = select(ADDONS.map((a) => [a.id, `${a.label}: ${a.hint}`]), clip.addon || '', { id: 'fx-kind', 'aria-label': 'Animation' });
    kind.addEventListener('change', () => {
      const na = addonById(kind.value);
      if (na) set({ addon: na.id, title: na.label, duration: secondsToFrames(na.sec, r), x: undefined, y: undefined, size: undefined }, `Changed to ${na.label}`);
    });
    const place = addonPlacement(clip);
    const live = (key) => (e) => {
      clip[key] = Number(e.target.value);
      player.redraw();
    };
    const slider = (key, min, max, label) => {
      const inp = h('input', { type: 'range', min, max, step: 0.01, value: place[key], id: `fx-${key}`, 'aria-label': label });
      inp.addEventListener('input', live(key));
      inp.addEventListener('change', () => set({ [key]: Number(inp.value) }));
      return inp;
    };
    const spots = [['Top left', 0.24, 0.2], ['Top', 0.5, 0.2], ['Top right', 0.76, 0.2], ['Left', 0.24, 0.45], ['Middle', 0.5, 0.45], ['Right', 0.76, 0.45], ['Bottom left', 0.24, 0.68], ['Bottom', 0.5, 0.68], ['Bottom right', 0.76, 0.68]];
    const grid = h('div', { class: 'spot-grid', role: 'group', 'aria-label': 'Place it' }, spots.map(([label, x, y]) => {
      const on = Math.abs(place.x - x) < 0.02 && Math.abs(place.y - y) < 0.02;
      return h('button', { type: 'button', class: `spot${on ? ' on' : ''}`, title: label, 'aria-label': label, 'aria-pressed': String(on), onclick: () => set({ x, y }) }, h('span', { 'aria-hidden': 'true' }));
    }));
    const flip = h('input', { type: 'checkbox', id: 'fx-flip', checked: place.flip });
    flip.addEventListener('change', () => set({ flip: flip.checked }));
    return [
      field('Animation', kind),
      field('Place it', h('div', { class: 'fx-place' }, grid,
        h('div', { class: 'control-group' },
          h('label', { class: 'small' }, 'Left – right ', slider('x', 0, 1, 'Left to right')),
          h('label', { class: 'small' }, 'Top – bottom ', slider('y', 0, 1, 'Top to bottom')),
          h('label', { class: 'small' }, 'Size ', slider('size', 0.1, 1.2, 'Size')))),
      'Or drag it on the preview.'),
      h('div', { class: 'row-actions' },
        h('label', { class: 'check' }, flip, ' Mirror (point the other way)'),
        h('button', { class: 'btn btn-small', type: 'button', onclick: () => set({ x: undefined, y: undefined, size: undefined, flip: false }, 'Back to its usual place') }, 'Usual place')),
    ];
  }

  // Drag the selected animation on the preview to move it.
  canvas.addEventListener('pointerdown', (e) => {
    const f = selected ? findClip(tl, selected) : null;
    if (!f || f.track.id !== 'fx' || player.playing) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const clamp = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
    const move = (ev) => {
      f.clip.x = clamp((ev.clientX - rect.left) / rect.width);
      f.clip.y = clamp((ev.clientY - rect.top) / rect.height);
      if (player.frame < f.clip.start || player.frame >= clipEnd(f.clip)) player.seek(seekFor('fx', f.clip));
      else player.redraw();
    };
    move(e);
    canvas.setPointerCapture?.(e.pointerId);
    const up = async () => {
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      await commit();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  });

  async function split(track, clip) {
    const res = splitClip(tl, clip.id, player.frame, { rate: r, assets: amap });
    if (!res.id) return;
    tl = res.timeline;
    selected = res.id;
    await commit('Split');
  }

  // A selected animation is shown a moment in, where it is on screen (at its very first frame
  // it hasn't popped in yet).
  function seekFor(trackId, c) {
    if (trackId !== 'fx') return c.start;
    // A transition: on the cut, where it is strongest.
    if (c.transition) return c.start + Math.floor(c.duration / 2);
    return Math.min(clipEnd(c) - 1, c.start + secondsToFrames(0.6, r));
  }

  // An animation at the playhead (moved back so it ends with the edit).
  async function addAnimation(a, at = player.frame, { quiet = false } = {}) {
    const t = getTrack(tl, 'fx');
    const duration = secondsToFrames(a.sec, r);
    const start = Math.max(0, Math.min(at, total() - duration));
    const c = { id: uid('c'), title: a.label, addon: a.id, assetId: null, srcIn: null, srcOut: null, start, duration, zoom: 1, text: '', volume: 1 };
    t.clips.push(c);
    selected = c.id;
    await commit(quiet ? null : `${a.label} added at ${formatTimecode(start, r)}. Drag it on the preview to move it.`);
    await player.seek(seekFor('fx', c));
    // The picker sits under the preview: bring the preview into view to show where it went.
    // (Also when its top is hidden under the bar at the top of the screen.)
    const r0 = canvas.getBoundingClientRect();
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom || 0;
    if (r0.top < bar - 2 || r0.top > innerHeight - 40) window.scrollBy({ top: r0.top - bar - 8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return c;
  }

  // An icon or big words at the playhead, from the word being said there when there is one.
  async function addGraphic(kind) {
    const t = getTrack(tl, 'captions');
    const at = player.frame;
    const said = t.clips.find((c) => !c.role && c.words?.length && at >= c.start && at < c.start + c.duration);
    const wordsHere = said ? said.words.map((w) => w.w.replace(/[^\p{L}\p{N}'’$%-]/gu, '')).filter(Boolean) : [];
    let c;
    if (kind === 'icon') {
      // The word being said at the playhead first, then the nearest one with a picture.
      const sec = said ? framesToSeconds(at - said.start, r) : 0;
      const near = said ? said.words.map((w, i) => ({ w: wordsHere[i] || '', d: sec >= w.a && sec <= w.b ? 0 : Math.min(Math.abs(sec - w.a), Math.abs(sec - w.b)) })).sort((x, y) => x.d - y.d) : [];
      const hit = near.map((x) => [x.w, iconFor(x.w)]).find(([, id]) => id);
      const icon = hit ? hit[1] : 'bulb';
      c = { role: 'icon', icon, text: hit ? hit[0].toLowerCase() : 'idea', title: `Icon: ${ICONS.find((i) => i.id === icon)?.name}`, duration: secondsToFrames(1.5, r) };
    } else {
      const ws = wordsHere.length >= 2 ? wordsHere.slice(0, 5) : ['your', 'big', 'words'];
      c = { role: 'big', text: [...ws.slice(0, -1), '|', ws[ws.length - 1]].join(' '), title: 'Big words', duration: secondsToFrames(2, r) };
    }
    t.clips.push({ id: uid('c'), assetId: null, srcIn: null, srcOut: null, start: at, zoom: 1, volume: 1, ...c });
    selected = t.clips[t.clips.length - 1].id;
    await commit(kind === 'icon' ? 'Added an icon' : 'Added big words');
  }

  async function addClip(trackId) {
    if (trackId === 'fx') {
      let chosen = null;
      const picker = addonPicker((a) => {
        chosen = a;
        picker.closest('dialog')?.querySelector('.dlg-head .icon-btn')?.click();
      }, () => lookOf(project).accent);
      await dialog({ title: 'Add an animation', body: h('div', { class: 'form' }, h('p', { class: 'small muted' }, `Added at the playhead (${formatTimecode(player.frame, r)}). Hover or focus one to see it move.`), picker), buttons: [], wide: true });
      if (chosen) await addAnimation(chosen);
      return;
    }
    const t = getTrack(tl, trackId);
    const info = trackInfo(trackId);
    const at = trackId === 'main' ? Math.max(0, ...t.clips.map(clipEnd)) : player.frame;
    const c = { id: uid('c'), title: info.name, assetId: null, srcIn: null, srcOut: null, start: at, duration: secondsToFrames(2, r), zoom: 1, text: '', volume: trackId === 'audio' ? 0.3 : 1 };
    if (info.media) {
      const opts = assetOptions(assets, trackId).filter(([v]) => v);
      if (!opts.length) {
        toast('Import footage in the Footage Library first.', 'error');
        return;
      }
      const sel = select(opts, opts[0][0], { id: 'add-asset' });
      const pick = await dialog({ title: `Add to ${info.name}`, body: h('div', { class: 'form' }, field('Footage', sel, trackId === 'main' ? 'Added at the end of the main track, full length.' : 'Added at the playhead.')), buttons: [{ label: 'Cancel', value: null }, { label: 'Add', kind: 'primary', value: () => sel.value }] });
      if (!pick) return;
      const a = amap.get(pick);
      const len = trackId === 'main' ? secondsToFrames(a.durationSec, a.rate, 'floor') : Math.min(secondsToFrames(trackId === 'audio' ? framesToSeconds(total(), r) : 2.5, a.rate), secondsToFrames(a.durationSec, a.rate, 'floor'));
      Object.assign(c, { assetId: a.id, title: a.title, srcIn: 0, srcOut: Math.max(1, len), duration: sourceDuration(0, Math.max(1, len), a.rate, r) });
    } else {
      c.text = 'Your caption';
      c.title = 'Caption';
    }
    t.clips.push(c);
    selected = c.id;
    await commit();
  }

  async function paintVersions() {
    const versions = await listTimelineVersions(project.id);
    versionsEl.replaceChildren(
      h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, 'Versions'),
        h('button', { class: 'btn btn-small btn-primary', onclick: async () => {
          const note = h('input', { type: 'text', placeholder: 'e.g. Tighter intro', id: 'ver-note' });
          const ok = await dialog({ title: 'Save version', body: h('div', { class: 'form' }, field('Note', note, 'A version is a frozen copy. Renders always point at a saved version.')), buttons: [{ label: 'Cancel', value: null }, { label: 'Save version', kind: 'primary', value: () => note.value }] });
          if (ok === null) return;
          const res = await runJob({ station: 'editor', type: 'version', label: `Save version of ${project.title}`, projectId: project.id }, async () => {
            const out = await saveTimelineVersion(project, tl, ok);
            return { ...out, summary: out.created ? `Saved version ${out.version.version}` : `No changes since version ${out.version.version}` };
          });
          toast(res.created ? `Saved version ${res.version.version}` : `Nothing changed since version ${res.version.version}`);
          paintVersions();
        } }, 'Save version')),
      versions.length ? h('ul', { class: 'versions' }, versions.map((v) => h('li', null,
        h('span', { class: 'mono' }, `v${v.version}`),
        h('span', { class: 'version-note' }, v.note || 'No note', h('span', { class: 'muted small' }, ` · ${fmtAgo(v.createdAt)} · ${v.hash.slice(0, 8)}`)),
        h('button', { class: 'btn btn-small', onclick: async () => {
          if (!(await confirmDialog(`Restore version ${v.version}? Your current timeline is saved as a version first.`, { confirm: 'Restore', kind: 'primary', title: 'Restore version' }))) return;
          await saveTimelineVersion(project, tl, 'Before restoring an older version');
          tl = withAllTracks(JSON.parse(JSON.stringify(v.timeline)));
          selected = null;
          await commit(`Restored version ${v.version}`);
          paintVersions();
        } }, 'Restore')))) : h('p', { class: 'muted' }, 'No saved versions yet.'));
  }

  if (!tl.tracks.some((t) => t.clips.length)) {
    body.prepend(h('div', { class: 'panel callout-soft' }, h('p', null, 'The timeline is empty. Approve suggestions in the ', h('button', { class: 'link', onclick: () => show('blueprint') }, 'Blueprint'), ' tab and send them here, or add clips with the buttons below.')));
  }
  paintTracks();
  paintInspector();
  paintVersions();
  if (selected) {
    const f = findClip(tl, selected);
    if (f) await player.seek(f.clip.start);
  }
  // Space plays and pauses, unless you're typing in a field or a button has focus.
  // Ctrl+Z (Cmd+Z on a Mac) undoes, Ctrl+Shift+Z or Ctrl+Y redoes, unless you're typing.
  const onSpace = (e) => {
    const t = e.target;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable || document.querySelector('dialog[open]');
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) stepHistory(redoStack, undoStack, 'Redone');
        else stepHistory(undoStack, redoStack, 'Undone');
        return;
      }
    }
    // V: a voice note (say the revision).
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && e.key === 'v') {
      e.preventDefault();
      if (player.playing) playBtn.click();
      revisions.toggleVoice();
      return;
    }
    // I and O mark a part of the timeline for a revision.
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && (e.key === 'i' || e.key === 'o')) {
      e.preventDefault();
      if (e.key === 'i') revisions.markIn();
      else revisions.markOut();
      return;
    }
    if (e.key !== ' ' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (typing || t instanceof HTMLButtonElement) return;
    e.preventDefault();
    playBtn.click();
  };
  document.addEventListener('keydown', onSpace);
  return () => {
    document.removeEventListener('keydown', onSpace);
    view.destroy();
    player.destroy();
  };
}

// A grid of the add-on animations: a still of each, which plays while you hover or focus it,
// in the project's accent colour (accentOf() gives it; grid.repaint() after it changes).
let thumbLayers = null;
function addonPicker(onPick, accentOf = () => DEFAULT_ACCENT) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = 128;
  const T = ADDON_THUMBS.size;
  const stills = [];
  const grid = h('div', { class: 'addon-grid' }, ADDONS.map((a, i) => {
    const cv = h('canvas', { width: S, height: S, class: 'addon-still', 'aria-hidden': 'true' });
    const ctx = cv.getContext('2d');
    let raf = 0;
    let want = false;
    const paintStill = async () => {
      thumbLayers ||= loadLayers(ADDON_THUMBS, 'picture').catch((e) => {
        thumbLayers = null;
        throw e;
      });
      const layers = await thumbLayers.catch(() => null);
      if (!layers || btn.classList.contains('playing')) return;
      ctx.clearRect(0, 0, S, S);
      drawLayers(ctx, layers, { sx: i * T, sy: 0, sw: T, sh: T }, { x: 0, y: 0, w: S, h: S }, accentOf());
    };
    stills.push(paintStill);
    const play = async () => {
      want = true;
      if (still) return;
      const layers = await loadAddon(a.id).catch(() => null);
      if (!layers || !want) return;
      btn.classList.add('playing');
      const loop = Math.max(a.sec, a.frames / a.fps) + 0.4;
      const t0 = performance.now();
      const accent = accentOf();
      const sc = Math.min(S / a.w, S / a.h);
      const dst = { x: (S - a.w * sc) / 2, y: (S - a.h * sc) / 2, w: a.w * sc, h: a.h * sc };
      cancelAnimationFrame(raf);
      const tick = (now) => {
        const k = addonFrame(a, ((now - t0) / 1000) % loop);
        ctx.clearRect(0, 0, S, S);
        if (k >= 0) drawLayers(ctx, layers, sheetCell(a, k), dst, accent);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      want = false;
      cancelAnimationFrame(raf);
      if (btn.classList.contains('playing')) {
        btn.classList.remove('playing');
        paintStill();
      }
    };
    const btn = h('button', {
      type: 'button', class: 'addon-btn', title: a.hint, 'aria-label': `Add ${a.label}: ${a.hint}`, 'data-addon': a.id,
      onclick: () => onPick(a), onpointerenter: play, onpointerleave: stop, onfocus: play, onblur: stop,
    },
    cv,
    h('span', { class: 'addon-name' }, a.label));
    return btn;
  }));
  grid.repaint = () => stills.forEach((f) => f());
  grid.repaint();
  return grid;
}

// "2 sentences cut, 1 stumble trimmed, 2 punch-ins. "
function claudeCounts(sum) {
  const n = (k, one, many) => (sum[k] ? `${sum[k]} ${sum[k] === 1 ? one : many}` : '');
  const parts = [n('aiCuts', 'sentence cut', 'sentences cut'), n('aiTrims', 'stumble trimmed', 'stumbles trimmed'), n('aiEmphasis', 'line marked for a punch-in', 'lines marked for punch-ins')].filter(Boolean);
  return parts.length ? `${parts.join(', ')}. ` : '';
}

// ---- QA -------------------------------------------------------------------------------

async function qaTab(body, project, { show }) {
  const tl = await getTimeline(project.id);
  const amap = await assetsMap();
  const ids = [...new Set((getTrack(tl, 'main')?.clips || []).map((c) => c.assetId).filter(Boolean))];
  const analyses = new Map();
  for (const id of ids) {
    const an = await get('analyses', id);
    if (an) analyses.set(id, an);
  }
  const issues = checkTimeline(tl, project, amap, { transcripts: await alignedTranscripts(ids), analyses });
  const counts = { error: 0, warning: 0, info: 0 };
  for (const i of issues) counts[i.severity]++;
  const renders = (await byIndex('renders', 'projectId', project.id)).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  await runJob({ station: 'qa', type: 'timeline-qa', label: `Check ${project.title}`, projectId: project.id }, async () => ({ summary: counts.error ? `${counts.error} problem${counts.error === 1 ? '' : 's'} to fix` : 'Timeline passes structural checks' }));

  body.append(h('section', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, 'Timeline checks'),
      h('div', { class: 'chips' }, chip(`${counts.error} errors`, counts.error ? 'error' : 'done'), chip(`${counts.warning} warnings`, counts.warning ? 'waiting' : 'done'), chip(`${counts.info} notes`, 'idle'))),
    h('p', { class: 'muted small' }, 'Checks structure only: missing media, ranges, overlaps, gaps, and placeholders. Picture and sound are checked by the render worker.'),
    issues.length ? h('ul', { class: 'issues' }, issues.map((i) => h('li', { class: `issue is-${i.severity}` },
      chip(i.severity, i.severity === 'error' ? 'error' : i.severity === 'warning' ? 'waiting' : 'idle'),
      h('span', null, i.message),
      i.clipId ? h('button', { class: 'btn btn-small', onclick: () => {
        state.focusClipId = i.clipId;
        show('timeline');
      } }, 'Show') : null))) : h('p', { class: 'ok-text' }, 'No problems found. Save a version and export it from the Render Queue.')));

  body.append(h('section', { class: 'panel' },
    h('h2', { class: 'panel-title' }, 'Render reports'),
    renders.length ? h('ul', { class: 'reports' }, renders.map((rr) => {
      const rep = rr.report;
      const w = rep.qa?.warnings || [];
      return h('li', { class: 'report' },
        h('div', { class: 'panel-head' },
          h('strong', null, `${rep.output.file}`),
          chip(rep.verified ? 'Verified' : 'Not verified', rep.verified ? 'done' : 'error')),
        h('p', { class: 'muted small mono' }, `Timeline v${rep.timelineVersion ?? '?'} · ${rep.output.width}×${rep.output.height} · ${rep.output.durationSec.toFixed(2)}s · ${rep.qa?.loudness?.integrated ?? '?'} LUFS · imported ${fmtAgo(rr.importedAt)}`),
        w.length ? h('ul', { class: 'issues' }, w.map((x) => h('li', { class: `issue is-${x.severity}` }, chip(x.severity, x.severity === 'error' ? 'error' : x.severity === 'warning' ? 'waiting' : 'idle'), h('span', null, x.message)))) : h('p', { class: 'ok-text small' }, 'No QA warnings.'));
    })) : h('p', { class: 'muted' }, 'No render reports yet. Export from the Render Queue, run the worker, then import its report there.')));
}
