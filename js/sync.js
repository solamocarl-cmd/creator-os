// Cloud sync. Each device keeps working offline in IndexedDB; "Sync" pushes local changes,
// then pulls everything changed on the server since the last pull. Records are whole JSON
// documents; the server's clock orders changes; the last writer wins per record. Media
// files go to private storage under the user's id. Secrets never leave the device.
//
// The engine talks to a small `remote` interface so it can be tested without a server:
//   remote.userId
//   remote.push(rows: [{ store, id, data, deleted }]) -> void
//   remote.pull(sinceIso | null) -> [{ store, id, data, deleted, updated_at }] (oldest first, all of them)
//   remote.hasMedia(path) -> bool, remote.upload(path, blob), remote.download(path) -> Blob

import { all, get, put, putMany, del, uid } from './db.js';

export const SYNC_STORES = ['projects', 'assets', 'analyses', 'dna', 'blueprints', 'suggestions', 'feedback', 'timelines', 'timelineVersions', 'renders', 'transcripts', 'ai'];
const KEY = { projects: 'id', assets: 'id', analyses: 'assetId', dna: 'id', blueprints: 'id', suggestions: 'id', feedback: 'id', timelines: 'projectId', timelineVersions: 'id', renders: 'id', transcripts: 'assetId', ai: 'id' };

