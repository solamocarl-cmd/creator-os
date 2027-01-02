import { h, field, select, toast, progressBar, emptyState } from '../ui.js';
import { listAssets, listProjects, createProject, createBlueprint, activeDna, get, alignedTranscript } from '../store.js';
import { analyzeAsset, grabFramesAt } from '../media.js';
import { runJob } from '../jobs.js';
import { frameUrl } from '../db.js';
import { formatSeconds } from '../time.js';
import { DIRECTIONS, PACING_SHOT_SEC, targetShotLength } from '../blueprint.js';
import { importFiles, assetMetaLine, previewDialog } from './footage.js';
import { state } from '../state.js';
import { referenceClaudePanel, settingsLink } from './claude-ui.js';
import { goalFields } from './goal-ui.js';
import { hasClaudeKey, directEdit, directorFrameTimes } from '../ai-claude.js';
import { findRetakes } from '../words.js';
import { addLinkReference, PLATFORMS } from '../links.js';
import { openTapper } from './tapper.js';
import { recordFromPlayer, saveRecording } from './link-record.js';
import { styleLibraryPanel, styleMatchBlock, copyStyleBlock } from './styles-ui.js';
import { lookBlock, LOOK_V } from './ref-look-ui.js';

const linkLabel = (a) => `${a.title} (${PLATFORMS[a.platform]?.name || 'link'} link)`;

const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

