// Higher-level data operations shared by the screens.

import { get, all, put, putMany, byIndex, del, delMany, atomically, uid, now, METADATA_STORES, clear } from './db.js';
import { makeRate, aspectSize, framesToSeconds, formatTimecode } from './time.js';
import { newTimeline, withAllTracks, renderableSnapshot, stableStringify, timelineDuration, clipEnd, trackInfo } from './timeline.js';
import { DEFAULT_DNA, generateSuggestions } from './blueprint.js';
import { embedTexts, assetEmbeddings, indexAssetFrames } from './ai-local.js';
import { alignToSilences, sentences } from './words.js';
import { brollPlan } from './semantic.js';

// ---- Editing DNA (versioned; never edited in place) -------------------------------------

export async function dnaVersions() {
  return (await all('dna')).sort((a, b) => b.version - a.version);
}

export async function activeDna() {
  const versions = await dnaVersions();
  let active = versions.find((v) => v.active);
  if (!active) {
    // Fixed id: every device starts from the same profile, so sync doesn't duplicate it.
    active = { id: 'dna_start', name: 'My Editing DNA', version: 1, prefs: { ...DEFAULT_DNA }, active: true, reason: 'Starting profile', createdAt: now() };
    await put('dna', active);
  }
  return { ...active, prefs: { ...DEFAULT_DNA, ...active.prefs } };
}

export async function saveDnaVersion(prefs, reason) {
  const versions = await dnaVersions();
  const next = {
    id: uid('dna'),
    name: versions[0]?.name || 'My Editing DNA',
    version: (versions[0]?.version || 0) + 1,
    prefs: { ...DEFAULT_DNA, ...prefs },
    active: true,
    reason: reason || 'Edited settings',
    createdAt: now(),
  };
  await atomically(['dna'], ({ dna }) => {
    for (const v of versions) if (v.active) dna.put({ ...v, active: false });
    dna.put(next);
  });
  return next;
}

export async function restoreDna(versionId) {
  const v = await get('dna', versionId);
  if (!v) throw new Error('That version no longer exists.');
  return saveDnaVersion(v.prefs, `Restored settings from version ${v.version}`);
}

// Feedback can propose a DNA change. Nothing is applied until the user accepts it.
export function dnaProposals(feedback, dna, dismissed = []) {
  const out = [];
  const by = (pred) => feedback.filter(pred);
  const broll = by((f) => f.action === 'broll');
  const brollRejected = broll.filter((f) => f.decision === 'rejected').length;
  if (dna.brollEverySec > 0 && brollRejected >= 3 && brollRejected > broll.length / 2) {
    const next = Math.round(dna.brollEverySec * 1.5);
    out.push({
      id: `broll-${dna.brollEverySec}`,
      title: `Fewer B-roll cutaways (every ${next}s instead of ${dna.brollEverySec}s)`,
      why: `You rejected ${brollRejected} of the last ${broll.length} B-roll suggestions.`,
      change: { brollEverySec: next },
    });
  }
  const punch = by((f) => f.hadZoom);
  const punchRejected = punch.filter((f) => f.decision === 'rejected' || f.zoomRemoved).length;
  if (dna.punchIns && punchRejected >= 3 && punchRejected > punch.length / 2) {
    out.push({
      id: 'punch-off',
      title: 'Turn off automatic punch-ins',
      why: `You removed or rejected ${punchRejected} of ${punch.length} punch-in shots.`,
      change: { punchIns: false },
    });
  }
  const hooks = by((f) => f.title === 'Hook');
  const hooksRejected = hooks.filter((f) => f.decision === 'rejected').length;
  if (dna.hookStrategy === 'loudest' && hooksRejected >= 2 && hooksRejected > hooks.length / 2) {
    out.push({
      id: 'hook-start',
      title: 'Open from the start instead of the loudest moment',
      why: `You rejected ${hooksRejected} of ${hooks.length} loudest-moment hooks.`,
      change: { hookStrategy: 'start' },
    });
  }
  const caps = by((f) => f.action === 'caption' && f.title === 'Title card');
  if (dna.titleCard && caps.length >= 2 && caps.every((f) => f.decision === 'rejected')) {
    out.push({ id: 'titlecard-off', title: 'Stop adding title cards', why: `You rejected all ${caps.length} title cards.`, change: { titleCard: false } });
  }
  return out.filter((p) => !dismissed.includes(p.id));
}

