import { h, clearNode, chip, fmtAgo, toast } from '../ui.js';
import { STATIONS, listJobs, stationState, onJobs, runJob } from '../jobs.js';
import { memberAt } from '../team.js';
import { claudeKeyState } from '../ai-claude.js';
import { createStudio } from '../studio.js';
import { listProjects, listBlueprints, blueprintSuggestions, importRenderReport, getMeta, all } from '../store.js';
import { analyzeAsset } from '../media.js';
import { transcribeAsset, ASR_MODELS } from '../ai-local.js';
import { importFiles } from './footage.js';
import { addLinkReference } from '../links.js';
import { openTapper } from './tapper.js';
import { guideCard } from './guide.js';
import { state } from '../state.js';
import { motionOn, setMotion, onMotion } from '../motion.js';

const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>';

const STATE_LABEL = { idle: 'Idle', working: 'Working', waiting: 'Needs you', done: 'Done', error: 'Failed' };

// What each computer takes when you drop a file on it, and what its bot does with it.
const MEDIA = 'video/*,audio/*,.mp4,.mov,.m4v,.webm,.mkv,.m4a,.mp3,.wav,.aac,.ogg';
export const DROPS = {
  reference: { hint: 'VIDEO OR LINK', accept: 'video/*,.mp4,.mov,.m4v,.webm,.mkv', does: 'measures a reference video, or a pasted TikTok, Instagram or Facebook link' },
  script: { hint: 'TO TRANSCRIBE', accept: MEDIA, multiple: true, does: 'imports your recording and transcribes it' },
  director: { hint: 'YOUR RECORDING', accept: 'video/*,.mp4,.mov,.m4v,.webm,.mkv', does: 'takes your recording to the Reference Lab for a blueprint' },
  scout: { hint: 'FOOTAGE', accept: MEDIA, multiple: true, does: 'adds B-roll and music to your library' },
  editor: { hint: 'B-ROLL', accept: MEDIA, multiple: true, does: 'adds B-roll and music, then opens your timeline' },
  render: { hint: 'RENDER REPORT', accept: '.json,application/json', does: 'attaches a render report from the worker' },
  qa: { hint: 'RENDER REPORT', accept: '.json,application/json', does: 'checks a render report from the worker' },
};
const ext = (f) => (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
const isVideo = (f) => f.type.startsWith('video/') || ['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(ext(f));
const isAudio = (f) => f.type.startsWith('audio/') || ['m4a', 'mp3', 'wav', 'aac', 'ogg', 'flac'].includes(ext(f));
const isJson = (f) => f.type === 'application/json' || ext(f) === 'json';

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
  const crewNote = h('p', { class: 'muted small', id: 'crew-note' });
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
        h('a', { class: 'btn btn-primary', href: '#quick' }, 'Quick Post'),
        h('button', { class: 'btn', onclick: () => state.go('projects') }, 'New project'),
        h('button', { class: 'btn', onclick: () => state.go('footage') }, 'Import footage'))),
    intro,
    h('section', { class: 'panel studio-panel' }, sceneHost, motionBtn,
      h('p', { class: 'studio-hint muted small' },
        h('span', { class: 'studio-hint-swipe' }, 'Swipe sideways to see the whole room. '),
        'Tap a bot to meet it. Tap the café, arcade, dance pad, ping-pong table, TV or the floor to send someone over. ',
        h('span', { class: 'studio-hint-drop' }, 'Drag a file onto any computer and that bot gets to work on it.'),
        h('span', { class: 'studio-hint-give' }, 'Tap a bot and choose Give a file to hand it work.'))),
    h('section', { class: 'studio-grid' },
      h('div', { class: 'panel' }, h('h2', { class: 'panel-title' }, 'Crew'), crewNote, roster),
      h('div', { class: 'panel' }, h('h2', { class: 'panel-title' }, 'Recent activity'), feed)),
  );
  const scene = createStudio(sceneHost, STATIONS, (st) => open(st), {
    dropHint: (st) => DROPS[st.id]?.hint,
    onDrop: (st, given) => give(st, given),
    onGive: (st) => pick(st),
    onProp: (prop) => {
      if (prop === 'trophies') state.go('render');
    },
  });

  // Touch screens can't drag files: the bot's card has "Give a file", which opens a picker.
  function pick(st) {
    const d = DROPS[st.id];
    const input = h('input', { type: 'file', accept: d.accept, multiple: !!d.multiple, class: 'visually-hidden', id: `give-${st.id}` });
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.remove();
      if (files.length) give(st, { files, text: '' });
    });
    view.append(input);
    input.click();
  }

  const refuse = (st, words, message) => {
    scene.react(st.id, words, 'no');
    toast(message, 'error', 6500);
  };
  const failed = (st) => (e) => toast(`${st.bot}: ${e.message}`, 'error', 7000);

  async function give(st, { files = [], text = '' }) {
    const media = files.filter((f) => isVideo(f) || isAudio(f));
    const videos = files.filter(isVideo);
    const json = files.filter(isJson);
    const other = files.length - media.length - json.length;
    const n = (k) => `${k} file${k === 1 ? '' : 's'}`;

    if (!files.length && text) {
      if (st.id !== 'reference') return refuse(st, 'NOT A LINK GUY', `${st.bot} doesn't take links. Drop TikTok, Instagram or Facebook links on Lens's computer (Reference Lab).`);
      let asset;
      try {
        asset = await addLinkReference(text);
      } catch (e) {
        return refuse(st, 'HMM?', e.message);
      }
      scene.react(st.id, 'A LINK! PLAY IT', 'yes');
      state.refId = asset.id;
      const a = await openTapper(asset);
      if (a) {
        scene.react(st.id, `${a.shotCount} SHOTS!`, 'yes');
        toast(`Lens: “${asset.title}” has ${a.shotCount} shots, average ${a.avgShotSec}s. It's your reference in the Reference Lab.`, 'ok', 8000, { label: 'Open Reference Lab', run: () => state.go('reference') });
      }
      return;
    }
    if (!files.length) return;

    if (st.id === 'render' || st.id === 'qa') {
      if (!json.length) return refuse(st, 'ONLY REPORTS!', `${st.bot} takes render reports (.json) from the render worker. To add footage, drop it on Scout's computer.`);
      for (const f of json) {
        try {
          const data = JSON.parse(await f.text());
          if (data?.format === 'creator-os-backup') {
            refuse(st, 'THAT IS A BACKUP', 'That file is a workspace backup. Restore it from Render → Restore from backup.');
            continue;
          }
          const { project } = await runJob({ station: 'qa', type: 'import-report', label: `Import report ${f.name}` }, async () => {
            const res = await importRenderReport(data);
            const w = (data.qa?.warnings || []).filter((x) => x.severity !== 'info').length;
            return { ...res, summary: `${data.verified ? 'Verified' : 'Not verified'} render, ${w} QA warning${w === 1 ? '' : 's'}` };
          });
          toast(`${st.bot}: report attached to “${project.title}”`, 'ok', 8000, { label: 'Open Render', run: () => state.go('render') });
        } catch (e) {
          if (e instanceof SyntaxError) refuse(st, "CAN'T READ IT", `${f.name} isn't valid JSON.`);
          else failed(st)(e);
        }
      }
      return;
    }

    if (!media.length) return refuse(st, 'NOT FOR ME!', `${st.bot} takes video${st.id === 'reference' || st.id === 'director' ? '' : ' and audio'} files.${json.length ? ' Render reports go on Reel’s or Check’s computer.' : ''}`);
    if (other) toast(`${st.bot} skipped ${n(other)} that aren't video or audio.`, 'error', 5000);

    if (st.id === 'reference' || st.id === 'director') {
      if (!videos.length) return refuse(st, 'VIDEO PLEASE', `${st.bot} needs a video. Drop audio on Scout (music) or Quill (to transcribe).`);
      const role = st.id === 'reference' ? 'reference' : 'source';
      scene.react(st.id, 'GOT IT!', 'yes');
      const [asset] = await importFiles(videos.slice(0, 1), role, (_a, err) => err && failed(st)(err));
      if (!asset) return;
      if (st.id === 'director') {
        state.srcId = asset.id;
        toast(`Cue: “${asset.title}” is your recording. Pick a reference (or none) and create the blueprint.`, 'ok', 6000);
        state.go('reference');
        return;
      }
      state.refId = asset.id;
      try {
        const a = await runJob({ station: 'reference', type: 'analyze', label: `Measure ${asset.title}` }, (u) => analyzeAsset(asset, u));
        toast(`Lens: “${asset.title}” has ${a.shotCount} shots, average ${a.avgShotSec}s. It's your reference in the Reference Lab.`, 'ok', 8000, { label: 'Open Reference Lab', run: () => state.go('reference') });
      } catch (e) {
        failed(st)(e);
      }
      return;
    }

    if (st.id === 'script') {
      scene.react(st.id, 'I WILL LISTEN!', 'yes');
      const assets = await importFiles(media, 'source', (_a, err) => err && failed(st)(err));
      const model = await getMeta('asrModel', ASR_MODELS[0].id);
      const language = await getMeta('asrLanguage', null);
      for (const a of assets) {
        if (a.kind === 'video' && a.hasAudio === false) {
          refuse(st, 'NO SOUND!', `“${a.title}” has no sound track, so there's nothing to transcribe. It's in your library.`);
          continue;
        }
        try {
          const tr = await runJob({ station: 'script', type: 'transcribe', label: `Transcribe ${a.title}` }, async (u) => {
            const t = await transcribeAsset(a, { model, language }, (f, m) => u(f * 100, m));
            return { summary: `Transcribed ${t.wordCount} words`, result: t };
          });
          toast(`Quill transcribed “${a.title}”: ${tr?.result?.wordCount ?? 'all'} words.`, 'ok', 8000, { label: 'Make a blueprint', run: () => { state.srcId = a.id; state.go('reference'); } });
        } catch (e) {
          failed(st)(e);
        }
      }
      return;
    }

    // Scout and Splice: into the library as B-roll (audio becomes music).
    scene.react(st.id, media.length > 1 ? `${media.length} FILES!` : 'GOT IT!', 'yes');
    const assets = await importFiles(media, 'broll', (_a, err) => err && failed(st)(err));
    if (!assets.length) return;
    toast(`${st.bot} added ${assets.map((a) => `“${a.title}”`).join(', ')} to your library${assets.some((a) => a.role === 'music') ? ' (audio as music)' : ''}.`, 'ok', 8000, st.id === 'editor' ? null : { label: 'Open Footage', run: () => state.go('footage') });
    if (st.id === 'editor') {
      if (state.projectId) state.openProject(state.projectId, 'timeline');
      else toast('Open a project to put them on its timeline.', 'ok', 4000);
    }
  }



  const open = (st) => {
    if (st.route === 'project' && !state.projectId) state.go('projects');
    else if (st.id === 'director') state.openProject(state.projectId, 'blueprint');
    else if (st.id === 'editor') state.openProject(state.projectId, 'timeline');
    else state.go(st.route);
  };

  let review = await pendingReview();
  // "Make your first video": steps ticked off from your data, with the next one highlighted.
  async function paintGuide() {
    const card = await guideCard({ onChange: paintGuide });
    intro.replaceChildren(...(card ? [card] : []));
  }
  await paintGuide();

  async function paint() {
    const jobs = await listJobs(60);
    const states = {};
    for (const st of STATIONS) {
      const waiting = st.id === 'director' && review.count ? `${review.count} suggestion${review.count === 1 ? '' : 's'} to review` : false;
      states[st.id] = stationState(st.id, jobs, waiting);
    }
    scene.update(states);
    scene.setTrophies((await all('renders')).length);
    clearNode(roster);
    // Which bots are AI: five are specialists of the AI team (each its own Claude request)
    // when your key works; Scout and Reel are the app's own code. Said plainly.
    const keyOk = (await claudeKeyState()) === 'ok';
    crewNote.textContent = keyOk
      ? 'Five of the crew are the AI team: each is its own Claude specialist with one job. Scout and Reel are the app’s own code.'
      : 'With a Claude key (Settings), five of the crew become the AI team, each its own Claude specialist. Without one, they all run the app’s own rules.';
    for (const st of STATIONS) {
      const sState = states[st.id];
      const m = memberAt(st.id);
      const who = m ? `${m.name} · ${keyOk ? 'Claude AI' : 'app rules (no key)'}` : 'The app’s own code (no AI)';
      roster.append(h('li', { class: `roster-item is-${sState.state}` },
        h('button', { class: 'roster-btn', onclick: () => open(st), onmouseenter: () => scene.highlight(st.id), onmouseleave: () => scene.highlight(null), onfocus: () => scene.highlight(st.id), onblur: () => scene.highlight(null) },
          h('span', { class: 'lamp-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'roster-text' },
            h('strong', null, `${st.bot} · ${st.role}`),
            h('span', { class: `roster-who small${m && keyOk ? ' is-ai' : ''}`, dataset: { member: m?.id || '' } }, who),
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
      paintGuide();
    }, 250);
  });
  return () => {
    off();
    offMotion();
    clearTimeout(timer);
    scene.destroy();
  };
}
