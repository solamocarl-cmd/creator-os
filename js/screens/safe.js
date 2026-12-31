// "Safe and ready": what it takes to rely on the app anytime, anywhere, in one place.
// Files protected from automatic clearing, a full backup (videos included) that restores on
// any device, everything downloaded for offline use, and how much room is left.

import { h, toast, fmtAgo, fmtBytes, progressBar, dialog, download, chip } from '../ui.js';
import { getMeta, all } from '../store.js';
import { ASR_MODELS, asrModel, bigDevice } from '../ai-local.js';
import { makeFullBackup, restoreFullBackup, readBackupHeader, backupSummary, lastBackupAt, markBackedUp, backupDue, BACKUP_EXT } from '../backup.js';
import { protectStorage, storageStatus, offlineReady, prepareOffline } from '../safety.js';
import { runJob } from '../jobs.js';
import { APP_VERSION } from '../version.js';

/** The checks, for the panel and the Today card: [{ id, ok, title, text }]. */
export async function safetyChecks() {
  const st = await storageStatus();
  const last = lastBackupAt();
  const projects = (await all('projects')).filter((p) => !p.archived).length;
  const off = offlineReady();
  return [
    { id: 'protected', ok: st.persisted, title: st.persisted ? 'Your files are protected' : 'Your files are not protected yet', text: st.persisted ? 'The browser won’t clear your videos and projects to free up space.' : 'When the device runs low on space, the browser may clear them. Protect them, and install the app on your home screen.' },
    { id: 'backup', ok: !backupDue({ last, projects }), title: last ? `Backed up ${fmtAgo(last)}` : projects ? 'No full backup yet' : 'Nothing to back up yet', text: 'One file with every project and video. Keep it on Google Drive, a computer or a USB drive, and restore it on any phone or computer.' },
    { id: 'offline', ok: !!off, title: off ? `Ready for offline (${fmtAgo(off.at)})` : 'Not ready for offline yet', text: off ? 'Transcription, converting, animations, captions, music and renders all work with no connection.' : 'Editing works offline already. Download the speech model, the converter and the animations once, so everything does.' },
    { id: 'storage', ok: !st.low, title: st.free == null ? 'Storage' : `${fmtBytes(st.free)} free`, text: st.free == null ? 'This browser doesn’t say how much room is left.' : `${fmtBytes(st.usage)} used of ${fmtBytes(st.quota)}.${st.full ? ' Almost full: back up, then remove footage you no longer need.' : st.low ? ' Getting low: back up and clear old footage soon.' : ''}` },
  ];
}

