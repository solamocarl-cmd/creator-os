// Settings: Claude (your API key), on-device AI models, and cloud sync with your own
// Supabase project. Keys and sign-in sessions stay in this browser's secrets store.

import { h, field, select, toast, fmtAgo, progressBar, dialog } from '../ui.js';
import { getMeta, setMeta, all } from '../store.js';
import { CLAUDE_MODELS, hasClaudeKey, claudeKeyState, setClaudeKey, testClaudeKey } from '../ai-claude.js';
import { TEAM, DEFAULT_ABOUT } from '../team.js';
import { ASR_MODELS, asrModel } from '../ai-local.js';
import { motionChoice, setMotion, deviceReducesMotion } from '../motion.js';
import { safetyPanel } from './safe.js';
import { cloudConfig, setCloudConfig, cloudUser, sendSignInCode, verifySignInCode, signOut, runSync, describeCounts, syncStatus } from '../cloud.js';

const LANGUAGES = [
  ['', 'Detect automatically (English, Tagalog, Taglish…)'], ['tagalog', 'Tagalog / Taglish'], ['english', 'English only'], ['spanish', 'Spanish'], ['portuguese', 'Portuguese'], ['french', 'French'],
  ['german', 'German'], ['italian', 'Italian'], ['dutch', 'Dutch'], ['japanese', 'Japanese'], ['korean', 'Korean'], ['chinese', 'Chinese'],
  ['hindi', 'Hindi'], ['arabic', 'Arabic'], ['russian', 'Russian'], ['turkish', 'Turkish'], ['polish', 'Polish'],
];

export async function renderSettings(view, { rerender }) {
  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'This browser'), h('h1', null, 'Settings')),
      h('p', { class: 'muted page-sub' }, 'API keys and sign-in sessions are kept in this browser only. They are never included in backups, exports or sync.')),
    await safetyPanel(rerender),
    displayPanel(),
    await claudePanel(rerender),
    await localAiPanel(),
    await cloudPanel(rerender),
  );
}

function displayPanel() {
  const choice = select([
    ['auto', `Follow my device${deviceReducesMotion() ? ' (currently off)' : ' (currently on)'}`],
    ['on', 'On'],
    ['off', 'Off'],
  ], motionChoice(), { id: 'motion-setting' });
  choice.onchange = () => {
    setMotion(choice.value);
    toast(choice.value === 'off' ? 'Animations off' : choice.value === 'on' ? 'Animations on' : 'Animations follow your device');
  };
  return h('section', { class: 'panel', id: 'settings-display' },
    h('h2', { class: 'panel-title' }, 'Display'),
    field('Animations', choice, 'The studio crew, sparkles and screen transitions. "Follow my device" turns them off when your phone or computer is set to reduce motion. Saved in this browser.'));
}

