// Export the video: make the MP4 right here in the browser, download it, and show it in the
// Exported card. Used by the editor's Export video button and by the Render Queue.
//
// Exporting again is quick: an edit that hasn't changed since the last export hands back that
// MP4 at once (it is kept in this browser, one per project), and an edit where only pictures,
// captions or graphics changed reuses the last sound mix (render-browser.js).

import { h, toast, download, progressBar, fmtBytes, slugify, dialog } from '../ui.js';
import { getTimeline, assetsMap, saveTimelineVersion, saveProject } from '../store.js';
import { get, put } from '../db.js';
import { runJob } from '../jobs.js';
import { renderInBrowser, browserRenderSupport, saveBrowserRender } from '../render-browser.js';
import { state } from '../state.js';
import { blackPicture, blackPictureNotice } from './convert-ui.js';
import { freshSoundtrack } from '../soundtrack-build.js';

/**
 * opts: { after() (called when an export finished or was reused), from: 'editor' | 'render' }
 * Returns { blob, filename, report, reused } or null when cancelled or impossible.
 */
export async function exportVideo(p, tl, amap, { after = () => {}, from = 'render' } = {}) {
  const used = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
  const black = [...used].map((id) => amap.get(id)).filter(blackPicture);
  if (black.length) {
    await dialog({ title: 'Convert first', body: blackPictureNotice(black, () => after(), { where: ' in this browser, so the render would be black too' }), buttons: [{ label: 'Close', value: null }], wide: true });
    return null;
  }
  const support = await browserRenderSupport();
  if (!support.ok) {
    toast(support.reason, 'error', 7000);
    return null;
  }
  const bar = progressBar(0);
  const msg = h('p', { class: 'muted small', id: 'export-msg' }, 'Starting');
  const ac = new AbortController();
  const cancel = h('button', { class: 'btn', onclick: () => ac.abort() }, 'Cancel');
  const host = h('dialog', { class: 'dlg', id: 'exporting' },
    h('div', { class: 'dlg-head' }, h('h2', null, `Exporting “${p.title}”`)),
    h('div', { class: 'dlg-body' }, bar, msg, h('p', { class: 'muted small' }, `Encoder: ${support.video.toUpperCase()}${support.audio ? ` + ${support.audio.toUpperCase()}` : ', no sound encoder on this device'}. Keep this tab open.`)),
    h('div', { class: 'dlg-foot' }, cancel));
  document.body.append(host);
  host.showModal();
  host.addEventListener('cancel', (e) => e.preventDefault());
  const t0 = Date.now();
  try {
    const res = await runJob({ station: 'render', type: 'browser-render', label: `Export ${p.title}`, projectId: p.id }, async (u) => {
      // The soundtrack follows the cut that is exported.
      if (await freshSoundtrack(p, { onProgress: (f, m) => (msg.textContent = m) })) {
        tl = await getTimeline(p.id);
        amap = await assetsMap();
      }
      const { version } = await saveTimelineVersion(p, tl, 'Exported');
      const filename = `${slugify(p.title)}-v${version.version}.mp4`;
      // Nothing changed since the last export: that MP4 is the answer.
      const last = p.lastExport;
      if (last?.hash === version.hash) {
        const rec = await get('blobs', last.blobId).catch(() => null);
        if (rec?.blob) return { blob: rec.blob, filename: last.filename, report: last.report, reused: true, summary: 'Nothing changed: the last export' };
      }
      const out = await renderInBrowser({ project: p, timeline: version.snapshot, assets: amap, settings: { timelineVersion: version, filename }, signal: ac.signal, onProgress: (f, m) => {
        bar.set(f * 100);
        msg.textContent = m;
        u(f * 100, m);
      } });
      await saveBrowserRender(p, out.report);
      // Keep this export (one per project) so exporting the same edit again is instant.
      try {
        const blobId = `export_${p.id}`;
        await put('blobs', { id: blobId, blob: out.blob });
        p.lastExport = { hash: version.hash, blobId, filename, report: out.report, at: Date.now() };
        await saveProject(p);
      } catch {
        // Out of space: the export still downloads; the next one just renders again.
      }
      return { ...out, filename, summary: `${out.report.verified ? 'Verified' : 'Unverified'} MP4, ${fmtBytes(out.blob.size)}` };
    });
    download(res.blob, res.filename);
    after();
    host.close();
    exportedCard(p, res, Date.now() - t0, from);
    return res;
  } catch (e) {
    toast(e.name === 'AbortError' ? 'Export cancelled' : e.message, e.name === 'AbortError' ? 'info' : 'error', 7000);
    return null;
  } finally {
    host.close();
    host.remove();
  }
}

// "Exported": the video to watch, what it is, and what to do next: share it, download it
// again, or go back to editing. Closes by itself when you go to another screen.
export function exportedCard(p, res, ms, from = 'render') {
  const o = res.report.output;
  const url = URL.createObjectURL(res.blob);
  const file = new File([res.blob], res.filename, { type: 'video/mp4' });
  const canShare = !!navigator.canShare?.({ files: [file] });
  const dlg = h('dialog', { class: 'dlg exported', id: 'exported' });
  const close = () => {
    if (!dlg.isConnected) return;
    dlg.close();
    dlg.remove();
    URL.revokeObjectURL(url);
    removeEventListener('hashchange', close);
  };
  const fact = (k, v) => h('div', null, h('dt', null, k), h('dd', { class: 'mono' }, v));
  dlg.append(
    h('div', { class: 'dlg-head' }, h('h2', null, 'Exported'), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, '×')),
    h('div', { class: 'dlg-body exported-body' },
      h('video', { src: url, controls: true, playsinline: true, preload: 'metadata', class: 'exported-video' }),
      h('div', null,
        h('p', { class: 'strong' }, res.filename),
        h('dl', { class: 'facts exported-facts' },
          fact('Length', `${o.durationSec.toFixed(1)} s`),
          fact('Size', `${o.width}×${o.height}`),
          fact('File', fmtBytes(o.size)),
          fact('Sound', o.audioCodec ? o.audioCodec.toUpperCase() : 'none'),
          fact('Took', res.reused ? 'instant' : `${(ms / 1000).toFixed(0)} s`)),
        res.reused ? h('p', { class: 'small ok-text', id: 'exported-reused' }, 'Nothing changed since your last export, so it was ready at once.') : null,
        h('p', { class: `small ${res.report.verified ? 'ok-text' : 'error-text'}` }, res.report.verified ? 'Checked: plays, the right length, size and sound.' : 'The check found a problem: see the render report.'),
        h('p', { class: 'small muted' }, 'It is in your downloads.'))),
    h('div', { class: 'dlg-foot' },
      canShare ? h('button', { class: 'btn', id: 'exported-share', onclick: async () => {
        try {
          await navigator.share({ files: [file], title: p.title });
        } catch (e) {
          if (e.name !== 'AbortError') toast(e.message, 'error');
        }
      } }, 'Share') : null,
      h('button', { class: 'btn', id: 'exported-download', onclick: () => download(res.blob, res.filename) }, 'Download again'),
      h('button', { class: 'btn', id: 'exported-edit', onclick: () => {
        close();
        if (from !== 'editor') state.openProject(p.id, 'timeline');
      } }, 'Back to editing'),
      h('button', { class: 'btn btn-primary', onclick: close }, 'Done')));
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  addEventListener('hashchange', close);
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
