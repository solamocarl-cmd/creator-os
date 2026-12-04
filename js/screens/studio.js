import { h, clearNode, chip, fmtAgo } from '../ui.js';
import { STATIONS, listJobs, stationState, onJobs } from '../jobs.js';
import { createStudio } from '../studio.js';
import { listProjects, listAssets, listBlueprints, blueprintSuggestions } from '../store.js';
import { state } from '../state.js';
import { motionOn, setMotion, onMotion } from '../motion.js';

const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>';

const STATE_LABEL = { idle: 'Idle', working: 'Working', waiting: 'Needs you', done: 'Done', error: 'Failed' };

async function pendingReview() {
  const projects = await listProjects({ includeArchived: false });
  let count = 0;
  let first = null;
  for (const p of projects) {
    const bp = (await listBlueprints(p.id)).find((b) => b.status === 'review');
    if (!bp) continue;
    const n = (await blueprintSuggestions(bp.id)).filter((s) => s.status === 'pending').length;
    if (n) {
      count += n;
      first = first || p;
    }
  }
  return { count, project: first };
}

export async function renderStudio(view) {
  const sceneHost = h('div', { class: 'studio-scene' });
  const roster = h('ul', { class: 'roster' });
  const feed = h('ol', { class: 'feed' });
  const intro = h('div');
  const motionBtn = h('button', { class: 'btn btn-small studio-motion', type: 'button', onclick: () => setMotion(motionOn() ? 'off' : 'on') });
  const syncMotion = () => {
    const on = motionOn();
    motionBtn.innerHTML = `${on ? ICON_PAUSE : ICON_PLAY}<span>${on ? 'Pause' : 'Play'}</span>`;
    motionBtn.setAttribute('aria-label', on ? 'Pause the studio animation' : 'Play the studio animation');
  };
  syncMotion();
  const offMotion = onMotion(syncMotion);

  view.append(
    h('header', { class: 'page-head' },
      h('div', null,
        h('p', { class: 'eyebrow' }, 'Creator OS'),
        h('h1', null, 'Studio')),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary', onclick: () => state.go('projects') }, 'New project'),
        h('button', { class: 'btn', onclick: () => state.go('footage') }, 'Import footage'))),
    intro,
    h('section', { class: 'panel studio-panel' }, sceneHost, motionBtn,
      h('p', { class: 'studio-hint muted small' },
        h('span', { class: 'studio-hint-swipe' }, 'Swipe sideways to see the whole room. '),
        'Tap a bot to meet it. Tap the café, arcade, dance pad, ping-pong table, TV or the floor to send someone over.')),
    h('section', { class: 'studio-grid' },
      h('div', { class: 'panel' }, h('h2', { class: 'panel-title' }, 'Crew'), roster),
      h('div', { class: 'panel' }, h('h2', { class: 'panel-title' }, 'Recent activity'), feed)),
  );
  const scene = createStudio(sceneHost, STATIONS, (st) => open(st));

  const open = (st) => {
    if (st.route === 'project' && !state.projectId) state.go('projects');
    else if (st.id === 'director') state.openProject(state.projectId, 'blueprint');
    else if (st.id === 'editor') state.openProject(state.projectId, 'timeline');
    else state.go(st.route);
  };

  let review = await pendingReview();
  const [assets, projects] = await Promise.all([listAssets(), listProjects()]);
  if (!assets.length && !projects.length) {
    intro.append(h('div', { class: 'panel callout' },
      h('h2', null, 'Start here'),
      h('ol', { class: 'steps-inline' },
        h('li', null, h('a', { href: '#footage' }, 'Import'), ' your recording, any B-roll, and a reference video you like.'),
        h('li', null, 'Measure them in the ', h('a', { href: '#reference' }, 'Reference Lab'), ' and create a blueprint.'),
        h('li', null, 'Approve the shots you want, then check the timeline and export it for rendering.')),
      h('p', { class: 'muted small' }, 'Your library stays in this browser unless you turn on sync. The crew naps until there is work.')));
  }

  async function paint() {
    const jobs = await listJobs(60);
    const states = {};
    for (const st of STATIONS) {
      const waiting = st.id === 'director' && review.count ? `${review.count} suggestion${review.count === 1 ? '' : 's'} to review` : false;
      states[st.id] = stationState(st.id, jobs, waiting);
    }
    scene.update(states);
    clearNode(roster);
    for (const st of STATIONS) {
      const sState = states[st.id];
      roster.append(h('li', { class: `roster-item is-${sState.state}` },
        h('button', { class: 'roster-btn', onclick: () => open(st), onmouseenter: () => scene.highlight(st.id), onmouseleave: () => scene.highlight(null), onfocus: () => scene.highlight(st.id), onblur: () => scene.highlight(null) },
          h('span', { class: 'lamp-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'roster-text' },
            h('strong', null, `${st.bot} · ${st.role}`),
            h('span', { class: 'muted small' }, sState.state === 'idle' ? st.does : sState.text)),
          chip(STATE_LABEL[sState.state], sState.state))));
    }
    clearNode(feed);
    if (!jobs.length) feed.append(h('li', { class: 'muted' }, 'No activity yet. Jobs appear here as the crew works.'));
    for (const j of jobs.slice(0, 12)) {
      const st = STATIONS.find((s) => s.id === j.station);
      feed.append(h('li', { class: 'feed-item' },
        chip(j.status === 'succeeded' ? 'Done' : j.status === 'failed' ? 'Failed' : `${j.progress || 0}%`, j.status === 'succeeded' ? 'done' : j.status === 'failed' ? 'error' : 'working'),
        h('span', { class: 'feed-text' },
          h('strong', null, j.label),
          h('span', { class: 'muted small' }, ` ${st ? st.bot : ''} · ${fmtAgo(j.createdAt)}`),
          j.status === 'failed' ? h('span', { class: 'error-text small' }, j.error) : null)));
    }
  }

  await paint();
  let timer = null;
  const off = onJobs(() => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      review = await pendingReview();
      paint();
    }, 250);
  });
  return () => {
    off();
    offMotion();
    clearTimeout(timer);
    scene.destroy();
  };
}
