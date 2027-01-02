// App shell: routing, navigation, service worker, startup.

import { openDb, all } from './db.js';
import { recoverInterruptedJobs, onJobs } from './jobs.js';
import { h, clearNode, toast, fmtBytes } from './ui.js';
import { activeDna } from './store.js';
import { state } from './state.js';
import { getMeta } from './store.js';
import { applyMotion, motionOn } from './motion.js';

// Each screen (and what it needs) loads when it is first opened, so the app opens on the
// little Today needs; the other screens are fetched while the app sits idle, so moving
// between them stays instant.
const lazy = (load, name) => {
  let p = null;
  return () => (p ||= load().then((m) => m[name]).catch((e) => {
    p = null;
    throw e;
  }));
};
const cloud = () => import('./cloud.js');
const openHelp = async (r) => (await import('./screens/help.js')).openHelp(r);
const addFiles = async (f) => (await import('./screens/add.js')).addFiles(f);
const links = () => import('./links.js');
const openTapper = async (a) => (await import('./screens/tapper.js')).openTapper(a);

// A little burst of pixels from buttons and nav items when they're pressed.
function pixelBurst(e) {
  if (!motionOn() || e.button > 0) return;
  const el = e.target.closest?.('.btn:not(:disabled), .nav-item, .topbar-link, .roster-btn, .chip-btn');
  if (!el) return;
  const colors = ['var(--accent)', 'var(--accent-2)', '#ffe066', '#7dffb2'];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.random() * 0.5;
    const d = 18 + Math.random() * 18;
    const s = document.createElement('span');
    s.className = 'px-burst';
    s.style.left = `${e.clientX}px`;
    s.style.top = `${e.clientY}px`;
    s.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * d}px`);
    s.style.background = colors[i % colors.length];
    s.addEventListener('animationend', () => s.remove());
    document.body.append(s);
  }
}

const ROUTES = {
  make: { load: lazy(() => import('./screens/make.js'), 'renderMake'), nav: 'make', title: 'Make a video' },
  more: { load: lazy(() => import('./screens/more.js'), 'renderMore'), nav: 'more', title: 'More tools' },
  templates: { load: lazy(() => import('./screens/templates.js'), 'renderTemplates'), nav: 'templates', title: 'Templates' },
  today: { load: lazy(() => import('./screens/today.js'), 'renderToday'), nav: 'today', title: 'Today' },
  quick: { load: lazy(() => import('./screens/quick.js'), 'renderQuick'), nav: 'more', title: 'Quick Post' },
  studio: { load: lazy(() => import('./screens/studio.js'), 'renderStudio'), nav: 'more', title: 'Studio' },
  projects: { load: lazy(() => import('./screens/projects.js'), 'renderProjects'), nav: 'projects', title: 'Projects' },
  project: { load: lazy(() => import('./screens/project.js'), 'renderProject'), nav: 'projects', title: 'Project' },
  reference: { load: lazy(() => import('./screens/reference.js'), 'renderReference'), nav: 'more', title: 'Reference Lab' },
  footage: { load: lazy(() => import('./screens/footage.js'), 'renderFootage'), nav: 'more', title: 'Footage Library' },
  dna: { load: lazy(() => import('./screens/dna.js'), 'renderDna'), nav: 'more', title: 'Editing DNA' },
  render: { load: lazy(() => import('./screens/render.js'), 'renderRenderQueue'), nav: 'more', title: 'Render Queue' },
  settings: { load: lazy(() => import('./screens/settings.js'), 'renderSettings'), nav: 'settings', title: 'Settings' },
};

// After the first screen: the rest, one at a time when the browser is idle.
function prefetchScreens() {
  const left = Object.values(ROUTES);
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
  const next = () => {
    const r = left.shift();
    if (!r) return;
    r.load().catch(() => {}).finally(() => idle(next, { timeout: 3000 }));
  };
  setTimeout(() => idle(next, { timeout: 3000 }), 1200);
}

// [route, label, short label for the phone tab bar, what it's for, icon]
const NAV = [
  ['make', 'Make a video', 'Make', 'Drop your video, pick a look, it edits itself', 'M12 5v14M5 12h14'],
  ['templates', 'Templates', 'Templates', 'Formats for fitness, motivation and life advice, with previews', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
  ['today', 'Today', 'Today', 'Your week, ready videos and ideas', 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M8 12a4 4 0 108 0 4 4 0 10-8 0'],
  ['projects', 'Projects', 'Projects', 'Every video you made, to fine-tune', 'M3 6h7l2 2h9v11H3z'],
  ['more', 'More tools', 'More', 'Footage, your style, learning from videos, the studio and more', 'M5 12h.01M12 12h.01M19 12h.01'],
];

let cleanup = null;
let rendering = 0;

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

function buildNav() {
  const nav = document.getElementById('nav');
  clearNode(nav);
  for (const [id, label, short, what, path] of NAV) {
    nav.append(h('a', { href: `#${id}`, class: 'nav-item', dataset: { nav: id }, title: `${label}: ${what}`, 'aria-label': label },
      icon(path), h('span', { class: 'nav-full' }, label), h('span', { class: 'nav-short', 'aria-hidden': 'true' }, short)));
  }
}

