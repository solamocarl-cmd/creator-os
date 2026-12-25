// Your own Supabase project as the cloud copy of your library. You create the project and
// run supabase/schema.sql once; this app only talks to it with the public anon key and
// your signed-in session, and Row Level Security keeps every row and file yours.
// The sign-in session lives in this browser's secrets store (not localStorage) and is
// never exported, backed up or synced.

// The Supabase library (about 220 KB) loads only when sync is set up and used.
import { get, put, del, all } from './db.js';
import { getMeta, setMeta } from './store.js';
import { syncNow, supabaseRemote, syncStatus } from './sync.js';
import { rebuildThumbnails } from './media.js';

let client = null;
let clientFor = '';

const authStorage = {
  getItem: async (k) => (await get('secrets', `sb:${k}`))?.value ?? null,
  setItem: (k, v) => put('secrets', { key: `sb:${k}`, value: v }),
  removeItem: (k) => del('secrets', `sb:${k}`),
};

export async function cloudConfig() {
  return (await get('secrets', 'supabaseConfig'))?.value || null;
}

export function checkCloudConfig({ url, anonKey }) {
  let u;
  try {
    u = new URL(String(url).trim());
  } catch {
    throw new Error('The project URL should look like https://abcd1234.supabase.co');
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !local) throw new Error('The project URL must start with https://');
  const key = String(anonKey || '').trim();
  if (key.length < 20) throw new Error('Paste the publishable (anon) key from Project Settings → API Keys.');
  let role = '';
  try {
    role = JSON.parse(atob((key.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/'))).role || '';
  } catch {}
  if (key.startsWith('sb_secret_') || role === 'service_role') throw new Error('That is a secret (service_role) key. It bypasses all security, so it must never be put in a browser. Use the publishable (anon) key instead.');
  return { url: u.origin, anonKey: key };
}

export async function setCloudConfig(cfg) {
  if (!cfg) {
    await signOut().catch(() => {});
    await del('secrets', 'supabaseConfig');
    client = null;
    clientFor = '';
    return;
  }
  await put('secrets', { key: 'supabaseConfig', value: checkCloudConfig(cfg) });
}

export async function cloudClient() {
  const cfg = await cloudConfig();
  if (!cfg) return null;
  const k = `${cfg.url}|${cfg.anonKey}`;
  if (client && clientFor === k) return client;
  const { createClient } = await import('./vendor/supabase.js');
  if (client && clientFor === k) return client;
  client = createClient(cfg.url, cfg.anonKey, {
    auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });
  clientFor = k;
  return client;
}

export async function cloudUser() {
  const c = await cloudClient();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data?.session?.user || null;
}

// Sends an email with a sign-in code (and a link, depending on your Supabase email template).
export async function sendSignInCode(email) {
  const c = await cloudClient();
  if (!c) throw new Error('Connect your Supabase project first.');
  const { error } = await c.auth.signInWithOtp({ email: String(email).trim(), options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
  if (error) throw new Error(error.message);
}

export async function verifySignInCode(email, code) {
  const c = await cloudClient();
  const { data, error } = await c.auth.verifyOtp({ email: String(email).trim(), token: String(code).replace(/\s/g, ''), type: 'email' });
  if (error) throw new Error(error.message.includes('expired') ? 'That code has expired or was already used. Send a new one.' : error.message);
  return data.user;
}

export async function signOut() {
  const c = await cloudClient();
  if (c) await c.auth.signOut();
  for (const s of await all('secrets')) if (s.key.startsWith('sb:')) await del('secrets', s.key);
}

// After clicking the emailed link, Supabase returns here with ?code=…; exchange it, then
// tidy the address bar. Returns true if a sign-in just completed.
export async function finishLinkSignIn() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error_description')) return false;
  const c = await cloudClient();
  if (!c) return false;
  const { data } = await c.auth.getSession(); // waits for the client to exchange the code
  history.replaceState(null, '', location.pathname + '#settings');
  return !!data?.session;
}

let running = null;

// One sync at a time. media: 'both' | 'upload' | 'none'.
export function runSync({ onProgress } = {}) {
  if (running) return running;
  running = (async () => {
    const c = await cloudClient();
    if (!c) throw new Error('Connect your Supabase project in Settings first.');
    const remote = await supabaseRemote(c);
    const media = await getMeta('syncMedia', 'both');
    const counts = await syncNow(remote, { media, onProgress });
    if (counts.downloaded) {
      for (const a of await all('assets')) if (a.blobId && !a.thumbFrameId) await rebuildThumbnails(a);
    }
    await setMeta('lastSyncCounts', counts);
    return counts;
  })().finally(() => {
    running = null;
  });
  return running;
}

export function describeCounts(c) {
  const parts = [];
  if (c.pushed) parts.push(`${c.pushed} sent`);
  if (c.deleted) parts.push(`${c.deleted} deletions sent`);
  if (c.pulled) parts.push(`${c.pulled} received`);
  if (c.removed) parts.push(`${c.removed} removed`);
  if (c.uploaded) parts.push(`${c.uploaded} files uploaded`);
  if (c.downloaded) parts.push(`${c.downloaded} files downloaded`);
  return parts.length ? parts.join(', ') : 'Everything was already up to date';
}

export { syncStatus };
