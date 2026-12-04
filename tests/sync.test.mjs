import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { useDatabase, put, get, all, del } from '../js/db.js';
import { syncNow, fingerprint } from '../js/sync.js';

// In-memory stand-in for Supabase: one table keyed by (store, id) with a server clock.
function memoryServer() {
  const rows = new Map();
  const files = new Map();
  let clock = 0;
  const tick = () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ++clock)).toISOString();
  const remote = (userId) => ({
    userId,
    async push(list) {
      for (const r of list) rows.set(`${userId}|${r.store}|${r.id}`, { ...structuredClone(r), owner: userId, updated_at: tick() });
    },
    async pull(since) {
      return [...rows.values()].filter((r) => r.owner === userId && (!since || r.updated_at > since)).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).map(({ owner, ...r }) => structuredClone(r));
    },
    async hasMedia(path) { return files.has(path); },
    async upload(path, blob) { files.set(path, blob); },
    async download(path) { return files.get(path); },
  });
  return { rows, files, remote };
}

async function device(name) {
  await useDatabase(`test-${name}-${Math.random()}`);
}

test('fingerprint is stable across key order', () => {
  assert.equal(fingerprint({ a: 1, b: [1, { c: 2, d: 3 }] }), fingerprint({ b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});

test('two devices: records and media move both ways, deletions too', async () => {
  const srv = memoryServer();
  const A = 'user-a';

  // Device 1 creates a project and imports a file.
  await device('one');
  await put('projects', { id: 'p1', title: 'Night walk', updatedAt: '1' });
  await put('blobs', { id: 'blob1', blob: new Blob(['video-bytes']) });
  await put('assets', { id: 'a1', title: 'Talk', blobId: 'blob1', thumbFrameId: 'f1', kind: 'video' });
  await put('timelines', { projectId: 'p1', tracks: [] });
  await put('secrets', { key: 'anthropicKey', value: 'sk-secret' });
  const c1 = await syncNow(srv.remote(A));
  assert.equal(c1.uploaded, 1);
  assert.equal(c1.pushed, 3);
  assert.ok(![...srv.rows.values()].some((r) => JSON.stringify(r).includes('sk-secret')), 'secrets never leave the device');
  const remoteAsset = srv.rows.get(`${A}|assets|a1`).data;
  assert.equal(remoteAsset.blobId, undefined, 'device blob ids are not synced');
  assert.equal(remoteAsset.thumbFrameId, undefined);
  assert.equal(remoteAsset.mediaId, 'blob1');

  // Second sync with no changes pushes nothing.
  const again = await syncNow(srv.remote(A));
  assert.equal(again.pushed, 0);
  assert.equal(again.uploaded, 0);

  // Device 2 pulls everything, downloads the file, then edits and deletes.
  await device('two');
  const c2 = await syncNow(srv.remote(A));
  assert.equal(c2.pulled, 3);
  assert.equal(c2.downloaded, 1);
  const a = await get('assets', 'a1');
  assert.ok(a.blobId && a.blobId !== 'blob1');
  assert.equal(await (await get('blobs', a.blobId)).blob.text(), 'video-bytes');
  assert.equal(await get('secrets', 'anthropicKey'), undefined);
  await put('projects', { id: 'p1', title: 'Night walk (final)', updatedAt: '2' });
  await del('timelines', 'p1');
  const c2b = await syncNow(srv.remote(A));
  assert.equal(c2b.pushed, 1);
  assert.equal(c2b.deleted, 1);
  assert.equal((await syncNow(srv.remote(A))).pushed, 0, 'downloaded media does not cause a re-push loop');
});

test('a different account never receives the first account’s records', async () => {
  const srv = memoryServer();
  await device('shared');
  await put('projects', { id: 'p1', title: 'Mine' });
  await syncNow(srv.remote('user-a'));
  await device('other');
  const c = await syncNow(srv.remote('user-b'));
  assert.equal(c.pulled, 0);
  assert.equal((await all('projects')).length, 0);
});

test('edits and deletions reach a device that already has the records', async () => {
  const srv = memoryServer();
  const nameX = `x-${Math.random()}`;
  await useDatabase(nameX);
  await put('projects', { id: 'p1', title: 'v1' });
  await put('projects', { id: 'p2', title: 'to delete' });
  await syncNow(srv.remote('u'));

  const nameY = `y-${Math.random()}`;
  await useDatabase(nameY);
  await syncNow(srv.remote('u'));
  await put('projects', { id: 'p1', title: 'v2 from Y' });
  await del('projects', 'p2');
  await syncNow(srv.remote('u'));

  await useDatabase(nameX);
  const c = await syncNow(srv.remote('u'));
  assert.equal(c.removed, 1);
  assert.equal((await get('projects', 'p1')).title, 'v2 from Y');
  assert.equal(await get('projects', 'p2'), undefined);
  assert.equal((await syncNow(srv.remote('u'))).pushed, 0, 'pulled records are not pushed back');
});

test('a server that re-sends old records (overlap window) changes nothing', async () => {
  const srv = memoryServer();
  const sloppy = (u) => ({ ...srv.remote(u), pull: () => srv.remote(u).pull(null) });
  await useDatabase(`o1-${Math.random()}`);
  await put('projects', { id: 'p1', title: 'One' });
  await syncNow(sloppy('u'));
  await put('projects', { id: 'p1', title: 'One, edited' });
  const c = await syncNow(sloppy('u'));
  assert.equal(c.pushed, 1);
  assert.equal(c.pulled, 0, 'own push coming back is not counted or re-applied');
  assert.equal((await get('projects', 'p1')).title, 'One, edited');
  const again = await syncNow(sloppy('u'));
  assert.deepEqual([again.pushed, again.pulled, again.removed], [0, 0, 0]);
});
