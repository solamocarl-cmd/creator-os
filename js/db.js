// IndexedDB data layer. Media blobs live in their own store so listing records never
// loads video data into memory.

let DB_NAME = 'creator-os-2';
const DB_VERSION = 3;

const SCHEMA = {
  projects: { keyPath: 'id', indexes: { updatedAt: 'updatedAt' } },
  assets: { keyPath: 'id', indexes: { role: 'role', createdAt: 'createdAt' } },
  blobs: { keyPath: 'id' },
  frames: { keyPath: 'id', indexes: { assetId: 'assetId' } },
  analyses: { keyPath: 'assetId' },
  dna: { keyPath: 'id', indexes: { version: 'version' } },
  blueprints: { keyPath: 'id', indexes: { projectId: 'projectId' } },
  suggestions: { keyPath: 'id', indexes: { blueprintId: 'blueprintId' } },
  feedback: { keyPath: 'id', indexes: { blueprintId: 'blueprintId', createdAt: 'createdAt' } },
  timelines: { keyPath: 'projectId' },
  timelineVersions: { keyPath: 'id', indexes: { projectId: 'projectId' } },
  renders: { keyPath: 'id', indexes: { projectId: 'projectId' } },
  jobs: { keyPath: 'id', indexes: { createdAt: 'createdAt' } },
  meta: { keyPath: 'key' },
  // v2
  transcripts: { keyPath: 'assetId' },
  embeddings: { keyPath: 'id', indexes: { assetId: 'assetId' } },
  ai: { keyPath: 'id', indexes: { projectId: 'projectId' } },
  // v3: finished videos waiting to be posted (and posted ones), and ideas to record.
  posts: { keyPath: 'id', indexes: { createdAt: 'createdAt', status: 'status' } },
  ideas: { keyPath: 'id', indexes: { createdAt: 'createdAt' } },
  // API keys and sign-in sessions: never backed up, exported or synced.
  secrets: { keyPath: 'key' },
};

// Records that belong in backups and sync. Blobs are media; frames and embeddings can be
// recomputed from media; secrets stay on this device.
export const METADATA_STORES = Object.keys(SCHEMA).filter((s) => !['blobs', 'frames', 'embeddings', 'secrets'].includes(s));

let dbPromise = null;

// Tests open several databases (one per simulated device).
export async function useDatabase(name) {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
  DB_NAME = name;
}

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, def] of Object.entries(SCHEMA)) {
        const store = db.objectStoreNames.contains(name)
          ? req.transaction.objectStore(name)
          : db.createObjectStore(name, { keyPath: def.keyPath });
        for (const [idx, key] of Object.entries(def.indexes || {})) {
          if (!store.indexNames.contains(idx)) store.createIndex(idx, key);
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Creator OS is open in another tab with an older version. Close the other tab and reload.'));
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function get(store, key) {
  const db = await openDb();
  return promisify(db.transaction(store).objectStore(store).get(key));
}

export async function all(store) {
  const db = await openDb();
  return promisify(db.transaction(store).objectStore(store).getAll());
}

export async function byIndex(store, index, value) {
  const db = await openDb();
  return promisify(db.transaction(store).objectStore(store).index(index).getAll(value));
}

export async function put(store, value) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await done(tx);
  return value;
}

export async function putMany(store, values) {
  if (!values.length) return;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const v of values) os.put(v);
  await done(tx);
}

export async function del(store, key) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await done(tx);
}

export async function delMany(store, keys) {
  if (!keys.length) return;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const k of keys) os.delete(k);
  await done(tx);
}

export async function clear(stores) {
  const db = await openDb();
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) tx.objectStore(s).clear();
  await done(tx);
}

// Several writes across stores that must succeed or fail together.
export async function atomically(stores, fn) {
  const db = await openDb();
  const tx = db.transaction(stores, 'readwrite');
  const api = Object.fromEntries(stores.map((s) => [s, tx.objectStore(s)]));
  fn(api);
  await done(tx);
}

export function uid(prefix = '') {
  const id = globalThis.crypto?.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${id}` : id;
}

export const now = () => new Date().toISOString();

export async function storageEstimate() {
  try {
    const est = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    return { usage: est?.usage ?? null, quota: est?.quota ?? null, persisted: !!persisted };
  } catch {
    return { usage: null, quota: null, persisted: false };
  }
}

export async function requestPersistence() {
  try {
    return !!(await navigator.storage?.persist?.());
  } catch {
    return false;
  }
}

const blobUrls = new Map();
// Object URLs are cached per blob id and revoked when the blob is deleted.
export async function blobUrl(blobId) {
  if (!blobId) return null;
  if (blobUrls.has(blobId)) return blobUrls.get(blobId);
  const rec = await get('blobs', blobId);
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  blobUrls.set(blobId, url);
  return url;
}

export function revokeBlobUrl(blobId) {
  const url = blobUrls.get(blobId);
  if (url) URL.revokeObjectURL(url);
  blobUrls.delete(blobId);
}

const frameUrls = new Map();
// Thumbnail and evidence frames, cached for the page's lifetime.
export async function frameUrl(frameId) {
  if (!frameId) return null;
  if (frameUrls.has(frameId)) return frameUrls.get(frameId);
  const f = await get('frames', frameId);
  if (!f) return null;
  const url = URL.createObjectURL(f.blob);
  frameUrls.set(frameId, url);
  return url;
}
