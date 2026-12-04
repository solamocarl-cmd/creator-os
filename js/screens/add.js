// One friendly way to add files, used by drop-anywhere, the Studio guide and pickers:
// ask what the files are (with a sensible guess), import them, then offer the next step.

import { h, dialog, toast } from '../ui.js';
import { listAssets } from '../store.js';
import { state } from '../state.js';
import { importFiles } from './footage.js';

const ext = (f) => (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
export const isVideoFile = (f) => f.type.startsWith('video/') || ['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(ext(f));
export const isAudioFile = (f) => f.type.startsWith('audio/') || ['m4a', 'mp3', 'wav', 'aac', 'ogg', 'flac'].includes(ext(f));

const ROLE_CHOICES = [
  { role: 'source', label: 'My recording', note: 'The footage you filmed and want to edit.' },
  { role: 'broll', label: 'B-roll', note: 'Extra shots to cut away to.' },
  { role: 'reference', label: 'A reference', note: 'A video whose pacing you like. Only measured, never used in your edit.' },
  { role: 'music', label: 'Music', note: 'A soundtrack for your edit.' },
];

// Opens the system file picker. Resolves with the chosen files (empty if cancelled).
export function pickFiles({ accept = 'video/*,audio/*', multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, class: 'visually-hidden' });
    input.addEventListener('change', () => {
      resolve([...input.files]);
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

async function guessRole(media) {
  if (media.every(isAudioFile)) return 'music';
  const route = (location.hash || '#studio').slice(1).split(/[/?]/)[0];
  if (route === 'reference') return 'reference';
  const assets = await listAssets();
  return assets.some((a) => a.role === 'source') ? 'broll' : 'source';
}

// Asks what the files are. Resolves with a role, or null if cancelled.
export async function askRole(media) {
  const guess = await guessRole(media);
  const names = media.slice(0, 4).map((f) => f.name).join(', ') + (media.length > 4 ? ` and ${media.length - 4} more` : '');
  return dialog({
    title: media.length === 1 ? 'What is this file?' : `What are these ${media.length} files?`,
    body: h('div', { class: 'stack-sm' },
      h('p', { class: 'muted small mono add-names' }, names),
      h('ul', { class: 'role-notes' }, ROLE_CHOICES.map((c) => h('li', null, h('strong', null, c.label), ': ', c.note))),
      h('p', { class: 'muted small' }, 'Files stay in this browser. You can change this later with Edit in the Footage library.')),
    buttons: [
      { label: 'Cancel', value: null },
      ...ROLE_CHOICES.map((c) => ({ label: c.label, value: c.role, kind: c.role === guess ? 'primary' : '' })),
    ],
  });
}

// What to suggest after adding files in a role.
function nextStep(role, assets) {
  const a = assets[0];
  if (role === 'source') return { label: 'Make a blueprint', run: () => { state.srcId = a.id; state.go('reference'); } };
  if (role === 'reference') return { label: 'Measure it', run: () => { state.refId = a.id; state.go('reference'); } };
  return { label: 'Open Footage', run: () => state.go('footage') };
}

// Imports files in a role and shows what happened, with the next step.
export async function addFiles(files, role) {
  const media = files.filter((f) => isVideoFile(f) || isAudioFile(f));
  if (!media.length) {
    toast('Only video and audio files can be added. Render reports and backups go in Render.', 'error', 6000);
    return [];
  }
  if (!role) role = await askRole(media);
  if (!role) return [];
  toast(media.length === 1 ? `Adding “${media[0].name}”…` : `Adding ${media.length} files…`);
  const failed = [];
  const assets = await importFiles(media, role, (_a, err, f) => err && failed.push(`${f.name}: ${err.message}`));
  if (failed.length) toast(`Couldn't add ${failed.join('; ')}`, 'error', 8000);
  if (assets.length) {
    const what = assets.length === 1 ? `“${assets[0].title}”` : `${assets.length} files`;
    const as = { source: 'as your recording', reference: 'as a reference', broll: 'as B-roll', music: 'as music' }[assets[0].role] || '';
    toast(`Added ${what} ${as}.`, 'ok', 8000, nextStep(assets[0].role, assets));
  }
  return assets;
}