async function claudePanel(rerender) {
  const keyState = await claudeKeyState();
  const has = keyState !== 'none';
  const key = h('input', { type: 'password', id: 'claude-key', autocomplete: 'off', spellcheck: false, placeholder: has ? 'Key saved. Paste a new one to replace it.' : 'sk-ant-…' });
  const model = select(CLAUDE_MODELS, await getMeta('claudeModel', CLAUDE_MODELS[0][0]), { id: 'claude-model' });
  model.onchange = async () => {
    await setMeta('claudeModel', model.value);
    toast('Model saved');
  };
  const status = h('p', { class: `small${keyState === 'refused' ? ' warn-text' : ''}`, id: 'claude-status' }, keyState === 'refused'
    ? 'Anthropic refused this key last time, so the app is editing on its own (everything still works). Paste a new key from platform.claude.com → API keys, or tap Test once you have fixed it there.'
    : has ? '● Key saved in this browser.' : 'No key. Optional: everything works without one. With a key, the AI team below works on every video.');
  return h('section', { class: 'panel', id: 'settings-claude' },
    h('h2', { class: 'panel-title' }, 'Claude'),
    h('p', { class: 'muted small' }, 'Claude reads what this app measured (shots, pauses, loudness, sample frames, transcripts) to explain references and to choose hooks and cuts. Requests go straight from this browser to Anthropic with your key and are billed to your Anthropic account. Get a key at platform.claude.com (API keys). A Claude Pro or Max subscription doesn’t include one.'),
    h('div', { class: 'form' },
      field('Anthropic API key', key),
      field('Model', model, 'Opus gives the best results. Sonnet and Haiku cost less.'),
      status,
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-primary', id: 'claude-save', onclick: async () => {
          if (!key.value.trim()) return toast('Paste a key first.', 'error');
          const k = key.value.trim();
          if (/^sk-ant-oat/.test(k)) toast('That is a Claude sign-in token, not an API key, so Anthropic will refuse it. Make an API key at platform.claude.com → API keys (it starts with sk-ant-api).', 'error', 9000);
          else if (/\s/.test(k)) toast('The key has a space or line break in it: paste it again in one piece.', 'error', 7000);
          else if (!/^sk-ant-/.test(k)) toast("That doesn't look like an Anthropic key, but it was saved. Use Test to check it.", 'error', 5000);
          await setClaudeKey(key.value);
          key.value = '';
          toast('Key saved in this browser');
          rerender();
        } }, 'Save key'),
        h('button', { class: 'btn', id: 'claude-test', disabled: !has, onclick: async (e) => {
          e.target.disabled = true;
          status.textContent = 'Checking…';
          try {
            const name = await testClaudeKey();
            status.textContent = `● Key works with ${name}.`;
            status.classList.remove('warn-text');
          } catch (err) {
            status.textContent = err.keyRefused
              ? 'Anthropic says this key is not valid: it was deleted, a character is missing, or it is not an API key. Make a new key at platform.claude.com → API keys, paste the whole key above, press Save key, then Test.'
              : err.message;
            status.classList.add('warn-text');
          } finally {
            e.target.disabled = false;
          }
        } }, 'Test'),
        has ? h('button', { class: 'btn btn-danger', onclick: async () => {
          await setClaudeKey('');
          toast('Key removed from this browser');
          rerender();
        } }, 'Remove key') : null)),
    await teamPanel(keyState));
}

// The AI team: who does what, what your videos are about, and what it costs.
async function teamPanel(keyState) {
  const about = h('textarea', { id: 'team-about', rows: 2, maxlength: 400 }, (await getMeta('creatorAbout', DEFAULT_ABOUT)) || DEFAULT_ABOUT);
  about.addEventListener('change', async () => {
    await setMeta('creatorAbout', about.value.trim() || DEFAULT_ABOUT);
    toast('Saved: the AI team will edit for this');
  });
  const on = keyState === 'ok';
  return h('div', { class: 'team-panel', id: 'settings-team' },
    h('h3', { class: 'panel-sub' }, `The AI team ${on ? '· on' : '· off (needs a working key)'}`),
    h('p', { class: 'muted small' }, 'Five specialists, each its own Claude request with one job, work on every video you make. Without a key the app’s own rules edit instead, and the videos look more alike.'),
    h('ul', { class: 'team-list small' }, ...TEAM.map((m) => h('li', { dataset: { member: m.id } }, h('strong', null, m.name), ` — ${m.job}`))),
    field('What your videos are about', about, 'The team edits for this: your niche, your audience, the languages you speak.'),
    h('p', { class: 'muted small' }, 'Cost: a video uses about six requests (the four specialists, plus headlines and the post caption; the reference watcher once when you copy a video), billed to your Anthropic account. Haiku costs least; Opus gives the best results.'));
}