export async function safetyPanel(rerender = () => {}) {
  const list = h('div', { class: 'safe-list' });
  const status = h('p', { class: 'small muted', id: 'safe-status', 'aria-live': 'polite' });
  const bar = h('div', { class: 'safe-progress', hidden: true });
  const restoreInput = h('input', { type: 'file', id: 'restore-file', accept: `${BACKUP_EXT},application/octet-stream`, class: 'visually-hidden' });
  const busy = (on) => {
    for (const b of list.querySelectorAll('button, label.btn')) b.toggleAttribute('disabled', on);
  };
  const progress = (f, m) => {
    bar.hidden = false;
    bar.replaceChildren(progressBar(Math.round(f * 100)));
    if (m) status.textContent = m;
  };

  const actions = {
    protected: () => h('button', { class: 'btn btn-small', id: 'safe-protect', onclick: async () => {
      const ok = await protectStorage();
      toast(ok ? 'Protected: the browser will keep your files.' : 'The browser said not yet. Install the app (Add to Home screen), use it for a day or two, then try again. Keep a backup meanwhile.', ok ? 'ok' : 'error', 7000);
      paint();
    } }, 'Protect my files'),
    backup: () => h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-small btn-primary', id: 'safe-backup', onclick: async () => {
        busy(true);
        try {
          const out = await runJob({ station: 'scout', type: 'backup', label: 'Full backup' }, async () => {
            const b = await makeFullBackup({ appVersion: APP_VERSION });
            return { ...b, summary: `Backup of ${b.summary.projects} project${b.summary.projects === 1 ? '' : 's'} and ${b.summary.videos} file${b.summary.videos === 1 ? '' : 's'} (${fmtBytes(b.blob.size)})` };
          });
          download(out.blob, out.filename);
          markBackedUp();
          status.textContent = `${out.summary}: saved as ${out.filename}. Move it somewhere safe: Google Drive, a computer or a USB drive.`;
        } catch (e) {
          toast(`Backup failed: ${e.message}`, 'error', 7000);
        } finally {
          busy(false);
          paint();
        }
      } }, 'Back up everything'),
      h('label', { class: 'btn btn-small', for: 'restore-file' }, 'Restore a backup'), restoreInput),
    offline: () => h('button', { class: 'btn btn-small', id: 'safe-offline', onclick: async () => {
      busy(true);
      try {
        const model = await asrModel();
        await runJob({ station: 'script', type: 'offline', label: 'Get ready for offline' }, (u) => prepareOffline({ model, appVersion: APP_VERSION, onProgress: (f, m) => {
          progress(f, m);
          u(f * 100, m);
        } }));
        toast('Ready for offline: everything works with no connection now.', 'ok', 5000);
      } catch (e) {
        toast(`Couldn't finish: ${e.message}`, 'error', 7000);
      } finally {
        bar.hidden = true;
        busy(false);
        paint();
      }
    } }, off() ? 'Download again' : `Get ready for offline (about ${bigDevice() ? '1.6 GB' : '800 MB'}, once)`),
  };
  const off = () => offlineReady();

  restoreInput.addEventListener('change', async () => {
    const file = restoreInput.files[0];
    restoreInput.value = '';
    if (!file) return;
    let info;
    try {
      info = backupSummary((await readBackupHeader(file)).header);
    } catch (e) {
      toast(e.message, 'error', 7000);
      return;
    }
    const here = (await all('projects')).filter((p) => !p.archived).length;
    const mode = await dialog({
      title: 'Restore this backup?',
      body: h('div', null,
        h('p', null, `Made ${fmtAgo(info.exportedAt)}: ${info.projects} project${info.projects === 1 ? '' : 's'} and ${info.videos} file${info.videos === 1 ? '' : 's'} (${fmtBytes(info.bytes)}).`),
        h('p', { class: 'small muted' }, here ? `This browser has ${here} project${here === 1 ? '' : 's'} now. “Add to what’s here” keeps them; “Replace” makes this browser exactly like the backup.` : 'This browser is empty, so nothing is lost either way.')),
      buttons: [{ label: 'Cancel', value: null }, ...(here ? [{ label: 'Replace everything', value: 'replace', kind: 'danger' }] : []), { label: here ? 'Add to what’s here' : 'Restore', value: 'add', kind: 'primary' }],
    });
    if (!mode) return;
    busy(true);
    try {
      const res = await runJob({ station: 'scout', type: 'restore', label: 'Restore backup' }, (u) => restoreFullBackup(file, { replace: mode === 'replace', onProgress: (f) => {
        progress(f, `Restoring videos ${Math.round(f * 100)}%`);
        u(f * 100);
      } }));
      toast(`Restored ${res.projects} project${res.projects === 1 ? '' : 's'} and ${res.videos} file${res.videos === 1 ? '' : 's'}.`, 'ok', 6000);
      rerender();
    } catch (e) {
      toast(`Restore failed: ${e.message}`, 'error', 8000);
    } finally {
      bar.hidden = true;
      busy(false);
      paint();
    }
  });

  async function paint() {
    const checks = await safetyChecks();
    list.replaceChildren(...checks.map((c) => h('div', { class: `safe-row${c.ok ? ' ok' : ''}`, dataset: { check: c.id } },
      h('span', { class: 'safe-mark', 'aria-hidden': 'true' }, c.ok ? '✓' : '!'),
      h('div', { class: 'safe-text' },
        h('h3', { class: 'small strong' }, c.title, ' ', chip(c.ok ? 'OK' : 'To do', c.ok ? 'done' : 'waiting')),
        h('p', { class: 'small muted' }, c.text),
        c.id === 'protected' && c.ok ? null : actions[c.id]?.() || null))));
  }
  await paint();

  return h('section', { class: 'panel', id: 'settings-safe' },
    h('h2', { class: 'panel-title' }, 'Safe and ready'),
    h('p', { class: 'muted small' }, 'Everything you need to rely on the app anytime, anywhere. Your work saves itself as you go; these keep it safe if a phone is lost or cleared, and working with no connection.'),
    list, bar, status);
}

/** A short card for Today when something needs doing (null when all is well). */
export async function safetyCard() {
  const todo = (await safetyChecks()).filter((c) => !c.ok);
  const projects = (await all('projects')).length;
  if (!todo.length || !projects) return null;
  return h('section', { class: 'panel safe-card', id: 'today-safe' },
    h('h2', { class: 'panel-title' }, 'Keep your work safe'),
    h('ul', { class: 'small' }, todo.map((c) => h('li', null, h('strong', null, c.title), '. ', c.text))),
    h('a', { class: 'btn btn-small', href: '#settings', onclick: () => setTimeout(() => document.getElementById('settings-safe')?.scrollIntoView({ block: 'start' }), 300) }, 'Fix it in Settings'));
}
