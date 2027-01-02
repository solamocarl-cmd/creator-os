import { h, chip, emptyState, field, select, dialog, confirmDialog, fmtBytes, toast, download, progressBar } from '../ui.js';
import { listAssets, assetUsage, put, getMeta } from '../store.js';
import { transcribeAsset, getTranscript, indexAssetFrames, embedTexts, assetEmbeddings, ASR_MODELS, asrModel } from '../ai-local.js';
import { rankByVector, confidentMatches } from '../semantic.js';
import { sentences } from '../words.js';
import { importFile, deleteAsset, analyzeAsset } from '../media.js';
import { runJob } from '../jobs.js';
import { frameUrl, blobUrl, get, now, storageEstimate, requestPersistence } from '../db.js';
import { formatSeconds, rateLabel } from '../time.js';
import { state } from '../state.js';
import { PLATFORMS } from '../links.js';
import { blackPicture, blackPictureNotice, convertVideos, conversionState } from './convert-ui.js';
import { codecName } from '../convert.js';

export const ROLES = [['source', 'Original recording'], ['broll', 'B-roll'], ['reference', 'Reference'], ['music', 'Music']];
const roleLabel = (r) => (ROLES.find(([v]) => v === r) || [r, r])[1];

export async function importFiles(files, role, onEach, onProgress) {
  const out = [];
  for (const file of files) {
    try {
      const asset = await runJob({ station: role === 'reference' ? 'reference' : 'scout', type: 'import', label: `Import ${file.name}` }, (update) => importFile(file, { role }, (p, m) => {
        update(p, m);
        onProgress?.(file, p, m);
      }).then((a) => {
        update(100, `Imported ${a.title}`);
        return a;
      }));
      out.push(asset);
      // Your own recordings: whether they already have words burned in (in the background).
      if (role === 'source' && asset.kind === 'video') import('../autopilot.js').then((m) => m.checkBurnedText(asset.id)).catch(() => {});
      onEach?.(asset, null, file);
    } catch (e) {
      onEach?.(null, e, file);
    }
  }
  return out;
}

export function assetMetaLine(a) {
  if (a.kind === 'link') {
    return [`${PLATFORMS[a.platform]?.name || 'Web'} link`, a.author, a.durationSec ? formatSeconds(a.durationSec) : 'not timed yet'].filter(Boolean).join(' · ');
  }
  const bits = [formatSeconds(a.durationSec)];
  if (a.width) bits.push(`${a.width}×${a.height}`);
  if (a.kind === 'video') bits.push(`${rateLabel(a.rate)}${a.rateEstimated ? ' est.' : ''}${a.variableRate ? ', variable' : ''}`);
  if (blackPicture(a)) bits.push(`${codecName(a.codec)}: black picture in this browser`);
  else if (a.convertedFrom) bits.push(`converted from ${codecName(a.convertedFrom.codec)}`);
  bits.push(fmtBytes(a.size));
  if (a.recordedFromPlayer) bits.push(`recorded from the ${PLATFORMS[a.platform]?.name || 'web'} player${a.recordedSound ? '' : ', no sound'}`);
  return bits.join(' · ');
}

let onPreviewConverted = null;

export async function previewDialog(a) {
  const url = await blobUrl(a.blobId);
  if (!url) {
    toast(`The file for “${a.title}” isn't stored in this browser.`, 'error');
    return;
  }
  const media = a.kind === 'audio' ? h('audio', { controls: true, src: url, class: 'preview-media' }) : h('video', { controls: true, src: url, playsinline: true, class: 'preview-media' });
  const body = h('div', null, media, h('p', { class: 'muted small' }, assetMetaLine(a)));
  let converted = false;
  const offer = (asset) => {
    if (body.querySelector('.black-picture')) return;
    const note = blackPictureNotice([asset], () => {
      converted = true;
      body.closest('dialog')?.querySelector('.dlg-foot .btn')?.click();
    }, { where: ' here' });
    if (note) body.prepend(note);
  };
  if (a.kind === 'video') {
    if (blackPicture(a)) offer(a);
    // Saved before the app could tell, or a browser that differs: check what the element shows.
    media.addEventListener('loadedmetadata', async () => {
      if (media.videoWidth) return;
      const flagged = { ...a, previewUnsupported: true, updatedAt: now() };
      await put('assets', flagged);
      offer(flagged);
    }, { once: true });
  }
  await dialog({ title: a.title, body, buttons: [{ label: 'Close', value: null }], wide: true });
  media.pause?.();
  if (converted) {
    onPreviewConverted?.();
    const next = await get('assets', a.id);
    if (next && !blackPicture(next)) previewDialog(next);
  }
}

