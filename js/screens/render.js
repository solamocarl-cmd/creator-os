import { h, chip, toast, download, emptyState, progressBar, fmtAgo, fmtBytes, slugify, dialog } from '../ui.js';
import {
  listProjects, getTimeline, assetsMap, saveTimelineVersion, listTimelineVersions, buildPackageJson, shotListCsv,
  exportBackup, importBackup, importRenderReport, byIndex, get,
} from '../store.js';
import { checkTimeline, timelineDuration } from '../timeline.js';
import { formatTimecode } from '../time.js';
import { makeZip, ZIP_LIMIT } from '../zip.js';
import { runJob } from '../jobs.js';
import { renderInBrowser, browserRenderSupport, saveBrowserRender } from '../render-browser.js';
import { state } from '../state.js';
import { blackPicture, blackPictureNotice } from './convert-ui.js';
import { freshSoundtrack } from '../soundtrack-build.js';
import { bakeOverlays } from '../overlay-bake.js';

const WORKER_README = (pkgName) => `Creator OS render package
=========================

project.json   Timeline version, project settings and media list
shotlist.csv   The same edit as a spreadsheet
media/         Original files (when exported with media)
overlay/       Captions, cards and emoji as the app draws them (laid over the video)

Render to MP4 with the Creator OS worker (Node.js 18+ and FFmpeg required):

  node worker/render.mjs ${pkgName}

The worker never modifies files in media/. It writes the MP4 and a
.report.json to ${pkgName}/renders/. Import the report in the app's
Render Queue to attach the QA results to the project.

If this package was exported without media, copy the originals into
${pkgName}/media/ or pass --media <folder>.
`;

async function prepare(project) {
  const tl = await getTimeline(project.id);
  const amap = await assetsMap();
  const issues = checkTimeline(tl, project, amap);
  return { tl, amap, issues, errors: issues.filter((i) => i.severity === 'error') };
}

export async function exportPackage(project, { includeMedia }, onProgress = () => {}) {
  // The soundtrack follows the cut that is exported.
  await freshSoundtrack(project);
  const { tl, amap, errors } = await prepare(project);
  if (errors.length) throw new Error(`Fix ${errors.length} timeline problem${errors.length === 1 ? '' : 's'} first. Open the project's QA tab to see them.`);
  const { version } = await saveTimelineVersion(project, tl, 'Exported for render');
  const pkg = buildPackageJson(project, version, amap);
  const name = `${slugify(project.title)}-v${version.version}`;
  // The animated captions, cards and emoji, drawn here exactly as the app draws them, for
  // the worker to lay over the video.
  const baked = await bakeOverlays(version.snapshot, project, { onProgress: (f) => onProgress(f * 0.2) });
  if (baked) {
    pkg.overlay = { list: 'overlay/overlay.ffconcat', pictures: baked.pictures, width: project.width, height: project.height, note: 'Captions, cards and emoji drawn by the app; the worker lays them over the video.' };
  }
  const entries = [
    { name: `${name}/project.json`, data: JSON.stringify(pkg, null, 2) },
    { name: `${name}/shotlist.csv`, data: shotListCsv(project, version.timeline, amap) },
    { name: `${name}/README.txt`, data: WORKER_README(name) },
  ];
  if (baked) {
    entries.push({ name: `${name}/overlay/overlay.ffconcat`, data: baked.list });
    for (const e of baked.entries) entries.push({ name: `${name}/overlay/${e.name}`, data: e.data });
  }
  if (includeMedia) {
    let size = 0;
    for (const a of pkg.assets) {
      const asset = amap.get(a.id);
      const rec = await get('blobs', asset.blobId);
      if (!rec) throw new Error(`The file for “${asset.title}” isn't stored in this browser. Re-import it or export without media.`);
      size += rec.blob.size;
      entries.push({ name: `${name}/${a.mediaPath}`, data: rec.blob });
    }
    if (size > ZIP_LIMIT) throw new Error(`The media adds up to ${fmtBytes(size)}, over the 4 GB package limit. Export without media and copy the originals.`);
  }
  const zip = await makeZip(entries, (f) => onProgress(0.2 + f * 0.8));
  return { zip, filename: `${name}.zip`, version, pkg };
}