async function localAiPanel() {
  const asr = select(ASR_MODELS.map((m) => [m.id, m.label]), await asrModel(), { id: 'asr-model' });
  const lang = select(LANGUAGES, (await getMeta('asrLanguage', null)) || '', { id: 'asr-language' });
  asr.onchange = async () => {
    await setMeta('asrModel', asr.value);
    toast('Transcription model saved');
  };
  lang.onchange = async () => {
    await setMeta('asrLanguage', lang.value || null);
    toast('Language saved');
  };
  const cacheInfo = h('p', { class: 'muted small' });
  const showCache = async () => {
    if (!('caches' in window)) return;
    const c = await caches.open('transformers-cache');
    const n = (await c.keys()).length;
    cacheInfo.textContent = n ? `${n} model files are stored in this browser.` : 'No models downloaded yet. They download the first time you transcribe or index footage.';
  };
  showCache().catch(() => {});
  return h('section', { class: 'panel', id: 'settings-local-ai' },
    h('h2', { class: 'panel-title' }, 'On-device AI'),
    h('p', { class: 'muted small' }, 'Transcription (Whisper) and visual footage search (CLIP) run inside this browser. Your video never leaves the device. Each model downloads once and then works offline: on a computer the speech model is the large one, about 1.1 GB (the most accurate for English, Tagalog and Taglish; on a 4-core computer it takes about 3 s for each second of video, so a 10-minute video about half an hour); on a phone, or if it runs out of memory, the small one (about 250 MB, about 4× faster, more words wrong). Every word is then lined up with your voice so captions light up as you say it (the word-timing model, about 320 MB). Footage search is about 150 MB.'),
    h('div', { class: 'form' },
      h('div', { class: 'row-2' }, field('Transcription model', asr), field('Spoken language', lang, 'Automatic and Tagalog / Taglish keep English words in English when you mix them. “English only” writes everything in English, so pick it only if you never speak Tagalog.')),
      cacheInfo,
      autoConvertField(),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: async () => {
          await caches.delete('transformers-cache');
          toast('Downloaded models removed. They download again when needed.');
          showCache().catch(() => {});
        } }, 'Remove downloaded models'))));
}

// Videos with sound but a black picture (HEVC in most browsers) convert in the background.
function autoConvertField() {
  const box = h('input', { type: 'checkbox', id: 'auto-convert' });
  getMeta('autoConvert', true).then((v) => (box.checked = v !== false));
  box.onchange = async () => {
    await setMeta('autoConvert', box.checked);
    toast(box.checked ? 'Videos that show a black picture convert on their own' : 'Videos convert only when you press “Convert”');
  };
  const speed = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated
    ? 'This browser converts with every processor core.'
    : 'This browser converts with one processor core, so it takes about as long as the video.';
  return h('div', null,
    h('label', { class: 'check' }, box, ' Convert videos that show a black picture automatically'),
    h('p', { class: 'muted small' }, `Phone videos in HEVC play their sound but show a black picture in many browsers. They are converted to H.264 on this device, in the background. ${speed}`));
}