// Shot strip: each shot is a bar whose width is its share of the video; height is its length.
function shotStrip(analysis) {
  const W = 600;
  const H = 70;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H + 18}`, class: 'chart', role: 'img', 'aria-label': `${analysis.shotCount} shots, average ${analysis.avgShotSec}s` });
  const D = analysis.durationSec;
  const maxLen = Math.max(...analysis.shots.map((s) => s.end - s.start), 1);
  svg.append(svgEl('line', { x1: 0, y1: H, x2: W, y2: H, class: 'chart-axis' }));
  for (const s of analysis.shots) {
    const x = (s.start / D) * W;
    const w = Math.max(1, ((s.end - s.start) / D) * W - 1.5);
    const bh = Math.max(3, ((s.end - s.start) / maxLen) * (H - 6));
    const r = svgEl('rect', { x: x.toFixed(1), y: (H - bh).toFixed(1), width: w.toFixed(1), height: bh.toFixed(1), rx: 1.5, class: 'chart-bar' });
    const t = svgEl('title', {});
    t.textContent = `${formatSeconds(s.start)}–${formatSeconds(s.end)} (${(s.end - s.start).toFixed(2)}s)`;
    r.append(t);
    svg.append(r);
  }
  const lab = (x, text, anchor) => {
    const el = svgEl('text', { x, y: H + 14, class: 'chart-label', 'text-anchor': anchor });
    el.textContent = text;
    svg.append(el);
  };
  lab(0, '0:00', 'start');
  lab(W, formatSeconds(D), 'end');
  return svg;
}

function levelLine(analysis) {
  const data = analysis.energy || [];
  if (!data.length) return null;
  const W = 600;
  const H = 50;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H + 18}`, class: 'chart', role: 'img', 'aria-label': 'Audio level over time with pauses shaded' });
  const D = analysis.durationSec;
  for (const [a, b] of analysis.silences || []) {
    svg.append(svgEl('rect', { x: ((a / D) * W).toFixed(1), y: 0, width: Math.max(1, ((b - a) / D) * W).toFixed(1), height: H, class: 'chart-shade' }));
  }
  const step = W / Math.max(1, data.length - 1);
  const d = data.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(H - v * (H - 4)).toFixed(1)}`).join('');
  svg.append(svgEl('path', { d: `${d}L${W},${H}L0,${H}Z`, class: 'chart-area' }));
  svg.append(svgEl('path', { d, class: 'chart-line' }));
  if (analysis.loudest) {
    const x = (analysis.loudest.start / D) * W;
    svg.append(svgEl('rect', { x: x.toFixed(1), y: 0, width: Math.max(2, ((analysis.loudest.end - analysis.loudest.start) / D) * W).toFixed(1), height: H, class: 'chart-mark' }));
  }
  svg.append(svgEl('line', { x1: 0, y1: H, x2: W, y2: H, class: 'chart-axis' }));
  const t = svgEl('text', { x: 0, y: H + 14, class: 'chart-label' });
  t.textContent = 'Shaded: pauses · Outlined: loudest 3 s';
  svg.append(t);
  return svg;
}

function stat(label, value, note) {
  return h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, value), note ? h('span', { class: 'stat-note' }, note) : null);
}

async function evidenceGrid(analysis) {
  const grid = h('div', { class: 'evidence' });
  for (const e of analysis.evidence || []) {
    const url = await frameUrl(e.frameId);
    if (!url) continue;
    grid.append(h('figure', null, h('img', { src: url, alt: e.label, loading: 'lazy' }), h('figcaption', { class: 'mono' }, e.label)));
  }
  return grid;
}

export async function renderReference(view) {
  const assets = await listAssets();
  const videos = assets.filter((a) => a.kind === 'video' && a.blobId);
  const links = assets.filter((a) => a.kind === 'link' && a.embedUrl);
  const refOptions = [['', 'Choose a reference video'], ...videos.filter((a) => a.role === 'reference').map((a) => [a.id, a.title]), ...links.map((a) => [a.id, linkLabel(a)]), ...videos.filter((a) => a.role !== 'reference').map((a) => [a.id, `${a.title} (${a.role})`])];
  const srcOptions = [['', 'Choose your recording'], ...videos.filter((a) => a.role === 'source').map((a) => [a.id, a.title]), ...videos.filter((a) => a.role !== 'source' && a.role !== 'reference').map((a) => [a.id, `${a.title} (${a.role})`])];

  const refSel = select(refOptions, state.refId || refOptions.find(([v]) => v && [...videos, ...links].find((a) => a.id === v)?.role === 'reference')?.[0] || '', { id: 'ref-asset' });
  const srcSel = select(srcOptions, state.srcId || srcOptions.find(([v]) => v && videos.find((a) => a.id === v)?.role === 'source')?.[0] || '', { id: 'src-asset' });
  const refUpload = h('input', { type: 'file', accept: 'video/*', id: 'ref-upload', class: 'visually-hidden' });
  const srcUpload = h('input', { type: 'file', accept: 'video/*', id: 'src-upload', class: 'visually-hidden' });
  const linkInput = h('input', { type: 'url', id: 'ref-link', inputmode: 'url', autocomplete: 'off', placeholder: 'Paste a TikTok, Instagram or Facebook link', 'aria-label': 'Reference video link' });
  const linkBtn = h('button', { class: 'btn btn-small', id: 'ref-link-add', type: 'button' }, 'Add link');
  const results = h('div', { class: 'stack' });
  const plan = h('div');

  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'Reference Lab'), h('h1', null, 'Learn from a reference')),
      h('p', { class: 'muted page-sub' }, 'Measures pacing and audio in your browser: shot lengths from frame differences, pauses and loud moments from the soundtrack. Measuring uses no AI and nothing is uploaded. Or paste a TikTok, Instagram or Facebook link: record it from its player as it plays and the app copies its whole style, or tap the cuts for its pace. With your Anthropic key, Claude can also explain the edit from these measurements.')),
    h('section', { class: 'panel' },
      h('div', { class: 'row-2' },
        h('div', { class: 'stack-sm' },
          field('Reference video', refSel, 'A video whose pacing you want to learn from. It is only measured, never used in your edit.'),
          h('label', { class: 'btn btn-small', for: 'ref-upload' }, 'Upload a reference'), refUpload,
          h('div', { class: 'link-row' }, linkInput, linkBtn),
          h('p', { class: 'muted small' }, 'No download needed: the video plays here in its own player. Record it as it plays to copy its whole style (Chrome or Edge on a computer), or tap each cut for its pace.')),
        h('div', { class: 'stack-sm' },
          field('Your original recording', srcSel, 'The footage you want to edit.'),
          h('label', { class: 'btn btn-small', for: 'src-upload' }, 'Upload a recording'), srcUpload)),
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', id: 'measure-btn', onclick: () => measure(false) }, 'Measure both'),
        h('button', { class: 'btn', onclick: () => measure(true) }, 'Measure again'))),
    results,
    plan,
    await styleLibraryPanel(),
  );

  const onUpload = (input, role, sel) => input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    toast(`Importing ${f.name}…`);
    const [a] = await importFiles([f], role, (_a, err) => err && toast(err.message, 'error', 6000));
    if (a) {
      if (role === 'reference') state.refId = a.id;
      else state.srcId = a.id;
      sel.append(h('option', { value: a.id }, a.title));
      sel.value = a.id;
      toast(`Imported “${a.title}”`);
    }
  });
  onUpload(refUpload, 'reference', refSel);
  onUpload(srcUpload, 'source', srcSel);
  refSel.addEventListener('change', () => (state.refId = refSel.value));

  async function addLink() {
    if (linkBtn.disabled) return; // already adding (paste and Enter can both fire)
    const raw = linkInput.value.trim();
    if (!raw) {
      linkInput.focus();
      toast('Paste a link first. In the app, tap Share → Copy link.', 'error');
      return;
    }
    linkBtn.disabled = true;
    try {
      const a = await addLinkReference(raw);
      linkInput.value = '';
      state.refId = a.id;
      refSel.append(h('option', { value: a.id }, linkLabel(a)));
      refSel.value = a.id;
      await copyLink(a);
    } catch (e) {
      toast(e.message, 'error', 7000);
    } finally {
      linkBtn.disabled = false;
    }
  }
  // A link: record it from its player, so everything is copied (its look, captions, graphics,
  // sound), or tap its cuts for its pace only.
  async function copyLink(a) {
    const r = await recordFromPlayer(a);
    if (r?.file) {
      const bar = progressBar(0);
      const msg = h('span', { class: 'muted small' }, 'Adding the recording…');
      const row = h('div', { class: 'panel progress-panel' }, msg, bar);
      results.prepend(row);
      let v = null;
      try {
        v = await saveRecording(a, r, (_f, pct, m) => { bar.set(pct); msg.textContent = m || 'Adding the recording…'; });
      } catch (e) {
        toast(`Couldn’t add the recording: ${e.message}`, 'error', 8000);
      } finally {
        row.remove();
      }
      if (!v) return;
      state.refId = v.id;
      refSel.append(h('option', { value: v.id }, r.picked ? v.title : `${v.title} (recorded)`));
      refSel.value = v.id;
      toast(`${r.picked ? 'Added' : 'Recorded'} “${v.title}”${r.picked || r.sound ? '' : r.silent ? ' (no sound reached it: is this tab muted?)' : ' (without sound)'}. Reading it…`);
      if (srcSel.value) await measure(false);
      else {
        const refA = await ensureAnalysis(v, false, 'Measure reference').catch((e) => (toast(e.message, 'error', 6000), null));
        if (refA) await showRefOnly(v, refA);
      }
      return;
    }
    if (!r?.tap) return;
    const tapped = await openTapper(a);
    if (tapped) a.durationSec = tapped.durationSec;
    if (tapped && srcSel.value) await measure(false);
    else if (tapped) await showRefOnly(a, tapped);
  }
  linkBtn.addEventListener('click', addLink);
  linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addLink();
    }
  });
  // Pasting a whole share message (text + link) is fine: the link is picked out of it.
  linkInput.addEventListener('paste', () => setTimeout(() => /https?:\/\//.test(linkInput.value) && addLink(), 0));
  srcSel.addEventListener('change', () => (state.srcId = srcSel.value));

  async function ensureAnalysis(asset, force, label) {
    let a = force ? null : await get('analyses', asset.id);
    if (a) return a;
    if (asset.kind === 'link') {
      a = await openTapper(asset);
      if (!a) throw new Error(`“${asset.title}” isn't timed yet. Play it and tap the cuts, then save.`);
      asset.durationSec = a.durationSec; // the tapper saved it; keep this copy in step
      return a;
    }
    const bar = progressBar(0);
    const msg = h('span', { class: 'muted small' }, `Measuring ${asset.title}…`);
    const row = h('div', { class: 'panel progress-panel' }, msg, bar);
    results.append(row);
    try {
      a = await runJob({ station: 'reference', type: 'analyze', label: `${label}: ${asset.title}` }, (u) => analyzeAsset(asset, (p, m) => {
        u(p, m);
        bar.set(p);
        msg.textContent = `${m} · ${asset.title}`;
      }));
      return a;
    } finally {
      row.remove();
    }
  }

  async function measure(force) {
    const all = await listAssets();
    const ref = all.find((a) => a.id === refSel.value);
    const src = all.find((a) => a.id === srcSel.value);
    if (!src) {
      if (ref?.kind === 'link') {
        const refA = await ensureAnalysis(ref, force, 'Tap reference').catch((e) => (toast(e.message, 'error', 6000), null));
        if (refA) await showRefOnly(ref, refA);
        return;
      }
      toast('Choose or upload your original recording first.', 'error');
      return;
    }
    results.replaceChildren();
    plan.replaceChildren();
    try {
      const refA = ref ? await ensureAnalysis(ref, force, 'Measure reference') : null;
      const srcA = await ensureAnalysis(src, force, 'Measure recording');
      await show(ref, refA, src, srcA);
    } catch (e) {
      results.append(h('div', { class: 'panel error-panel' }, h('strong', null, 'Measuring failed. '), e.message));
    }
  }

  // A tapped link with no recording chosen yet: show its profile on its own.
  async function showRefOnly(ref, refA) {
    results.replaceChildren(await refPanel(ref, refA), await referenceClaudePanel(ref, refA),
      h('div', { class: 'panel callout-soft' }, h('p', null, 'Now choose or upload your original recording above and press ', h('strong', null, 'Measure both'), ' to make a blueprint that follows this pacing.')));
    plan.replaceChildren();
  }

  async function retap(ref) {
    const a = await openTapper(ref);
    if (!a) return;
    if (srcSel.value) await measure(false);
    else await showRefOnly(await get('assets', ref.id), a);
  }

  async function refPanel(ref, refA) {
    const isLink = ref.kind === 'link';
    const untapped = isLink && !(refA.cuts?.length);
    // A video file: the app reads how it looks and sounds (free, on this device), and the style
    // match and Copy this edit use that, not only the cut timing.
    const canMatch = refA.avgShotSec && !untapped;
    const savedLook = refA.lookV === LOOK_V ? refA.look : null;
    const matchWrap = h('div', { class: 'style-match-wrap' }, canMatch ? styleMatchBlock(refA, savedLook) : null);
    const copyEl = canMatch ? copyStyleBlock(ref, refA) : null;
    const lookEl = canMatch && !isLink && ref.kind === 'video' ? lookBlock(ref, refA, { onLook: (spec) => {
      matchWrap.replaceChildren(styleMatchBlock(refA, spec) || '');
      copyEl?.refresh?.();
    } }) : null;
    return h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, `Reference profile · ${ref.title}`),
          isLink
            ? h('div', { class: 'actions-inline' },
              h('button', { class: 'btn btn-small btn-primary', id: 'ref-record', onclick: () => copyLink(ref) }, 'Copy everything: record it'),
              h('button', { class: 'btn btn-small', id: 'ref-retap', onclick: () => retap(ref) }, 'Tap again'),
              h('a', { class: 'btn btn-small', href: ref.url, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${PLATFORMS[ref.platform]?.name || 'site'}`))
            : h('button', { class: 'btn btn-small', onclick: () => previewDialog(ref) }, 'Watch')),
        h('p', { class: 'muted small mono' }, assetMetaLine(ref)),
        refA.shotCount ? h('div', { class: 'stats' },
          stat('Shots', String(refA.shotCount)),
          stat('Average shot', `${refA.avgShotSec}s`, `median ${refA.medianShotSec}s`),
          stat('Cuts per minute', String(refA.cutsPerMin)),
          stat('First cut', refA.firstCutSec !== null ? `${refA.firstCutSec.toFixed(2)}s` : 'none'),
          isLink ? stat('Measured by', 'your taps', '±0.3 s per cut') : stat('Talking time', refA.activeRatio !== undefined ? `${Math.round(refA.activeRatio * 100)}%` : '–', 'share of time above the pause level'),
          isLink ? null : stat('Level', refA.rmsDb !== undefined ? `${refA.rmsDb} dBFS` : '–', 'RMS, not LUFS')) : null,
        // A link with no cuts tapped is one long shot to the app: say so, don't match styles to it.
        untapped ? h('div', { class: 'callout-soft ref-untapped', id: 'ref-untapped' },
          h('p', null, h('strong', null, 'No cuts tapped yet, so nothing is copied from this link.'), ' A link is never downloaded: the app only knows the cuts you tap while it plays. Press ', h('strong', null, 'Tap again'), ' and tap each cut.'),
          h('p', null, 'To copy its captions, graphics, zooms, transitions, colour and music too, press ', h('strong', null, 'Copy everything: record it'), ' (Chrome or Edge on a computer), or save the video (TikTok: Share → Save video) and drop the file on ', h('a', { href: '#make' }, 'Make a video → Copy a video you like'), '.')) : null,
        lookEl,
        matchWrap,
        copyEl,
        refA.shots && !untapped ? h('div', { class: 'chart-wrap' }, h('h3', { class: 'chart-title' }, 'Shot lengths'), shotStrip(refA)) : null,
        refA.energy?.length ? h('div', { class: 'chart-wrap' }, h('h3', { class: 'chart-title' }, 'Audio level'), levelLine(refA)) : null,
        refA.evidence?.length ? h('details', { class: 'evidence-wrap' }, h('summary', null, `Evidence frames (${refA.evidence.length})`), await evidenceGrid(refA)) : null,
        h('ul', { class: 'notes' }, (refA.notes || []).map((n) => h('li', { class: 'muted small' }, n))));
  }

  async function show(ref, refA, src, srcA) {
    const dna = await activeDna();
    results.replaceChildren();
    if (ref && refA) {
      results.append(await refPanel(ref, refA));
      results.append(await referenceClaudePanel(ref, refA));
    } else {
      results.append(h('div', { class: 'panel callout-soft' }, h('p', null, 'No reference chosen. The blueprint will follow your Editing DNA only.')));
    }

    results.append(h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, `Your recording · ${src.title}`), h('button', { class: 'btn btn-small', onclick: () => previewDialog(src) }, 'Watch')),
      h('p', { class: 'muted small mono' }, assetMetaLine(src)),
      h('div', { class: 'stats' },
        stat('Length', formatSeconds(src.durationSec)),
        stat('Pauses', srcA.hasAudio === false ? 'no audio' : String((srcA.silences || []).filter(([a, b]) => b - a >= dna.prefs.minSilenceSec).length), `${dna.prefs.minSilenceSec}s or longer`),
        stat('Removable', srcA.silences ? `${(srcA.silences || []).filter(([a, b]) => b - a >= dna.prefs.minSilenceSec).reduce((s, [a, b]) => s + (b - a - 0.2), 0).toFixed(1)}s` : '–', 'if pauses are trimmed'),
        stat('Loudest 3 s', srcA.loudest ? `${formatSeconds(srcA.loudest.start)}` : '–', 'hook candidate')),
      srcA.energy?.length ? h('div', { class: 'chart-wrap' }, h('h3', { class: 'chart-title' }, 'Audio level'), levelLine(srcA)) : null,
      h('ul', { class: 'notes' }, (srcA.notes || []).map((n) => h('li', { class: 'muted small' }, n)))));

    // Comparison with Editing DNA
    const dnaShot = PACING_SHOT_SEC[dna.prefs.pacing];
    const rows = [
      ['Shot length', refA?.avgShotSec ? `${refA.avgShotSec}s average` : '–', `${dnaShot}s (${dna.prefs.pacing})`],
      ['Opening', refA?.firstCutSec != null ? `first cut at ${refA.firstCutSec.toFixed(2)}s` : '–', `${dna.prefs.hookSeconds}s hook, ${dna.prefs.hookStrategy === 'loudest' ? 'loudest moment first' : 'from the start'}`],
      ['Pauses', refA?.activeRatio !== undefined ? `${Math.round(refA.activeRatio * 100)}% talking` : '–', dna.prefs.trimSilence ? `trim pauses over ${dna.prefs.minSilenceSec}s` : 'keep pauses'],
      ['Length', refA ? formatSeconds(refA.durationSec) : '–', `${dna.prefs.targetLengthSec}s target`],
    ];
    results.append(h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, `Reference vs your Editing DNA (version ${dna.version})`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Reference (measured)'), h('th', null, 'Your DNA (explicit)'))),
        h('tbody', null, rows.map(([a, b, c]) => h('tr', null, h('th', { scope: 'row' }, a), h('td', null, b), h('td', null, c)))))),
      h('p', { class: 'muted small' }, 'Your explicit settings win unless you pick a direction that follows the reference below.')));

    // Blueprint form
    // (An untapped link is one long shot: there's no pacing to follow.)
    const hasRef = !!refA?.avgShotSec && !(ref?.kind === 'link' && !refA.cuts?.length);
    const dirSel = h('div', { class: 'radio-list', role: 'radiogroup', 'aria-label': 'Creative direction' });
    const preview = h('p', { class: 'muted small' });
    for (const d of DIRECTIONS) {
      const input = h('input', { type: 'radio', name: 'direction', value: d.id, id: `dir-${d.id}`, disabled: d.needsReference && !hasRef, checked: hasRef ? d.id === 'match' : d.id === 'dna' });
      input.addEventListener('change', updatePreview);
      dirSel.append(h('label', { class: 'radio', for: `dir-${d.id}` }, input, d.label));
    }
    function updatePreview() {
      const dir = dirSel.querySelector('input:checked')?.value || 'dna';
      const t = targetShotLength(dir, dna.prefs, refA);
      preview.textContent = `Shots will aim for about ${t.sec.toFixed(1)}s, from ${t.why}.`;
    }
    updatePreview();
    const brief = h('textarea', { rows: 3, id: 'brief', placeholder: 'First line becomes the title card. Mention what to show, e.g.:\nMy 5am coffee routine\ncoffee, kitchen, sunrise' });
    const projects = await listProjects({ includeArchived: false });
    const projSel = select([['__new', 'New project'], ...projects.map((p) => [p.id, p.title])], state.projectId && projects.find((p) => p.id === state.projectId) ? state.projectId : '__new', { id: 'bp-project' });
    const newTitle = h('input', { type: 'text', id: 'bp-new-title', value: src.title });
    const newTitleField = field('New project title', newTitle);
    projSel.addEventListener('change', () => (newTitleField.hidden = projSel.value !== '__new'));
    newTitleField.hidden = projSel.value !== '__new';
    const goal = goalFields(projects.find((p) => p.id === projSel.value)?.goal || null, { idPrefix: 'bp-goal' });

    // Claude as director: needs a key and a transcript of the recording.
    const hasKey = await hasClaudeKey();
    const srcWords = await alignedTranscript(src.id);
    const direct = h('input', { type: 'checkbox', id: 'bp-claude', checked: hasKey && !!srcWords, disabled: !hasKey || !srcWords });
    const directRow = h('div', null,
      h('label', { class: 'check' }, direct, ' Let Claude direct: pick the opening line, cut retakes and weak sentences, trim stumbles, mark punch-ins, write the title card'),
      !hasKey ? h('p', { class: 'muted small' }, settingsLink(), ' to use this.')
        : !srcWords ? h('p', { class: 'muted small' }, 'Transcribe the recording in the Footage Library first, so Claude can read what you say.')
          : h('p', { class: 'muted small' }, 'Claude reads the transcript with the measured pauses and loudness, and looks at up to 16 frames from your recording (sent to Anthropic with your key, not stored by Creator OS anywhere else). Every choice comes back as a suggestion you can reject.'));

    plan.replaceChildren(h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, 'Create a blueprint'),
      h('div', { class: 'form' },
        h('fieldset', { class: 'fieldset' }, h('legend', null, 'Creative direction'), dirSel, preview),
        goal.el,
        field('Brief', brief, 'B-roll is placed where what you say matches what a clip shows (index B-roll in the Footage Library), then by tags and these words.'),
        directRow,
        h('div', { class: 'row-2' }, field('Project', projSel), newTitleField),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', id: 'create-bp', onclick: async (e) => {
          e.target.disabled = true;
          try {
            let project = projSel.value === '__new' ? await createProject({ title: newTitle.value.trim() || src.title }) : await get('projects', projSel.value);
            const dir = dirSel.querySelector('input:checked')?.value || 'dna';
            await runJob({ station: 'director', type: 'blueprint', label: `Blueprint for ${project.title}`, projectId: project.id }, async (u) => {
              let ai = null;
              if (direct.checked) {
                u(15, 'Claude is directing');
                const refRead = ref ? await get('ai', `ref_${ref.id}`) : null;
                const refNotes = refRead ? [refRead.data.summary, `Hook: ${refRead.data.hook?.description}`, `Pacing: ${refRead.data.pacing}`].join('\n') : '';
                u(10, 'Picking frames for Claude');
                const frames = await grabFramesAt(src, directorFrameTimes(srcWords, src.durationSec, 16), 384).catch(() => []);
                u(20, `Claude is watching ${frames.length} frames and reading the transcript`);
                ai = await directEdit({ project, source: src, words: srcWords, brief: brief.value, goal: goal.value(), dna: dna.prefs, refNotes, frames, measures: srcA, hints: findRetakes(srcWords) });
              }
              u(60, 'Building shots');
              const bp = await createBlueprint(project, { source: src, reference: ref || null, direction: dir, brief: brief.value, ai, goal: goal.value() });
              return { summary: `Blueprint v${bp.version} ready for review` };
            });
            toast('Blueprint ready. Review each suggestion.');
            state.openProject(project.id, 'blueprint');
          } catch (err) {
            toast(err.message, 'error', 6000);
            e.target.disabled = false;
          }
        } }, 'Create blueprint')))));
  }

  // Show existing results without re-measuring.
  const all = await listAssets();
  const src = all.find((a) => a.id === srcSel.value);
  const ref = all.find((a) => a.id === refSel.value);
  if (src) {
    const srcA = await get('analyses', src.id);
    const refA = ref ? await get('analyses', ref.id) : null;
    if (srcA && (!ref || refA)) await show(ref, refA, src, srcA);
  } else if (ref?.kind === 'link') {
    const refA = await get('analyses', ref.id);
    if (refA) await showRefOnly(ref, refA);
  } else if (!videos.length && !links.length) {
    results.append(emptyState('No videos yet', 'Upload a reference and your recording above, or import them in the Footage Library.'));
  }
}