export async function renderRenderQueue(view, { rerender }) {
  const reportInput = h('input', { type: 'file', accept: 'application/json,.json', id: 'report-file', class: 'visually-hidden' });
  const backupInput = h('input', { type: 'file', accept: 'application/json,.json', id: 'backup-file', class: 'visually-hidden' });
  const list = h('div', { class: 'stack' });

  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'Output'), h('h1', null, 'Render Queue')),
      h('div', { class: 'head-actions' }, h('label', { class: 'btn', for: 'report-file' }, 'Import render report'), reportInput)),
    h('section', { class: 'panel how' },
      h('h2', { class: 'panel-title' }, 'How rendering works'),
      h('ol', { class: 'steps-inline' },
        h('li', null, 'Render here, or export a package. Both freeze the timeline as a saved version first.'),
        h('li', null, 'Unzip it on a computer with FFmpeg and run ', h('code', null, 'node worker/render.mjs <folder>'), '. The worker conforms frame rates, renders an MP4, sets loudness to −14 LUFS, and checks the result.'),
        h('li', null, 'Import the ', h('code', null, '.report.json'), ' here to attach the QA results to the project.')),
      h('p', { class: 'muted small' }, 'On a phone or without FFmpeg? “Render MP4 here” does the same job in this browser with your device’s video encoder: full resolution, loudness set to −14 LUFS, and the result checked. It is usually faster than real time.')),
    list,
    h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, 'Workspace backup'),
      h('p', { class: 'muted small' }, 'Projects, timelines, blueprints, Editing DNA and history as one small JSON file, without videos. For a backup with every video in it, use ', h('a', { href: '#settings' }, 'Settings → Safe and ready'), '.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: async () => {
          const data = await exportBackup();
          download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `creator-os-backup-${new Date().toISOString().slice(0, 10)}.json`);
        } }, 'Download backup'),
        h('label', { class: 'btn', for: 'backup-file' }, 'Restore from backup'), backupInput)),
  );

  reportInput.addEventListener('change', async () => {
    const f = reportInput.files[0];
    reportInput.value = '';
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const { project } = await runJob({ station: 'qa', type: 'import-report', label: `Import report ${f.name}` }, async () => {
        const res = await importRenderReport(json);
        const n = (json.qa?.warnings || []).filter((w) => w.severity !== 'info').length;
        return { ...res, summary: `${json.verified ? 'Verified' : 'Not verified'} render, ${n} QA warning${n === 1 ? '' : 's'}` };
      });
      toast(`Report attached to “${project.title}”`);
      rerender();
    } catch (e) {
      toast(e instanceof SyntaxError ? 'That file isn’t valid JSON.' : e.message, 'error', 6000);
    }
  });

  backupInput.addEventListener('change', async () => {
    const f = backupInput.files[0];
    backupInput.value = '';
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const mode = await dialog({
        title: 'Restore backup',
        body: h('p', null, 'Merge keeps what is here and adds or updates records from the backup. Replace clears projects, DNA and history first. Stored video files are never deleted.'),
        buttons: [{ label: 'Cancel', value: null }, { label: 'Replace', value: 'replace', kind: 'danger' }, { label: 'Merge', value: 'merge', kind: 'primary' }],
      });
      if (!mode) return;
      const n = await importBackup(json, { replace: mode === 'replace' });
      toast(`Restored ${n} records`);
      rerender();
    } catch (e) {
      toast(e instanceof SyntaxError ? 'That file isn’t valid JSON.' : e.message, 'error', 6000);
    }
  });

  const projects = await listProjects({ includeArchived: false });
  if (!projects.length) {
    list.append(emptyState('Nothing to render yet', 'Create a project and assemble a timeline first.', h('a', { class: 'btn btn-primary', href: '#projects' }, 'Go to projects')));
    return;
  }
  for (const p of projects) list.append(await projectRow(p));

  async function projectRow(p) {
    const { tl, amap, issues, errors } = await prepare(p);
    const versions = await listTimelineVersions(p.id);
    const renders = (await byIndex('renders', 'projectId', p.id)).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    const dur = timelineDuration(tl);
    const used = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
    const mediaSize = [...used].reduce((s, id) => s + (amap.get(id)?.size || 0), 0);
    const status = h('div', { class: 'row-status' });
    const bar = progressBar(0);
    bar.hidden = true;
    const latest = renders[0]?.report;
    const disabled = !dur || errors.length > 0;

    const exportBtn = (includeMedia, label) => h('button', { class: `btn btn-small ${includeMedia ? 'btn-primary' : ''}`, disabled, onclick: async (e) => {
      e.target.disabled = true;
      bar.hidden = false;
      bar.set(0);
      try {
        const res = await runJob({ station: 'render', type: 'package', label: `Package ${p.title}`, projectId: p.id }, async (u) => {
          const out = await exportPackage(p, { includeMedia }, (f) => {
            bar.set(f * 100);
            u(f * 100, 'Writing package');
          });
          return { ...out, summary: `Package for timeline v${out.version.version}` };
        });
        download(res.zip, res.filename);
        toast(`Downloaded ${res.filename}`);
      } catch (err) {
        toast(err.message, 'error', 6000);
      } finally {
        e.target.disabled = false;
        bar.hidden = true;
      }
    } }, label);

    return h('section', { class: 'panel render-row' },
      h('div', { class: 'panel-head' },
        h('div', null, h('h2', { class: 'panel-title' }, p.title),
          h('p', { class: 'muted small mono' }, `${formatTimecode(dur, p.rate)} · ${p.width}×${p.height} · ${versions[0] ? `latest version v${versions[0].version}` : 'no saved version'} · media ${fmtBytes(mediaSize)}`)),
        h('div', { class: 'chips' },
          errors.length ? chip(`${errors.length} to fix`, 'error') : dur ? chip('Ready to export', 'done') : chip('Empty timeline', 'idle'),
          latest ? chip(latest.verified ? `Rendered v${latest.timelineVersion}` : 'Render not verified', latest.verified ? 'done' : 'error') : null)),
      blackPictureNotice([...used].map((id) => amap.get(id)), () => rerender(), { where: ' in this project' }),
      errors.length ? h('p', { class: 'error-text small' }, errors[0].message, errors.length > 1 ? ` (+${errors.length - 1} more)` : '', ' ', h('button', { class: 'link', onclick: () => state.openProject(p.id, 'qa') }, 'Open QA')) : null,
      !errors.length && issues.length ? h('p', { class: 'muted small' }, `${issues.length} warning${issues.length === 1 ? '' : 's'} or note${issues.length === 1 ? '' : 's'} in QA.`) : null,
      h('div', { class: 'actions' },
        exportBtn(true, 'Export package with media'),
        exportBtn(false, 'Export without media'),
        h('button', { class: 'btn btn-small', disabled: !dur, onclick: () => download(new Blob([shotListCsv(p, tl, amap)], { type: 'text/csv' }), `${slugify(p.title)}-shotlist.csv`) }, 'Shot list CSV'),
        h('button', { class: 'btn btn-small btn-primary', disabled, onclick: () => renderHere(p, tl, amap) }, 'Render MP4 here')),
      bar,
      status,
      latest ? h('details', null, h('summary', null, `Latest render report · ${fmtAgo(renders[0].importedAt)}`),
        h('p', { class: 'mono small' }, `${latest.output.file} · ${fmtBytes(latest.output.size)} · ${latest.qa?.loudness?.integrated ?? '?'} LUFS · true peak ${latest.qa?.loudness?.truePeak ?? '?'} dBFS`),
        h('ul', { class: 'issues' }, (latest.qa?.warnings || []).map((w) => h('li', { class: `issue is-${w.severity}` }, chip(w.severity, w.severity === 'error' ? 'error' : w.severity === 'warning' ? 'waiting' : 'idle'), h('span', null, w.message)))),
        latest.sources?.every((s) => s.unchanged) ? h('p', { class: 'ok-text small' }, 'Source files were unchanged by the render.') : null) : null);
  }

  async function renderHere(p, tl, amap) {
    const used = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
    const black = [...used].map((id) => amap.get(id)).filter(blackPicture);
    if (black.length) {
      await dialog({ title: 'Convert first', body: blackPictureNotice(black, () => rerender(), { where: ' in this browser, so the render would be black too' }), buttons: [{ label: 'Close', value: null }], wide: true });
      return;
    }
    const support = await browserRenderSupport();
    if (!support.ok) {
      toast(support.reason, 'error', 7000);
      return;
    }
    const bar = progressBar(0);
    const msg = h('p', { class: 'muted small' }, 'Starting');
    const ac = new AbortController();
    const cancel = h('button', { class: 'btn', onclick: () => ac.abort() }, 'Cancel');
    const host = h('dialog', { class: 'dlg' },
      h('div', { class: 'dlg-head' }, h('h2', null, `Rendering “${p.title}”`)),
      h('div', { class: 'dlg-body' }, bar, msg, h('p', { class: 'muted small' }, `Encoder: ${support.video.toUpperCase()}${support.audio ? ` + ${support.audio.toUpperCase()}` : ', no sound encoder on this device'}. Keep this tab open.`)),
      h('div', { class: 'dlg-foot' }, cancel));
    document.body.append(host);
    host.showModal();
    host.addEventListener('cancel', (e) => e.preventDefault());
    const t0 = Date.now();
    try {
      const res = await runJob({ station: 'render', type: 'browser-render', label: `Render ${p.title}`, projectId: p.id }, async (u) => {
        // The soundtrack follows the cut that is rendered.
        if (await freshSoundtrack(p, { onProgress: (f, m) => (msg.textContent = m) })) {
          tl = await getTimeline(p.id);
          amap = await assetsMap();
        }
        const { version } = await saveTimelineVersion(p, tl, 'Rendered in the browser');
        const filename = `${slugify(p.title)}-v${version.version}.mp4`;
        const out = await renderInBrowser({ project: p, timeline: version.snapshot, assets: amap, settings: { timelineVersion: version, filename }, signal: ac.signal, onProgress: (f, m) => {
          bar.set(f * 100);
          msg.textContent = m;
          u(f * 100, m);
        } });
        await saveBrowserRender(p, out.report);
        return { ...out, filename, summary: `${out.report.verified ? 'Verified' : 'Unverified'} MP4, ${fmtBytes(out.blob.size)}` };
      });
      download(res.blob, res.filename);
      rerender();
      host.close();
      exportedCard(p, res, Date.now() - t0);
    } catch (e) {
      toast(e.name === 'AbortError' ? 'Render cancelled' : e.message, e.name === 'AbortError' ? 'info' : 'error', 7000);
    } finally {
      host.close();
      host.remove();
    }
  }
}

// "Exported": the video to watch, what it is, and what to do next: share it, download it
// again, or go back to editing. Closes by itself when you go to another screen.
function exportedCard(p, res, ms) {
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
          fact('Took', `${(ms / 1000).toFixed(0)} s`)),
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
        state.openProject(p.id, 'timeline');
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
