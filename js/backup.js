// Full backups: everything in one file, videos included, so a lost or wiped phone costs
// nothing. Restores on any device. API keys, sign-in sessions and sync state are never in it.
//
// The file: a magic line, 16 digits giving the header's length in bytes, the header (JSON:
// the records and a list of files with their offsets), then the files back to back. Blob
// parts reference the stored videos, so making a backup copies nothing in memory, and there
// is no 4 GB limit as in a ZIP. Restoring slices the file, so it doesn't load it either.

import { all, put, putMany, clear, METADATA_STORES } from './db.js';

export const BACKUP_MAGIC = 'CREATOROS-BACKUP-1\n';
export const BACKUP_EXT = '.creatoros';
const FORMAT = 'creator-os-full-backup';
const LAST_KEY = 'creator-os.lastFullBackup';
// Kept out of backups: what this device last synced is not part of your work.
const SKIP_META = new Set(['lastSyncCounts']);

/**
 * The file layout for records and files: { header, parts } where parts are the pieces of
 * the backup file in order. files: [{ id, blob }]. Pure (Node tests).
 */
export function layoutBackup(stores, files, { exportedAt = new Date().toISOString(), appVersion = '' } = {}) {
  let offset = 0;
  const list = files.map((f) => {
    const e = { id: f.id, size: f.blob.size, type: f.blob.type || '', offset };
    offset += f.blob.size;
    return e;
  });
  const header = { format: FORMAT, formatVersion: 1, exportedAt, appVersion, stores, files: list, bytes: offset };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const len = String(json.length).padStart(16, '0');
  return { header, parts: [BACKUP_MAGIC, len, json, ...files.map((f) => f.blob)] };
}

/** Reads a backup file's header: { header, dataStart }. Throws on a file that isn't one. */
export async function readBackupHeader(file) {
  const head = await file.slice(0, BACKUP_MAGIC.length + 16).text();
  if (!head.startsWith(BACKUP_MAGIC)) throw new Error('This file is not a Creator OS backup. Pick a file ending in .creatoros.');
  const len = Number(head.slice(BACKUP_MAGIC.length));
  if (!Number.isFinite(len) || len <= 0) throw new Error('This backup file is damaged (its header is unreadable).');
  const start = BACKUP_MAGIC.length + 16;
  let header;
  try {
    header = JSON.parse(await file.slice(start, start + len).text());
  } catch {
    throw new Error('This backup file is damaged (its header is unreadable).');
  }
  if (header?.format !== FORMAT) throw new Error('This file is not a Creator OS backup.');
  const dataStart = start + len;
  if (file.size < dataStart + (header.bytes || 0)) throw new Error('This backup file is incomplete: it was cut short while downloading or copying. Make a new one.');
  return { header, dataStart };
}

/** What a backup holds, for the restore question: { projects, videos, bytes, exportedAt }. */
export function backupSummary(header) {
  return {
    projects: (header.stores?.projects || []).filter((p) => !p.archived).length,
    videos: (header.files || []).length,
    bytes: header.bytes || 0,
    exportedAt: header.exportedAt,
  };
}

/** Makes the backup of everything in this browser: { blob, filename, summary }. */
export async function makeFullBackup({ appVersion = '' } = {}) {
  const stores = {};
  for (const s of METADATA_STORES) stores[s] = await all(s);
  stores.meta = (stores.meta || []).filter((m) => !SKIP_META.has(m.key));
  stores.jobs = []; // the job log is noise on another device
  // Only files something still uses: an asset's video, music or recording.
  const used = new Set((stores.assets || []).map((a) => a.blobId).filter(Boolean));
  const files = (await all('blobs')).filter((b) => used.has(b.id) && b.blob);
  const { header, parts } = layoutBackup(stores, files, { appVersion });
  const day = new Date().toISOString().slice(0, 10);
  return { blob: new Blob(parts, { type: 'application/octet-stream' }), filename: `creator-os-backup-${day}${BACKUP_EXT}`, summary: backupSummary(header) };
}

/**
 * Restores a backup file. replace: clear this browser's work first (the same as the backed-up
 * device); otherwise add it, keeping what's here (records with the same id are replaced by
 * the backup's). Returns the summary.
 */
export async function restoreFullBackup(file, { replace = false, onProgress = () => {} } = {}) {
  const { header, dataStart } = await readBackupHeader(file);
  if (replace) await clear([...METADATA_STORES, 'blobs', 'frames', 'embeddings']);
  const stores = header.stores || {};
  const names = Object.keys(stores).filter((s) => METADATA_STORES.includes(s));
  for (const s of names) if (stores[s]?.length) await putMany(s, stores[s]);
  const total = header.bytes || 1;
  let done = 0;
  for (const f of header.files || []) {
    const start = dataStart + f.offset;
    await put('blobs', { id: f.id, blob: file.slice(start, start + f.size, f.type) });
    done += f.size;
    onProgress(done / total);
  }
  // Videos that weren't in the backup show as missing until re-imported.
  const have = new Set((await all('blobs')).map((b) => b.id));
  for (const a of await all('assets')) {
    if (a.blobId && !have.has(a.blobId)) await put('assets', { ...a, blobId: null, status: 'missing' });
  }
  markBackedUp(header.exportedAt);
  return backupSummary(header);
}

// When this device last made (or restored) a full backup, from browser storage.
export function lastBackupAt() {
  try {
    return localStorage.getItem(LAST_KEY) || null;
  } catch {
    return null;
  }
}
export function markBackedUp(at = new Date().toISOString()) {
  try {
    localStorage.setItem(LAST_KEY, at);
  } catch {
    // Private mode: nothing to remember it in.
  }
}

/** Whether to remind you to back up: there's work and no backup in a week (or ever). */
export function backupDue({ last, projects, now = Date.now() }) {
  if (!projects) return false;
  if (!last) return true;
  return now - new Date(last).getTime() > 7 * 86400e3;
}
