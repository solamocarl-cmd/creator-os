import { h, chip, emptyState, field, select, dialog, confirmDialog, fmtBytes, toast, download, progressBar } from '../ui.js';
import { listAssets, assetUsage, put } from '../store.js';
import { importFile, deleteAsset, analyzeAsset } from '../media.js';
import { runJob } from '../jobs.js';
import { frameUrl, blobUrl, get, now, storageEstimate, requestPersistence } from '../db.js';
import { formatSeconds, rateLabel } from '../time.js';

export const ROLES = [['source', 'Original recording'], ['broll', 'B-roll'], ['reference', 'Reference'], ['music', 'Music']];
const roleLabel = (r) => (ROLES.find(([v]) => v === r) || [r, r])[1];

export async function importFiles(files, role, onEach) {
  const out = [];
  for (const file of files) {
    try {
      const asset = await runJob({ station: role === 'reference' ? 'reference' : 'scout', type: 'import', label: `Import ${file.name}` }, (update) => importFile(file, { role }, update).then((a) => {
        update(100, `Imported ${a.title}`);
        return a;
      }));
      out.push(asset);
      onEach?.(asset, null);
    } catch (e) {
      onEach?.(null, e, file);
    }
  }
  return out;
}

export function assetMetaLine(a) {
  const bits = [formatSeconds(a.durationSec)];
  if (a.width) bits.push(`${a.width}×${a.height}`);
  if (a.kind === 'video') bits.push(`${rateLabel(a.rate)}${a.rateEstimated ? ' est.' : ''}${a.variableRate ? ', variable' : ''}`);
  bits.push(fmtBytes(a.size));
  return bits.join(' · ');
}

export async function previewDialog(a) {
  const url = await blobUrl(a.blobId);
  if (!url) {
    toast(`The file for “${a.title}” isn't stored in this browser.`, 'error');
    return;
  }
  const media = a.kind === 'audio' ? h('audio', { controls: true, src: url, class: 'preview-media' }) : h('video', { controls: true, src: url, playsinline: true, class: 'preview-media' });
  await dialog({ title: a.title, body: h('div', null, media, h('p', { class: 'muted small' }, assetMetaLine(a))), buttons: [{ label: 'Close', value: null }], wide: true });
  media.pause?.();
}