async function route() {
  const ticket = ++rendering;
  const name = (location.hash || '#make').slice(1).split(/[/?]/)[0];
  const r = ROUTES[name] || ROUTES.make;
  document.getElementById('settings-link')?.classList.toggle('active', r.nav === 'settings');
  document.querySelectorAll('.nav-item').forEach((a) => {
    const on = a.dataset.nav === r.nav;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (typeof cleanup === 'function') {
    try {
      cleanup();
    } catch {}
  }
  cleanup = null;
  const view = document.getElementById('view');
  clearNode(view);
  view.classList.remove('entering');
  void view.offsetWidth;
  view.classList.add('entering');
  view.setAttribute('aria-busy', 'true');
  document.title = `${r.title} · Creator OS`;
  try {
    const render = await r.load();
    if (ticket !== rendering) return;
    const result = await render(view, { rerender: route });
    if (ticket !== rendering) {
      if (typeof result === 'function') result();
      return;
    }
    cleanup = result;
  } catch (e) {
    console.error(e);
    view.append(h('div', { class: 'empty' }, h('h3', null, 'This screen failed to load'), h('p', null, e.message || String(e))));
  } finally {
    view.removeAttribute('aria-busy');
  }
  if (!location.hash.includes('?keep')) window.scrollTo({ top: 0 });
}

const currentRoute = () => {
  const name = (location.hash || '#make').slice(1).split(/[/?]/)[0];
  return ROUTES[name] ? name : 'make';
};

// Keyboard: ? opens help, / jumps to search where there is one.
function onKeys(e) {
  const t = e.target;
  if (e.ctrlKey || e.metaKey || e.altKey || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === '?') {
    e.preventDefault();
    openHelp(currentRoute());
  } else if (e.key === '/') {
    const search = document.querySelector('#view input[type="search"]');
    if (search) {
      e.preventDefault();
      search.focus();
    }
  }
}

// Drop files (or a TikTok/Instagram/Facebook link) anywhere: a full-window hint while
// dragging, then "what is this?" and the import. Places with their own drop handling
// (the studio's computers, the Footage drop box) keep it.
let internalDrag = false;
let overlay = null;
function showOverlay(kind) {
  if (!overlay) {
    overlay = h('div', { class: 'drop-overlay', 'aria-hidden': 'true' }, h('div', { class: 'drop-overlay-box' }, h('strong', null), h('span', { class: 'small' })));
    document.body.append(overlay);
  }
  const [title, sub] = kind === 'link'
    ? ['Drop the link to use it as a reference', 'TikTok, Instagram or Facebook videos']
    : ['Drop to add to your library', "You'll say what the files are next"];
  overlay.querySelector('strong').textContent = title;
  overlay.querySelector('span').textContent = sub;
  overlay.classList.add('on');
}
const hideOverlay = () => overlay?.classList.remove('on');
const dragKind = (e) => {
  const types = [...(e.dataTransfer?.types || [])];
  if (types.includes('Files')) return 'files';
  if (!internalDrag && types.includes('text/uri-list')) return 'link';
  return null;
};
const ownDrop = (e) => !!e.target.closest?.('.studio-canvas, .dropzone, .tl-drop, dialog');
function setupDropAnywhere() {
  document.addEventListener('dragstart', () => (internalDrag = true));
  document.addEventListener('dragend', () => (internalDrag = false));
  document.addEventListener('dragover', (e) => {
    const kind = dragKind(e);
    if (!kind) return;
    if (ownDrop(e)) {
      hideOverlay();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    showOverlay(kind);
  });
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) hideOverlay();
  });
  document.addEventListener('drop', async (e) => {
    hideOverlay();
    const kind = dragKind(e);
    internalDrag = false;
    if (!kind || e.defaultPrevented || ownDrop(e)) return;
    e.preventDefault();
    if (kind === 'files') {
      addFiles([...e.dataTransfer.files]);
      return;
    }
    const text = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#')) || '';
    try {
      (await links()).parseVideoLink(text);
    } catch {
      return; // not a video link: ignore quietly
    }
    try {
      const asset = await (await links()).addLinkReference(text);
      state.refId = asset.id;
      // Recorded from its player, it is read like a dropped video; or its cuts are tapped.
      const { recordFromPlayer, saveRecording } = await import('./screens/link-record.js');
      const r = await recordFromPlayer(asset);
      if (r?.file) {
        const v = await saveRecording(asset, r).catch((e) => { throw new Error(`Couldn’t add the recording: ${e.message}`); });
        state.refId = v.id;
        toast(`${r.picked ? 'Added' : 'Recorded'} “${asset.title}” as a reference. Open the Reference Lab to read its style.`, 'ok', 8000, { label: 'Open Reference Lab', run: () => state.go('reference') });
        return;
      }
      const a = r?.tap ? await openTapper(asset) : null;
      toast(a ? `Saved “${asset.title}” as a reference: ${a.shotCount} shots.` : `Added “${asset.title}”. Record it or tap its cuts any time in the Reference Lab.`, 'ok', 8000, { label: 'Open Reference Lab', run: () => state.go('reference') });
    } catch (err) {
      toast(err.message, 'error', 7000);
    }
  });
}