export async function getMeta(key, fallback = null) {
  const r = await get('meta', key);
  return r ? r.value : fallback;
}
export async function setMeta(key, value) {
  await put('meta', { key, value });
}

// ---- Projects --------------------------------------------------------------------------

export async function listProjects({ includeArchived = true } = {}) {
  const ps = (await all('projects')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return includeArchived ? ps : ps.filter((p) => !p.archived);
}

export async function createProject({ title, aspect, rate, notes = '' }) {
  const dna = await activeDna();
  const a = aspect || dna.prefs.aspect || '9:16';
  const p = {
    id: uid('proj'),
    title: title || 'Untitled project',
    notes,
    aspect: a,
    rate: rate || makeRate(30),
    ...aspectSize(a),
    sourceAssetId: null,
    referenceAssetId: null,
    archived: false,
    createdAt: now(),
    updatedAt: now(),
    // Your brand look (Look & sound → Use this look for all my new videos).
    ...(dna.prefs.look && Object.keys(dna.prefs.look).length ? { look: { ...dna.prefs.look } } : {}),
  };
  await put('projects', p);
  await put('timelines', newTimeline(p.id));
  return p;
}

export async function saveProject(p) {
  p.updatedAt = now();
  Object.assign(p, aspectSize(p.aspect));
  await put('projects', p);
  return p;
}

export async function deleteProject(p) {
  const bps = await byIndex('blueprints', 'projectId', p.id);
  const sugg = (await Promise.all(bps.map((b) => byIndex('suggestions', 'blueprintId', b.id)))).flat();
  const versions = await byIndex('timelineVersions', 'projectId', p.id);
  const renders = await byIndex('renders', 'projectId', p.id);
  await atomically(['projects', 'blueprints', 'suggestions', 'timelines', 'timelineVersions', 'renders'], (s) => {
    s.projects.delete(p.id);
    s.timelines.delete(p.id);
    for (const b of bps) s.blueprints.delete(b.id);
    for (const x of sugg) s.suggestions.delete(x.id);
    for (const v of versions) s.timelineVersions.delete(v.id);
    for (const r of renders) s.renders.delete(r.id);
  });
  // Feedback events are kept: they record your decisions independent of the project.
}

export async function projectStage(p) {
  if (p.archived) return { id: 'archived', label: 'Archived' };
  const renders = await byIndex('renders', 'projectId', p.id);
  if (renders.length) return { id: 'rendered', label: 'Rendered' };
  const tl = await get('timelines', p.id);
  if (tl && tl.tracks.some((t) => t.clips.length)) return { id: 'editing', label: 'Editing' };
  const bps = await byIndex('blueprints', 'projectId', p.id);
  if (bps.length) return { id: 'planning', label: 'Reviewing plan' };
  return { id: 'draft', label: 'Draft' };
}

// ---- Assets ----------------------------------------------------------------------------

export async function listAssets() {
  return (await all('assets')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function assetsMap() {
  return new Map((await all('assets')).map((a) => [a.id, a]));
}

export async function assetUsage(assetId) {
  const tls = await all('timelines');
  const projects = new Map((await all('projects')).map((p) => [p.id, p]));
  const used = [];
  for (const tl of tls) {
    if (tl.tracks.some((t) => t.clips.some((c) => c.assetId === assetId))) used.push(projects.get(tl.projectId)?.title || 'a project');
  }
  for (const p of projects.values()) {
    if (p.sourceAssetId === assetId || p.referenceAssetId === assetId) used.push(p.title);
  }
  return [...new Set(used)];
}

// ---- Timeline ---------------------------------------------------------------------------

export async function getTimeline(projectId) {
  const tl = await get('timelines', projectId);
  return tl ? withAllTracks(tl) : newTimeline(projectId);
}

export async function saveTimeline(tl) {
  tl.updatedAt = now();
  await put('timelines', tl);
  const p = await get('projects', tl.projectId);
  if (p) await put('projects', { ...p, updatedAt: now() });
  return tl;
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-secure contexts: FNV-1a, clearly not cryptographic, only for change detection.
  let h = 0x811c9dc5;
  for (const b of data) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return `fnv-${h.toString(16)}`;
}

export async function listTimelineVersions(projectId) {
  return (await byIndex('timelineVersions', 'projectId', projectId)).sort((a, b) => b.version - a.version);
}

// Saves a frozen version. Saving an unchanged timeline returns the existing version.
export async function saveTimelineVersion(project, tl, note = '') {
  const snapshot = renderableSnapshot(tl, project);
  const hash = await sha256Hex(stableStringify(snapshot));
  const versions = await listTimelineVersions(project.id);
  const same = versions.find((v) => v.hash === hash);
  if (same) return { version: same, created: false };
  const v = { id: uid('tlv'), projectId: project.id, version: (versions[0]?.version || 0) + 1, hash, snapshot, timeline: JSON.parse(JSON.stringify(tl)), note, createdAt: now() };
  await put('timelineVersions', v);
  return { version: v, created: true };
}

// ---- Blueprints ---------------------------------------------------------------------------

export async function listBlueprints(projectId) {
  return (await byIndex('blueprints', 'projectId', projectId)).sort((a, b) => b.version - a.version);
}

export async function blueprintSuggestions(blueprintId) {
  return (await byIndex('suggestions', 'blueprintId', blueprintId)).sort((a, b) => a.order - b.order);
}

// Transcript words snapped to the measured pauses (when the file was measured). Words lined up
// with the sound already have exact times, and stay as they are.
export async function alignedTranscript(assetId) {
  const t = assetId ? await get('transcripts', assetId) : null;
  if (!t?.words?.length) return null;
  if (t.exact) return t.words;
  const an = await get('analyses', assetId);
  return an?.silences?.length ? alignToSilences(t.words, an.silences) : t.words;
}

export async function alignedTranscripts(assetIds) {
  const m = new Map();
  for (const id of new Set(assetIds)) {
    const w = await alignedTranscript(id);
    if (w) m.set(id, w);
  }
  return m;
}

// Speech-to-footage matches for B-roll, or [] when there is no transcript or index.
async function planBroll(transcript, broll, dna) {
  if (!transcript?.length || !broll.length || dna.brollEverySec === 0) return { plan: [], note: null };
  let emb = await assetEmbeddings();
  // B-roll nobody indexed yet is indexed now (once per clip; the footage-search model downloads
  // once, about 150 MB), so every cutaway can be the clip that best shows what you say.
  const missing = broll.filter((a) => !emb.get(a.id)?.length);
  let indexed = 0;
  let indexError = null;
  for (const a of missing) {
    try {
      indexed += (await indexAssetFrames(a)) ? 1 : 0;
    } catch (e) {
      indexError = e.message;
      if (!/saved frames/.test(e.message || '')) break; // the model itself didn't load: stop trying
    }
  }
  if (indexed) emb = await assetEmbeddings();
  const ids = new Set(broll.map((a) => a.id));
  for (const id of [...emb.keys()]) if (!ids.has(id)) emb.delete(id);
  if (!emb.size) return { plan: [], note: indexError ? `Your B-roll couldn't be looked at (${indexError}), so cutaways follow the clip names instead.` : 'Index your B-roll for search to place cutaways where your words match what clips show.' };
  const sents = sentences(transcript).filter((x) => x.text.split(' ').length >= 3);
  try {
    const vectors = await embedTexts(sents.map((x) => x.text));
    const plan = brollPlan(sents.map((x, i) => ({ ...x, vector: vectors[i] })), emb, { minGapSec: Math.max(3, (dna.brollEverySec || 8) * 0.6) });
    return { plan, note: null };
  } catch (e) {
    return { plan: [], note: `Visual matching was skipped: ${e.message}` };
  }
}

// range: { start, end } seconds to edit only part of the recording. dnaOverrides: settings for
// this blueprint only (a Quick Post format), on top of the active Editing DNA.
export async function createBlueprint(project, { source, reference = null, direction, brief = '', ai = null, range = null, dnaOverrides = null, goal = undefined }) {
  // The goal of the video: given for this blueprint, else the project's.
  const g = goal === undefined ? project.goal || null : goal;
  if (!source) throw new Error('Pick the original recording to edit first.');
  if (!source.durationSec) throw new Error(`“${source.title}” has no duration. Re-import it.`);
  const active = await activeDna();
  const dna = dnaOverrides ? { ...active, prefs: { ...active.prefs, ...dnaOverrides } } : active;
  const srcAnalysis = await get('analyses', source.id);
  const refAnalysis = reference ? await get('analyses', reference.id) : null;
  const assets = await listAssets();
  const broll = assets.filter((a) => a.role === 'broll' && a.kind === 'video' && a.blobId);
  const music = assets.filter((a) => a.role === 'music' && a.blobId && !a.generated);
  const transcript = await alignedTranscript(source.id);
  const { plan, note: brollNote } = await planBroll(transcript, broll, { ...DEFAULT_DNA, ...dna.prefs });
  const { suggestions, summary } = generateSuggestions({
    project,
    source,
    transcript,
    brollPlan: plan,
    aiHook: ai?.hook || null,
    aiCuts: ai?.cuts || [],
    aiTrims: ai?.trims || [],
    aiEmphasis: ai?.emphasis || [],
    aiVisualNotes: ai?.visualNotes || [],
    aiTitle: ai?.titleCard || null,
    sourceMeasures: srcAnalysis,
    refMeasures: refAnalysis && refAnalysis.avgShotSec ? refAnalysis : null,
    dna: dna.prefs,
    direction: refAnalysis?.avgShotSec ? direction : 'dna',
    brief,
    goal: g,
    broll,
    music,
    range,
  });
  const prev = await listBlueprints(project.id);
  const bp = {
    id: uid('bp'),
    projectId: project.id,
    version: (prev[0]?.version || 0) + 1,
    status: 'review',
    direction,
    brief,
    goal: g,
    sourceAssetId: source.id,
    referenceAssetId: reference?.id || null,
    dnaVersionId: dna.id,
    dnaVersion: dna.version,
    dnaSnapshot: dna.prefs,
    referenceSnapshot: refAnalysis ? pickRef(refAnalysis) : null,
    sourceMeasured: !!srcAnalysis,
    summary: { ...summary, brollMatched: plan.length, brollNote, aiNotes: ai?.notes || null, aiModel: ai?.model || null },
    createdAt: now(),
  };
  const rows = suggestions.map((s) => ({ ...s, id: uid('sg'), blueprintId: bp.id }));
  await atomically(['blueprints', 'suggestions', 'projects'], (st) => {
    for (const b of prev) if (b.status !== 'superseded') st.blueprints.put({ ...b, status: 'superseded' });
    st.blueprints.put(bp);
    for (const r of rows) st.suggestions.put(r);
    st.projects.put({ ...project, goal: g, sourceAssetId: source.id, referenceAssetId: reference?.id || project.referenceAssetId || null, updatedAt: now() });
  });
  return bp;
}

function pickRef(a) {
  const { assetId, avgShotSec, medianShotSec, cutsPerMin, shotCount, firstCutSec, activeRatio, rmsDb, durationSec } = a;
  return { assetId, avgShotSec, medianShotSec, cutsPerMin, shotCount, firstCutSec, activeRatio, rmsDb, durationSec };
}

export async function recordFeedback(suggestion, decision, before, after) {
  await put('feedback', {
    id: uid('fb'),
    blueprintId: suggestion.blueprintId,
    suggestionId: suggestion.id,
    action: suggestion.action,
    title: before?.title || suggestion.title,
    hadZoom: (before?.zoom || 1) > 1,
    zoomRemoved: (before?.zoom || 1) > 1 && (after?.zoom || 1) === 1,
    decision,
    before,
    after,
    createdAt: now(),
  });
}

// ---- Shot list and package -------------------------------------------------------------

export function shotListCsv(project, tl, assets) {
  const r = project.rate;
  const rows = [['track', 'order', 'title', 'timeline_in', 'timeline_out', 'timeline_in_frame', 'duration_frames', 'source_file', 'source_in', 'source_out', 'source_in_frame', 'source_out_frame', 'source_fps', 'zoom', 'text', 'volume', 'instruction']];
  for (const t of tl.tracks) {
    [...t.clips].sort((a, b) => a.start - b.start).forEach((c, i) => {
      const a = c.assetId ? assets.get(c.assetId) : null;
      rows.push([
        trackInfo(t.id).name, i + 1, c.title || '', formatTimecode(c.start, r), formatTimecode(clipEnd(c), r), c.start, c.duration,
        a ? a.filename : '', a && c.srcIn !== null ? formatTimecode(c.srcIn, a.rate) : '', a && c.srcOut !== null ? formatTimecode(c.srcOut, a.rate) : '',
        c.srcIn ?? '', c.srcOut ?? '', a ? `${a.rate.num}/${a.rate.den}` : '', c.zoom || 1, c.text || '', c.volume ?? 1, c.instruction || '',
      ]);
    });
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function safeFilename(name) {
  return String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 120) || 'file';
}

export function buildPackageJson(project, version, assets) {
  const used = new Set(version.snapshot.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
  const list = [...used].map((id) => assets.get(id)).filter(Boolean).map((a) => ({
    id: a.id,
    title: a.title,
    filename: a.filename,
    mediaPath: `media/${a.id.slice(-8)}-${safeFilename(a.filename)}`,
    size: a.size,
    mime: a.mime,
    kind: a.kind,
    role: a.role,
    durationSec: a.durationSec,
    rate: a.rate,
    rateEstimated: !!a.rateEstimated,
    variableRate: !!a.variableRate,
    hasAudio: a.hasAudio ?? null,
    // Where the person is in the picture (face.js), so the worker aims shots the same way.
    focus: a.focus ? { x: a.focus.x, y: a.focus.y } : null,
  }));
  return {
    format: 'creator-os-package',
    formatVersion: 1,
    exportedAt: now(),
    project: { id: project.id, title: project.title, rate: project.rate, aspect: project.aspect, fit: project.fit || 'fill', width: project.width, height: project.height, notes: project.notes || '' },
    timelineVersion: { id: version.id, version: version.version, hash: version.hash, note: version.note, createdAt: version.createdAt },
    timeline: version.snapshot,
    assets: list,
    renderSettings: { crf: 20, preset: 'medium', audioBitrate: '192k', loudnessTarget: -14, truePeak: -1.5 },
    durationSec: framesToSeconds(timelineDuration(version.snapshot), project.rate),
  };
}

// ---- Backup -----------------------------------------------------------------------------

export async function exportBackup() {
  const out = { format: 'creator-os-backup', formatVersion: 1, exportedAt: now(), note: 'Metadata only. Video files are not included; download originals from the Footage Library.', stores: {} };
  for (const s of METADATA_STORES) out.stores[s] = await all(s);
  return out;
}

export async function importBackup(json, { replace = false } = {}) {
  if (json?.format !== 'creator-os-backup') throw new Error('This file is not a Creator OS workspace backup.');
  if (replace) await clear(METADATA_STORES);
  let n = 0;
  for (const s of METADATA_STORES) {
    const rows = json.stores?.[s];
    if (Array.isArray(rows) && rows.length) {
      await putMany(s, rows);
      n += rows.length;
    }
  }
  // Assets restored without their file show as missing media until re-imported.
  const blobs = new Set((await all('blobs')).map((b) => b.id));
  for (const a of await all('assets')) {
    if (a.blobId && !blobs.has(a.blobId)) await put('assets', { ...a, blobId: null, status: 'missing' });
  }
  return n;
}

export async function importRenderReport(json) {
  if (json?.format !== 'creator-os-render-report') throw new Error('This file is not a render report from the Creator OS worker.');
  const project = await get('projects', json.projectId);
  if (!project) throw new Error(`The report is for “${json.projectTitle || 'a project'}”, which isn't in this browser.`);
  const rec = { id: `render_${json.key.slice(0, 16)}`, projectId: project.id, timelineVersionId: json.timelineVersionId, timelineVersion: json.timelineVersion, report: json, importedAt: now() };
  await put('renders', rec);
  await put('projects', { ...project, updatedAt: now() });
  return { project, rec };
}

export { get, all, put, del, delMany, byIndex };