// Small, fast fingerprint of a record to spot local changes (FNV-1a over stable JSON).
export function fingerprint(value) {
  const s = stable(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${s.length}`;
}
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object' && !(v instanceof Blob)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

// Device-local fields that must not travel: blob ids point at this device's storage.
function toRemote(store, rec) {
  if (store === 'assets') {
    const { blobId, thumbFrameId, ...rest } = rec;
    return { ...rest, mediaId: rec.mediaId || blobId || null };
  }
  return rec;
}

async function state() {
  return (await get('secrets', 'syncState'))?.value || { lastPull: null, seen: {}, media: {}, deviceId: uid('dev') };
}
async function saveState(s) {
  await put('secrets', { key: 'syncState', value: s });
}
export async function syncStatus() {
  const s = await state();
  return { lastPull: s.lastPull, lastSync: s.lastSync || null, userId: s.userId || null };
}
export async function resetSyncState() {
  await del('secrets', 'syncState');
}

/**
 * Run one sync. options.media: 'upload' | 'both' | 'none' (default 'both').
 * Returns counts. onProgress(fraction, message).
 */
export async function syncNow(remote, { media = 'both', onProgress = () => {} } = {}) {
  const s = await state();
  if (s.userId && s.userId !== remote.userId) {
    // A different account: start over so one account's records never go to another.
    Object.assign(s, { lastPull: null, seen: {}, media: {} });
  }
  s.userId = remote.userId;
  const counts = { pushed: 0, deleted: 0, pulled: 0, removed: 0, uploaded: 0, downloaded: 0 };

  // 1. Upload media first, so a record never points at a file that isn't there yet.
  onProgress(0.02, 'Checking media');
  const assets = await all('assets');
  if (media !== 'none') {
    const local = assets.filter((a) => a.blobId);
    let i = 0;
    for (const a of local) {
      i++;
      const mediaId = a.mediaId || a.blobId;
      if (s.media[mediaId]) continue;
      const path = `${remote.userId}/${mediaId}`;
      if (!(await remote.hasMedia(path))) {
        const rec = await get('blobs', a.blobId);
        if (!rec) continue;
        onProgress(0.02 + (0.38 * i) / local.length, `Uploading ${a.title}`);
        await remote.upload(path, rec.blob);
        counts.uploaded++;
      }
      s.media[mediaId] = true;
      if (!a.mediaId) await put('assets', { ...a, mediaId });
    }
  }

  // 2. Push records that changed since they were last synced, and deletions.
  onProgress(0.4, 'Sending changes');
  const rows = [];
  const local = new Map();
  for (const store of SYNC_STORES) {
    for (const rec of await all(store)) {
      const id = rec[KEY[store]];
      const data = toRemote(store, rec);
      const k = `${store}/${id}`;
      const fp = fingerprint(data);
      local.set(k, fp);
      if (s.seen[k] !== fp) rows.push({ store, id, data, deleted: false, fp });
    }
  }
  for (const k of Object.keys(s.seen)) {
    if (!local.has(k) && s.seen[k] !== 'deleted') {
      const [store, ...rest] = k.split('/');
      rows.push({ store, id: rest.join('/'), data: {}, deleted: true, fp: 'deleted' });
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await remote.push(chunk.map(({ fp, ...r }) => ({ ...r, device_id: s.deviceId })));
    for (const r of chunk) {
      s.seen[`${r.store}/${r.id}`] = r.fp;
      if (r.deleted) counts.deleted++;
      else counts.pushed++;
    }
    await saveState(s);
  }

  // 3. Pull everything newer than the last pull (our own pushes come back too; applying
  // them is harmless and moves the cursor past them).
  onProgress(0.55, 'Receiving changes');
  const incoming = await remote.pull(s.lastPull);
  const blobsByMedia = new Map(assets.filter((a) => a.blobId).map((a) => [a.mediaId || a.blobId, a.blobId]));
  const byStore = new Map();
  for (const r of incoming) {
    if (!SYNC_STORES.includes(r.store)) continue;
    const k = `${r.store}/${r.id}`;
    if (!s.lastPull || r.updated_at > s.lastPull) s.lastPull = r.updated_at;
    // Already have exactly this version (our own push, or the overlap window): skip.
    if (!r.deleted && s.seen[k] === fingerprint(r.data)) continue;
    if (r.deleted) {
      if (s.seen[k] !== 'deleted' && local.has(k)) {
        await del(r.store, r.id);
        counts.removed++;
      }
      s.seen[k] = 'deleted';
    } else {
      let data = r.data;
      if (r.store === 'assets') {
        const mine = await get('assets', r.id);
        // Keep this device's file link; a pulled asset without a local file shows as missing until downloaded.
        data = { ...data, blobId: mine?.blobId || blobsByMedia.get(data.mediaId) || null, thumbFrameId: mine?.thumbFrameId || null };
      }
      if (!byStore.has(r.store)) byStore.set(r.store, []);
      byStore.get(r.store).push(data);
      s.seen[k] = fingerprint(toRemote(r.store, data));
      counts.pulled++;
    }
  }
  for (const [store, list] of byStore) await putMany(store, list);
  await saveState(s);

  // 4. Download files this device doesn't have.
  if (media === 'both') {
    const missing = (await all('assets')).filter((a) => !a.blobId && a.mediaId);
    let i = 0;
    for (const a of missing) {
      i++;
      onProgress(0.6 + (0.38 * i) / missing.length, `Downloading ${a.title}`);
      const path = `${remote.userId}/${a.mediaId}`;
      if (!(await remote.hasMedia(path))) continue;
      const blob = await remote.download(path);
      const blobId = uid('blob');
      await put('blobs', { id: blobId, blob });
      const next = { ...a, blobId, status: 'indexed' };
      await put('assets', next);
      s.seen[`assets/${a.id}`] = fingerprint(toRemote('assets', next));
      counts.downloaded++;
    }
  }
  s.lastSync = new Date().toISOString();
  await saveState(s);
  onProgress(1, 'Up to date');
  return counts;
}

// ---- Supabase adapter -------------------------------------------------------------------

export async function supabaseRemote(client) {
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) throw new Error('Sign in to sync.');
  const userId = data.user.id;
  const bucket = client.storage.from('media');
  const fail = (e, what) => {
    if (e) throw new Error(`${what}: ${e.message}${/relation .* does not exist|schema cache/i.test(e.message) ? '. Run supabase/schema.sql in your Supabase project first.' : ''}`);
  };
  return {
    userId,
    async push(rows) {
      const { error: e } = await client.from('records').upsert(rows.map((r) => ({ owner_id: userId, ...r })), { onConflict: 'owner_id,store,id' });
      fail(e, 'Sync upload failed');
    },
    async pull(since) {
      const out = [];
      for (let from = 0; ; from += 1000) {
        let q = client.from('records').select('store,id,data,deleted,updated_at').order('updated_at', { ascending: true }).order('store').order('id').range(from, from + 999);
        // Re-read a 10 s overlap: a write from another device can commit with a timestamp
        // just behind our cursor. The engine skips versions it already has.
        if (since) q = q.gt('updated_at', new Date(Date.parse(since) - 10000).toISOString());
        const { data: rows, error: e } = await q;
        fail(e, 'Sync download failed');
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    },
    async hasMedia(path) {
      const [folder, name] = path.split('/');
      const { data: list, error: e } = await bucket.list(folder, { search: name, limit: 1 });
      fail(e, 'Media check failed');
      return list.some((f) => f.name === name);
    },
    async upload(path, blob) {
      const { error: e } = await bucket.upload(path, blob, { upsert: true, contentType: blob.type || 'application/octet-stream' });
      fail(e, 'Media upload failed');
    },
    async download(path) {
      const { data: blob, error: e } = await bucket.download(path);
      fail(e, 'Media download failed');
      return blob;
    },
  };
}