async function start() {
  applyMotion();
  document.getElementById('help-btn')?.addEventListener('click', () => openHelp(currentRoute()));
  document.addEventListener('keydown', onKeys);
  setupDropAnywhere();
  document.addEventListener('pointerdown', pixelBurst);
  buildNav();
  try {
    await openDb();
  } catch (e) {
    document.getElementById('view').append(h('div', { class: 'empty' }, h('h3', null, "Storage isn't available"), h('p', null, `${e.message || e}. Creator OS stores projects and media in this browser's IndexedDB. Private windows and some embedded views block it.`)));
    return;
  }
  await recoverInterruptedJobs();
  await activeDna();
  watchForTrouble();
  window.addEventListener('hashchange', route);
  onJobs((job) => {
    const pill = document.getElementById('activity');
    if (!pill) return;
    if (job.status === 'running') {
      pill.hidden = false;
      pill.textContent = `${job.label} · ${job.progress || 0}%`;
    } else {
      pill.hidden = true;
      if (job.status === 'failed') toast(`${job.label} failed: ${job.error}`, 'error', 6000);
    }
  });
  // Coming back from an emailed sign-in link (?code=…).
  const linked = await (/[?&](code|error_description)=/.test(location.search) ? cloud().then((c) => c.finishLinkSignIn()) : Promise.resolve(false)).catch((e) => {
    toast(`Sign-in failed: ${e.message}`, 'error', 6000);
    return false;
  });
  if (linked) toast('Signed in');
  await route();
  prefetchScreens();
  syncOnOpen();
  convertOnOpen();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    // A new version saves itself in the background and takes over; this page still runs the
    // version it opened with, so offer the reload (it never reloads under you).
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (had) toast('Creator OS has been updated. Reload to use the new version; your work is saved.', 'ok', 20000, { label: 'Reload', run: () => location.reload() });
    });
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker not registered', e));
  }
}

