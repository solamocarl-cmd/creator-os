// Relying on the app: full backups with videos (round trip to another device, what's left
// out, damaged files), storage levels, the offline download list.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { useDatabase, put, get, all } from '../js/db.js';
import { makeFullBackup, restoreFullBackup, readBackupHeader, layoutBackup, backupDue, BACKUP_MAGIC } from '../js/backup.js';
import { storageLevel, offlineFiles } from '../js/safety.js';
import { ADDON_SHEETS } from '../js/addon-sheets.js';

const video = (text) => new Blob([text], { type: 'video/mp4' });

async function phoneWithWork() {
  await useDatabase(`phone-${Math.random()}`);
  await put('projects', { id: 'proj_1', title: 'Leg day', archived: false, updatedAt: '2026-12-01' });
  await put('timelines', { projectId: 'proj_1', tracks: [{ id: 'main', clips: [{ id: 'c1', assetId: 'asset_1' }] }] });
  await put('assets', { id: 'asset_1', title: 'Squats', blobId: 'blob_1', status: 'indexed' });
  await put('assets', { id: 'asset_2', title: 'Music', blobId: 'blob_2', status: 'indexed' });
  await put('blobs', { id: 'blob_1', blob: video('SQUAT-VIDEO-BYTES') });
  await put('blobs', { id: 'blob_2', blob: new Blob(['MUSIC'], { type: 'audio/wav' }) });
  await put('blobs', { id: 'blob_orphan', blob: video('NOBODY-USES-ME') });
  await put('secrets', { key: 'claudeKey', value: 'sk-secret' });
  await put('meta', { key: 'weeklyGoal', value: 4 });
  await put('meta', { key: 'lastSyncCounts', value: { pushed: 3 } });
  await put('jobs', { id: 'job_1', createdAt: '2026-12-01', status: 'succeeded' });
}

test('a full backup restores everything, videos included, on another device', async () => {
  await phoneWithWork();
  const { blob, filename, summary } = await makeFullBackup({ appVersion: '4.0.0' });
  assert.match(filename, /^creator-os-backup-\d{4}-\d{2}-\d{2}\.creatoros$/);
  assert.deepEqual({ projects: summary.projects, videos: summary.videos }, { projects: 1, videos: 2 });

  // A new phone.
  await useDatabase(`new-phone-${Math.random()}`);
  const file = new Blob([await blob.arrayBuffer()]); // as read back from the saved file
  const res = await restoreFullBackup(file);
  assert.equal(res.projects, 1);
  assert.equal((await get('projects', 'proj_1')).title, 'Leg day');
  assert.equal((await get('timelines', 'proj_1')).tracks[0].clips[0].assetId, 'asset_1');
  assert.equal(await (await get('blobs', 'blob_1')).blob.text(), 'SQUAT-VIDEO-BYTES');
  assert.equal((await get('blobs', 'blob_1')).blob.type, 'video/mp4');
  assert.equal(await (await get('blobs', 'blob_2')).blob.text(), 'MUSIC');
  assert.equal((await get('meta', 'weeklyGoal')).value, 4);
  // Never in a backup: keys, what this device last synced, the job log, unused files.
  assert.equal(await get('secrets', 'claudeKey'), undefined);
  assert.equal(await get('meta', 'lastSyncCounts'), undefined);
  assert.equal((await all('jobs')).length, 0);
  assert.equal(await get('blobs', 'blob_orphan'), undefined);
});

test('restoring adds to what is here, or replaces it', async () => {
  await phoneWithWork();
  const { blob } = await makeFullBackup();
  await useDatabase(`laptop-${Math.random()}`);
  await put('projects', { id: 'proj_here', title: 'Already here', archived: false });
  await restoreFullBackup(blob);
  assert.deepEqual((await all('projects')).map((p) => p.id).sort(), ['proj_1', 'proj_here']);
  await restoreFullBackup(blob, { replace: true });
  assert.deepEqual((await all('projects')).map((p) => p.id), ['proj_1']);
});

test('an asset whose video is not in the backup shows as missing', async () => {
  const stores = { assets: [{ id: 'a', title: 'Gone', blobId: 'blob_x', status: 'indexed' }], projects: [] };
  const { parts } = layoutBackup(stores, []);
  await useDatabase(`x-${Math.random()}`);
  await restoreFullBackup(new Blob(parts));
  const a = await get('assets', 'a');
  assert.equal(a.status, 'missing');
  assert.equal(a.blobId, null);
});

test('damaged or wrong files are refused with a clear reason', async () => {
  await assert.rejects(readBackupHeader(new Blob(['{"format":"creator-os-backup"}'])), /not a Creator OS backup/);
  await assert.rejects(readBackupHeader(new Blob([`${BACKUP_MAGIC}0000000000000099{"broken`])), /damaged/);
  await phoneWithWork();
  const { blob } = await makeFullBackup();
  const cut = blob.slice(0, blob.size - 5);
  await assert.rejects(readBackupHeader(cut), /incomplete/);
});

test('a backup reminder after a week without one, only when there is work', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  assert.equal(backupDue({ last: null, projects: 0, now }), false);
  assert.equal(backupDue({ last: null, projects: 2, now }), true);
  assert.equal(backupDue({ last: '2026-12-08T12:00:00Z', projects: 2, now }), false);
  assert.equal(backupDue({ last: '2026-12-01T12:00:00Z', projects: 2, now }), true);
});

test('storage levels: low under 2 GB or 10%, full under 300 MB', () => {
  assert.deepEqual(storageLevel({ usage: 1e9, quota: 50e9, persisted: true }), { usage: 1e9, quota: 50e9, free: 49e9, persisted: true, low: false, full: false });
  assert.equal(storageLevel({ usage: 49e9, quota: 50e9 }).low, true);
  assert.equal(storageLevel({ usage: 49e9, quota: 50e9 }).full, false);
  assert.equal(storageLevel({ usage: 49.8e9, quota: 50e9 }).full, true);
  assert.equal(storageLevel({ usage: 9.5e9, quota: 10e9 }).low, true); // 5% left
  assert.equal(storageLevel({}).free, null);
});

test('getting ready for offline downloads the converter, the AI runtime and every animation', () => {
  const one = offlineFiles();
  const multi = offlineFiles({ multi: true });
  assert.ok(one.includes('js/vendor/ffmpeg/ffmpeg-core.wasm'));
  assert.ok(one.includes('js/vendor/ort/ort-wasm-simd-threaded.asyncify.wasm'));
  assert.ok(!one.some((f) => f.includes('/mt/')));
  assert.ok(multi.includes('js/vendor/ffmpeg/mt/ffmpeg-core.worker.js'));
  for (const a of ADDON_SHEETS) assert.ok(one.includes(a.file), a.id);
  assert.equal(new Set(one).size, one.length);
});