export async function renderFootage(view) {
  const fileInput = h('input', { type: 'file', accept: 'video/*,audio/*', multiple: true, id: 'footage-file', class: 'visually-hidden' });
  // Until you have a recording, the first thing you add is most likely it.
  const hasSource = (await listAssets()).some((a) => a.role === 'source');
  const role = select(ROLES, hasSource ? 'broll' : 'source', { id: 'import-role' });
  const progressList = h('ul', { class: 'import-list' });
  const search = h('input', { type: 'search', placeholder: 'Search titles, tags, what is said, or what is shown', id: 'footage-search', 'aria-label': 'Search footage' });
  const roleFilter = select([['', 'All roles'], ...ROLES], '', { id: 'footage-role-filter', 'aria-label': 'Filter by role' });
  const grid = h('div', { class: 'card-grid' });
  const notice = h('div');
  onPreviewConverted = () => paint();
  const storage = h('div', { class: 'storage-line muted small' });

  const drop = h('label', { class: 'dropzone', for: 'footage-file' },
    h('strong', null, 'Add videos or audio'),
    h('span', { class: 'muted small' }, 'Tap to choose files, or drop them here. They stay in this browser, and in your own cloud if you turn on sync in Settings.'));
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
    const added = await importFiles(files, role.value, (asset, err, file) => {
      const row = rows.get(file.name);
      if (!row) return;
      if (err) {
        row.li.classList.add('failed');
        row.li.append(h('span', { class: 'error-text small' }, err.message));
      } else {
        row.bar.set(100);
        setTimeout(() => row.li.remove(), 1500);
      }
    }, (file, p, m) => {
      const row = rows.get(file.name);
      if (!row) return;
      row.bar.set(p);
      row.msg ||= row.li.appendChild(h('span', { class: 'muted small import-msg' }));
      row.msg.textContent = m || '';
    });
    await paint();
    paintStorage();
    if (added.length) {
      const first = added[0];
      const next = first.role === 'source' ? { label: 'Make a blueprint', run: () => { state.srcId = first.id; location.hash = 'reference'; } }
        : first.role === 'reference' ? { label: 'Measure it', run: () => { state.refId = first.id; location.hash = 'reference'; } }
          : null;
      toast(added.length === 1 ? `Added “${first.title}”.` : `Added ${added.length} files.`, 'ok', next ? 8000 : 3200, next);
      if (first.role === 'source' && !hasSource) role.value = 'broll'; // the next files are probably B-roll
    }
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
    notice,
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

  let paintSeq = 0;
  async function paint() {
    const seq = ++paintSeq;
    const q = search.value.trim().toLowerCase();
    const r = roleFilter.value;
    const all = (await listAssets()).filter((a) => !r || a.role === r);
    const hits = new Map();
    for (const a of all) {
      const t = await getTranscript(a.id);
      const inText = [a.title, a.filename, a.description, ...(a.tags || [])].join(' ').toLowerCase().includes(q);
      const said = q && t ? sentences(t.words).filter((x) => x.text.toLowerCase().includes(q)) : [];
      if (!q || inText || said.length) hits.set(a.id, { asset: a, said });
    }
    // Visual search: CLIP compares the words with frames of indexed footage.
    const shown = new Map();
    if (q.length > 2) {
      const emb = await assetEmbeddings();
      const allowed = new Set(all.map((a) => a.id));
      if ([...emb.keys()].some((id) => allowed.has(id))) {
        try {
          const [vec] = await embedTexts([q]);
          for (const m of confidentMatches(rankByVector(vec, emb, allowed)).slice(0, 8)) shown.set(m.assetId, m);
        } catch (e) {
          console.warn('Visual search unavailable', e);
        }
      }
    }
    if (seq !== paintSeq) return;
    const list = [...hits.values()];
    for (const [id, m] of shown) if (!hits.has(id)) list.push({ asset: all.find((a) => a.id === id), said: [], shown: m });
    for (const x of list) x.shown ||= shown.get(x.asset.id) || null;
    list.sort((a, b) => (b.shown?.score || 0) - (a.shown?.score || 0));
    grid.replaceChildren();
    notice.replaceChildren();
    const note = blackPictureNotice(all, () => paint(), { where: ' in this browser' });
    if (note) notice.append(note);
    if (!list.length) {
      grid.append(q || r ? emptyState('No matches', 'Try a different search or role. To search what clips show, use “Index for search” on your B-roll.') : emptyState('Your library is empty', 'Import your recordings, B-roll, references and music. Files stay on this device.'));
      return;
    }
    for (const x of list) grid.append(await assetCard(x.asset, x));
  }

  async function assetCard(a, hit = {}) {
    if (a.kind === 'link') return linkCard(a);
    const thumb = h('div', { class: `card-thumb ${a.kind === 'audio' ? 'is-audio' : ''}` });
    const url = await frameUrl(a.thumbFrameId);
    if (url) thumb.append(h('img', { src: url, alt: '', loading: 'lazy' }));
    else if (a.kind === 'audio') thumb.append(h('span', { class: 'audio-glyph', 'aria-hidden': 'true' }, '♪'));
    const analysis = await get('analyses', a.id);
    const transcript = await getTranscript(a.id);
    const indexed = (await assetEmbeddings()).get(a.id)?.length || 0;
    const canTranscribe = a.blobId && a.role !== 'music' && (a.kind === 'audio' || a.hasAudio !== false);
    const runAi = (label, station, fn) => async () => {
      try {
        await runJob({ station, type: label.toLowerCase().split(' ')[0], label: `${label} ${a.title}` }, (u) => fn((f, m) => u(f * 100, m)));
        toast(`${label}: “${a.title}” done`);
        paint();
      } catch (e) {
        toast(e.message, 'error', 7000);
      }
    };
    const transcribe = runAi('Transcribe', 'script', async (u) => {
      const model = await asrModel();
      const language = await getMeta('asrLanguage', null);
      const t = await transcribeAsset(a, { model, language }, u);
      return { summary: `Transcribed ${t.wordCount} words` };
    });
    return h('article', { class: 'card' },
      thumb,
      h('div', { class: 'card-body' },
        h('div', { class: 'card-top' }, h('h3', null, a.title), chip(roleLabel(a.role), a.role)),
        h('p', { class: 'muted small mono' }, assetMetaLine(a)),
        a.description ? h('p', { class: 'small' }, a.description) : null,
        a.tags?.length ? h('p', { class: 'tags' }, a.tags.map((t) => chip(t))) : null,
        !a.blobId ? (a.mediaId
          ? h('p', { class: 'muted small' }, 'This file is in your cloud library but not on this device yet. ', h('a', { href: '#settings' }, 'Sync with media downloads on'), ' to get it.')
          : h('p', { class: 'error-text small' }, 'File missing in this browser. Re-import it.')) : null,
        analysis ? h('p', { class: 'muted small' }, analysis.shotCount ? `Measured: ${analysis.shotCount} shots, ${analysis.silences?.length ?? 0} pauses` : `Measured: ${analysis.silences?.length ?? 0} pauses`) : null,
        transcript ? h('p', { class: 'muted small' }, `Transcript: ${transcript.wordCount} words`) : null,
        indexed ? h('p', { class: 'muted small' }, `Indexed for visual search (${indexed} frames)`) : null,
        hit.shown ? h('p', { class: 'ok-text small' }, `Shows “${search.value.trim()}” · match ${(hit.shown.score * 100).toFixed(0)} at ${formatSeconds(hit.shown.sec)}`) : null,
        hit.said?.length ? h('p', { class: 'small said' }, '“', hit.said[0].text, '” at ', formatSeconds(hit.said[0].start)) : null,
        blackPicture(a) ? h('p', { class: 'error-text small' }, 'Sound only here: this browser shows a black picture for this video until it is converted.') : null,
        h('div', { class: 'card-actions' },
          blackPicture(a) ? h('button', { class: 'btn btn-small btn-primary', disabled: !!conversionState(a.id), onclick: async (e) => {
            e.currentTarget.disabled = true;
            e.currentTarget.textContent = 'Converting…';
            await convertVideos([a]);
            paint();
          } }, conversionState(a.id) ? 'Converting…' : 'Convert so it plays') : null,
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
          canTranscribe ? h('button', { class: 'btn btn-small', onclick: transcript ? () => transcriptDialog(a, transcript, transcribe) : transcribe }, transcript ? 'Transcript' : 'Transcribe') : null,
          a.kind === 'video' && a.blobId && (a.role === 'broll' || indexed) ? h('button', { class: 'btn btn-small', onclick: runAi('Index', 'scout', async (u) => {
            const n = await indexAssetFrames(a, u);
            return { summary: `Indexed ${n} frames` };
          }) }, indexed ? 'Re-index' : 'Index for search') : null,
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

  // A pasted TikTok/Instagram/Facebook link: no file, measured by tapping cuts.
  async function linkCard(a) {
    const name = PLATFORMS[a.platform]?.name || 'Web';
    const thumb = h('div', { class: `card-thumb is-link is-${a.platform}` });
    if (a.thumbnailUrl) {
      const img = h('img', { src: a.thumbnailUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => img.replaceWith(h('span', { class: 'link-glyph', 'aria-hidden': 'true' }, name)));
      thumb.append(img);
    } else thumb.append(h('span', { class: 'link-glyph', 'aria-hidden': 'true' }, name));
    const analysis = await get('analyses', a.id);
    return h('article', { class: 'card' },
      thumb,
      h('div', { class: 'card-body' },
        h('div', { class: 'card-top' }, h('h3', null, a.title), chip(roleLabel(a.role), a.role)),
        h('p', { class: 'muted small mono' }, assetMetaLine(a)),
        h('p', { class: 'muted small' }, analysis ? `Tapped: ${analysis.shotCount} shots, average ${analysis.avgShotSec}s` : 'Link only, nothing downloaded. Tap its cuts in the Reference Lab.'),
        h('div', { class: 'card-actions' },
          h('button', { class: 'btn btn-small', onclick: () => {
            state.refId = a.id;
            location.hash = '#reference';
          } }, analysis ? 'Open in Reference Lab' : 'Tap cuts'),
          h('a', { class: 'btn btn-small', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${name}`),
          h('button', { class: 'btn btn-small', onclick: () => editDialog(a) }, 'Edit'),
          h('button', { class: 'btn btn-small btn-danger-ghost', onclick: async () => {
            const used = await assetUsage(a.id);
            const msg = used.length ? `“${a.title}” is the reference for ${used.join(', ')}. Remove the link anyway? Blueprints keep the pacing they already took from it.` : `Remove the link “${a.title}” and its tapped cuts?`;
            if (!(await confirmDialog(msg, { confirm: 'Remove' }))) return;
            await deleteAsset(a);
            toast(`Removed “${a.title}”`);
            paint();
          } }, 'Remove'))));
  }

  async function transcriptDialog(a, t, retranscribe) {
    const body = h('div', { class: 'transcript' },
      h('p', { class: 'muted small' }, `${t.wordCount} words · ${t.model.split('/').pop()} · on this device`),
      ...sentences(t.words).map((x) => h('p', null, h('span', { class: 'mono muted small' }, formatSeconds(x.start), ' '), x.text)));
    const v = await dialog({ title: `Transcript: ${a.title}`, body, buttons: [{ label: 'Transcribe again', value: 'again' }, { label: 'Copy text', value: 'copy' }, { label: 'Close', value: null, kind: 'primary' }], wide: true });
    if (v === 'again') retranscribe();
    if (v === 'copy') {
      await navigator.clipboard?.writeText(t.text).catch(() => {});
      toast('Copied');
    }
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