// Things that could cost you work, caught and said out loud instead of failing silently.
function watchForTrouble() {
  let last = 0;
  const oops = (msg) => {
    msg = String(msg || '').replace(/^Uncaught (\w*Error: )?/, '');
    if (!msg || /ResizeObserver loop|^Script error\.?$|AbortError|aborted/i.test(msg)) return;
    if (Date.now() - last < 4000) return;
    last = Date.now();
    toast(`Something went wrong: ${msg}. Your work is saved as you go; try that again.`, 'error', 8000);
  };
  window.addEventListener('error', (e) => oops(e.message));
  window.addEventListener('unhandledrejection', (e) => oops(e.reason?.message || e.reason));
  window.addEventListener('offline', () => toast('You are offline. Editing, captions, music and rendering keep working; Claude and sync wait for a connection.', 'ok', 6000));
  window.addEventListener('online', () => toast('Back online.', 'ok', 2500));
  // Once there's work to lose: ask the browser to keep it, and say when space runs low.
  setTimeout(async () => {
    try {
      const [projects, assets] = await Promise.all([all('projects'), all('assets')]);
      if (!projects.length && !assets.length) return;
      const { protectStorage, storageStatus } = await import('./safety.js');
      await protectStorage();
      const st = await storageStatus();
      if (st.full) toast(`Storage is almost full (${fmtBytes(st.free)} left). Back up and remove old footage in Settings → Safe and ready.`, 'error', 10000);
      else if (st.low) toast(`Storage is getting low: ${fmtBytes(st.free)} left.`, 'ok', 6000);
    } catch (e) {
      console.warn('Storage check skipped', e);
    }
  }, 3000);
}

// Videos saved before the app could convert them (or that showed black later) start
// converting in the background, so their pictures play wherever you open them.
function convertOnOpen() {
  setTimeout(async () => {
    try {
      const { convertLibrary } = await import('./screens/convert-ui.js');
      await convertLibrary(await all('assets'));
    } catch (e) {
      console.warn('Background conversion not started', e);
    }
  }, 2500);
}

// Quiet background sync at startup, if you're signed in and chose it.
async function syncOnOpen() {
  try {
    if (!navigator.onLine || !(await getMeta('syncOnOpen', true))) return;
    const { cloudConfig, cloudUser, runSync } = await cloud();
    if (!(await cloudConfig()) || !(await cloudUser())) return;
    const pill = document.getElementById('activity');
    pill.hidden = false;
    pill.textContent = 'Syncing';
    const c = await runSync({ onProgress: (f) => {
      pill.textContent = `Syncing · ${Math.round(f * 100)}%`;
    } });
    pill.hidden = true;
    // Refresh the screen if something arrived, unless you're in the middle of editing.
    if ((c.pulled || c.removed || c.downloaded) && !/^#project($|[/?])/.test(location.hash)) route();
  } catch (e) {
    document.getElementById('activity').hidden = true;
    console.warn('Sync on open failed', e);
    toast(`Sync didn't finish: ${e.message}`, 'error', 6000);
  }
}

export function go(name) {
  if (location.hash === `#${name}`) route();
  else location.hash = name;
}

state.go = go;
start();
