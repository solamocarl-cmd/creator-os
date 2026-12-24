// Typed jobs. The studio bots are a view of these records; they don't act on their own.

import { put, all, delMany, uid, now } from './db.js';
import { workStarted, workFinished } from './safety.js';

export const STATIONS = [
  { id: 'reference', bot: 'Lens', role: 'Reference Lab', route: 'reference', does: 'Measures reference and source videos' },
  { id: 'script', bot: 'Quill', role: 'Script', route: 'footage', does: 'Transcribes what you say, for word-timed cuts, captions and Claude' },
  { id: 'director', bot: 'Cue', role: 'Director', route: 'project', does: 'Builds edit blueprints from your Editing DNA' },
  { id: 'scout', bot: 'Scout', role: 'Footage Scout', route: 'footage', does: 'Imports and indexes footage' },
  { id: 'editor', bot: 'Splice', role: 'Editor', route: 'project', does: 'Assembles and versions timelines' },
  { id: 'render', bot: 'Reel', role: 'Render', route: 'render', does: 'Packages projects for the render worker' },
  { id: 'qa', bot: 'Check', role: 'QA', route: 'render', does: 'Checks timelines and render reports' },
];

const listeners = new Set();
export function onJobs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(job) {
  for (const fn of listeners) {
    try {
      fn(job);
    } catch (e) {
      console.error(e);
    }
  }
}

export async function listJobs(limit = 50) {
  const jobs = await all('jobs');
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

// Jobs left "running" when the page closed can't still be running.
export async function recoverInterruptedJobs() {
  const jobs = await all('jobs');
  for (const j of jobs) {
    if (j.status === 'running' || j.status === 'queued') {
      await put('jobs', { ...j, status: 'failed', error: 'Interrupted because the page was closed or reloaded. Run it again.', finishedAt: now() });
    }
  }
  if (jobs.length > 300) {
    const old = jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, jobs.length - 300);
    await delMany('jobs', old.map((j) => j.id));
  }
}

// Run fn(update) as a job. update(progress0to100, message) records progress.
export async function runJob({ station, type, label, projectId = null }, fn) {
  const job = { id: uid('job'), station, type, label, projectId, status: 'running', progress: 0, message: 'Starting', createdAt: now(), startedAt: now() };
  await put('jobs', job);
  emit(job);
  workStarted(); // the screen stays on, and leaving asks first
  let lastWrite = 0;
  const update = (progress, message) => {
    job.progress = Math.round(progress);
    if (message) job.message = message;
    emit(job);
    const t = performance.now();
    if (t - lastWrite > 700) {
      lastWrite = t;
      put('jobs', { ...job }).catch(() => {});
    }
  };
  try {
    const result = await fn(update);
    Object.assign(job, { status: 'succeeded', progress: 100, message: typeof result?.summary === 'string' ? result.summary : `${label}: done`, finishedAt: now() });
    await put('jobs', { ...job });
    emit(job);
    return result;
  } catch (e) {
    Object.assign(job, { status: 'failed', error: e?.message || String(e), finishedAt: now() });
    await put('jobs', { ...job });
    emit(job);
    throw e;
  } finally {
    workFinished();
  }
}

// Bot state from the latest job at a station, plus "waiting" when a person needs to act.
export function stationState(stationId, jobs, waiting = false) {
  const latest = jobs.find((j) => j.station === stationId);
  if (latest?.status === 'running') return { state: 'working', text: `${latest.message || latest.label} · ${latest.progress || 0}%`, job: latest };
  if (waiting) return { state: 'waiting', text: typeof waiting === 'string' ? waiting : 'Waiting for your review', job: latest };
  if (!latest) return { state: 'idle', text: 'Idle', job: null };
  const age = Date.now() - new Date(latest.finishedAt || latest.createdAt).getTime();
  if (latest.status === 'failed' && age < 30 * 60e3) return { state: 'error', text: latest.error || 'Failed', job: latest };
  if (latest.status === 'succeeded' && age < 10 * 60e3) return { state: 'done', text: latest.message || 'Done', job: latest };
  return { state: 'idle', text: 'Idle', job: latest };
}