export async function renderFootage(view) {
  const fileInput = h('input', { type: 'file', accept: 'video/*,audio/*', multiple: true, id: 'footage-file', class: 'visually-hidden' });
  const role = select(ROLES, 'broll', { id: 'import-role' });
  const progressList = h('ul', { class: 'import-list' });
  const search = h('input', { type: 'search', placeholder: 'Search titles, filenames, tags, descriptions', id: 'footage-search', 'aria-label': 'Search footage' });
  const roleFilter = select([['', 'All roles'], ...ROLES], '', { id: 'footage-role-filter', 'aria-label': 'Filter by role' });
  const grid = h('div', { class: 'card-grid' });
  const storage = h('div', { class: 'storage-line muted small' });

  const drop = h('label', { class: 'dropzone', for: 'footage-file' },
    h('strong', null, 'Add videos or audio'),
    h('span', { class: 'muted small' }, 'Tap to choose files, or drop them here. They are stored in this browser only.'));
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    handle([...e.dataTransfer.files]);
  });
  fileInput.addEventListener('change', () => {
    handle([...fileInput.files]);
    fileInput.value = '';
  });

  async function handle(files) {
    files = files.filter((f) => /^(video|audio)\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv|m4a|mp3|wav|aac|ogg|flac|opus)$/i.test(f.name));
    if (!files.length) {
      toast('Choose video or audio files.', 'error');
      return;
    }
    const rows = new Map(files.map((f) => {
      const bar = progressBar(0);
      const li = h('li', null, h('span', null, f.name), bar);
      progressList.append(li);
      return [f.name, { li, bar }];
    }));
    await importFiles(files, role.value, (asset, err, file) => {
      const row = rows.get(asset ? asset.filename : file.name);
      if (!row) return;
      if (err) {
        row.li.classList.add('failed');
        row.li.append(h('span', { class: 'error-text small' }, err.message));
      } else {
        row.bar.set(100);
        setTimeout(() => row.li.remove(), 1500);
      }
    });
    await paint();
    paintStorage();
  }

  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'Library'), h('h1', null, 'Footage')),
      storage),
    h('section', { class: 'panel import-panel' },
      fileInput,
      drop,
      h('div', { class: 'import-opts' }, field('Import as', role, 'Music files import as Music automatically.')),
      progressList),
    h('div', { class: 'toolbar' }, search, roleFilter),
    grid,
  );

  async function paintStorage() {
    const est = await storageEstimate();
    storage.replaceChildren();
    if (est.usage !== null) storage.append(`${fmtBytes(est.usage)} used of ${fmtBytes(est.quota)} available. `);
    if (est.persisted) storage.append(chip('Protected from automatic clearing', 'done'));
    else {
      storage.append(h('button', { class: 'btn btn-small', onclick: async () => {
        const ok = await requestPersistence();
        toast(ok ? 'The browser will keep your files unless you clear site data.' : 'The browser declined. Install the app or keep backups of your originals.', ok ? 'ok' : 'error', 5000);
        paintStorage();
      } }, 'Keep my files'));
    }
  }

  async function paint() {
    const q = search.value.trim().toLowerCase();
    const r = roleFilter.value;
    const assets = (await listAssets()).filter((a) => (!r || a.role === r) && (!q || [a.title, a.filename, a.description, ...(a.tags || [])].join(' ').toLowerCase().includes(q)));
    grid.replaceChildren();
    if (!assets.length) {
      grid.append(q || r ? emptyState('No matches', 'Try a different search or role.') : emptyState('Your library is empty', 'Import your recordings, B-roll, references and music. Files stay on this device.'));
      return;
    }
    for (const a of assets) grid.append(await assetCard(a));
  }

  async function assetCard(a) {
    const thumb = h('div', { class: `card-thumb ${a.kind === 'audio' ? 'is-audio' : ''}` });
    const url = await frameUrl(a.thumbFrameId);
    if (url) thumb.append(h('img', { src: url, alt: '', loading: 'lazy' }));
    else if (a.kind === 'audio') thumb.append(h('span', { class: 'audio-glyph', 'aria-hidden': 'true' }, '♪'));
    const analysis = await get('analyses', a.id);
    return h('article', { class: 'card' },
      thumb,
      h('div', { class: 'card-body' },
        h('div', { class: 'card-top' }, h('h3', null, a.title), chip(roleLabel(a.role), a.role)),
        h('p', { class: 'muted small mono' }, assetMetaLine(a)),
        a.description ? h('p', { class: 'small' }, a.description) : null,
        a.tags?.length ? h('p', { class: 'tags' }, a.tags.map((t) => chip(t))) : null,
        !a.blobId ? h('p', { class: 'error-text small' }, 'File missing in this browser. Re-import it.') : null,
        analysis ? h('p', { class: 'muted small' }, analysis.shotCount ? `Measured: ${analysis.shotCount} shots, ${analysis.silences?.length ?? 0} pauses` : `Measured: ${analysis.silences?.length ?? 0} pauses`) : null,
        h('div', { class: 'card-actions' },
          h('button', { class: 'btn btn-small', onclick: () => previewDialog(a), disabled: !a.blobId }, 'Preview'),
          h('button', { class: 'btn btn-small', onclick: () => editDialog(a) }, 'Edit'),
          h('button', { class: 'btn btn-small', disabled: !a.blobId, onclick: async () => {
            try {
              await runJob({ station: a.role === 'reference' ? 'reference' : 'scout', type: 'analyze', label: `Measure ${a.title}` }, (u) => analyzeAsset(a, u));
              toast(`Measured “${a.title}”`);
              paint();
            } catch (e) {
              toast(e.message, 'error', 6000);
            }
          } }, analysis ? 'Re-measure' : 'Measure'),
          h('button', { class: 'btn btn-small', disabled: !a.blobId, onclick: async () => {
            const rec = await get('blobs', a.blobId);
            if (rec) download(rec.blob, a.filename);
          } }, 'Download'),
          h('button', { class: 'btn btn-small btn-danger-ghost', onclick: async () => {
            const used = await assetUsage(a.id);
            const msg = used.length
              ? `“${a.title}” is used in ${used.join(', ')}. Those clips will show as missing media. Delete it from this browser anyway?`
              : `Delete “${a.title}” from this browser? Download it first if you don't have another copy.`;
            if (!(await confirmDialog(msg))) return;
            await deleteAsset(a);
            toast(`Deleted “${a.title}”`);
            paint();
            paintStorage();
          } }, 'Delete'))));
  }

  async function editDialog(a) {
    const title = h('input', { type: 'text', value: a.title, id: 'ed-title' });
    const r = select(ROLES, a.role, { id: 'ed-role' });
    const tags = h('input', { type: 'text', value: (a.tags || []).join(', '), placeholder: 'city, night, coffee', id: 'ed-tags' });
    const desc = h('textarea', { rows: 3, id: 'ed-desc' }, a.description || '');
    const ok = await dialog({
      title: 'Edit footage details',
      body: h('div', { class: 'form' }, field('Title', title), field('Role', r), field('Tags', tags, 'Separate with commas. Blueprints match B-roll to your brief using these words.'), field('Description', desc)),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }],
    });
    if (!ok) return;
    await put('assets', {
      ...a,
      title: title.value.trim() || a.title,
      role: r.value,
      tags: tags.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      description: desc.value.trim(),
      updatedAt: now(),
    });
    toast('Saved');
    paint();
  }

  let t = null;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(paint, 150);
  });
  roleFilter.addEventListener('change', paint);
  paintStorage();
  await paint();
}