async function cloudPanel(rerender) {
  const cfg = await cloudConfig();
  const panel = h('section', { class: 'panel', id: 'settings-cloud' }, h('h2', { class: 'panel-title' }, 'Cloud sync'));
  if (!cfg) {
    const url = h('input', { type: 'url', id: 'sb-url', placeholder: 'https://abcd1234.supabase.co', autocomplete: 'off' });
    const key = h('input', { type: 'text', id: 'sb-key', placeholder: 'sb_publishable_… or eyJ…', autocomplete: 'off', spellcheck: false });
    panel.append(
      h('p', { class: 'muted small' }, 'Keep projects, timelines, transcripts and media in your own Supabase project, and open them on your other devices. The free plan is enough to start. You own the data; this app has no server of its own.'),
      h('ol', { class: 'steps small' },
        h('li', null, 'Create a project at supabase.com.'),
        h('li', null, 'Open the SQL editor, paste the contents of supabase/schema.sql from this app, and run it. It creates one table and one private storage bucket, both locked to the signed-in owner.'),
        h('li', null, `In Authentication → URL Configuration, set Site URL to ${location.origin + location.pathname}.`),
        h('li', null, 'Copy the Project URL and the publishable (anon) key from Project Settings, and paste them here. Never paste the secret (service_role) key.')),
      h('div', { class: 'form' },
        field('Project URL', url),
        field('Publishable (anon) key', key),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', id: 'sb-connect', onclick: async () => {
          try {
            await setCloudConfig({ url: url.value, anonKey: key.value });
            toast('Project connected. Now sign in.');
            rerender();
          } catch (e) {
            toast(e.message, 'error', 6000);
          }
        } }, 'Connect'))));
    return panel;
  }

  let user = null;
  try {
    user = await cloudUser();
  } catch (e) {
    panel.append(h('p', { class: 'error-text small' }, `Couldn't reach ${cfg.url}: ${e.message}`));
  }
  const disconnect = h('button', { class: 'btn btn-danger', onclick: async () => {
    const ok = await dialog({ title: 'Disconnect this project?', body: h('p', null, 'This browser signs out and forgets the project URL. Nothing is deleted here or in the cloud.'), buttons: [{ label: 'Cancel', value: false }, { label: 'Disconnect', value: true, kind: 'danger' }] });
    if (!ok) return;
    await setCloudConfig(null);
    rerender();
  } }, 'Disconnect project');

  if (!user) {
    const email = h('input', { type: 'email', id: 'sb-email', autocomplete: 'email', placeholder: 'you@example.com' });
    const code = h('input', { type: 'text', id: 'sb-code', inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '6-digit code' });
    const codeRow = h('div', { class: 'form', hidden: true },
      field('Code from the email', code, 'Or click the link in the email on this device.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', id: 'sb-verify', onclick: async () => {
        try {
          await verifySignInCode(email.value, code.value);
          toast('Signed in');
          rerender();
        } catch (e) {
          toast(e.message, 'error', 6000);
        }
      } }, 'Sign in')));
    panel.append(
      h('p', { class: 'muted small' }, `Connected to ${new URL(cfg.url).hostname}. Sign in with your email: no password needed.`),
      h('div', { class: 'form' },
        field('Email', email),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-primary', id: 'sb-send', onclick: async (e) => {
            if (!/.+@.+\..+/.test(email.value)) return toast('Enter your email address.', 'error');
            e.target.disabled = true;
            try {
              await sendSignInCode(email.value);
              codeRow.hidden = false;
              code.focus();
              toast('Check your email');
            } catch (err) {
              toast(err.message, 'error', 6000);
            } finally {
              e.target.disabled = false;
            }
          } }, 'Email me a sign-in code'),
          disconnect)),
      codeRow);
    return panel;
  }

  const st = await syncStatus();
  const counts = await getMeta('lastSyncCounts', null);
  const media = select([['both', 'Upload and download media files'], ['upload', 'Upload only (save space on this device)'], ['none', 'Records only, no media files']], await getMeta('syncMedia', 'both'), { id: 'sync-media' });
  media.onchange = () => setMeta('syncMedia', media.value);
  const onOpen = h('input', { type: 'checkbox', id: 'sync-on-open', checked: await getMeta('syncOnOpen', true) });
  onOpen.onchange = () => setMeta('syncOnOpen', onOpen.checked);
  const bar = progressBar(0);
  bar.hidden = true;
  const msg = h('p', { class: 'small', id: 'sync-status' }, st.lastSync && st.userId === user.id ? `Last synced ${fmtAgo(st.lastSync)}. ${counts ? `${describeCounts(counts)}.` : ''}` : 'Not synced from this browser yet.');
  const sizes = (await all('assets')).filter((a) => a.blobId).reduce((s, a) => s + (a.size || 0), 0);
  panel.append(
    h('p', { class: 'small' }, '● Signed in as ', h('strong', null, user.email || user.id), ` on ${new URL(cfg.url).hostname}.`),
    h('p', { class: 'muted small' }, `Edits made on two devices before syncing: the one synced last wins, per item. Media on this device: about ${Math.round(sizes / 1e6)} MB. Check your Supabase plan's storage and upload size limits for large files.`),
    h('div', { class: 'form' },
      field('Media files', media),
      h('label', { class: 'check' }, onOpen, ' Sync when the app opens'),
      msg,
      bar,
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-primary', id: 'sync-now', onclick: async (e) => {
          e.target.disabled = true;
          bar.hidden = false;
          try {
            const c = await runSync({ onProgress: (f, m) => {
              bar.set(f * 100);
              msg.textContent = m;
            } });
            msg.textContent = `Synced just now. ${describeCounts(c)}.`;
            toast('Sync complete');
          } catch (err) {
            msg.textContent = err.message;
            toast(err.message, 'error', 6000);
          } finally {
            e.target.disabled = false;
            bar.hidden = true;
          }
        } }, 'Sync now'),
        h('button', { class: 'btn', onclick: async () => {
          await signOut();
          toast('Signed out. Your library stays in this browser.');
          rerender();
        } }, 'Sign out'),
        disconnect)));
  return panel;
}
