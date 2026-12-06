// A finished post: its video, caption, and the buttons to get it out (Share, Download, Copy
// caption) and to keep track (I posted it). Used by Today and Quick Post.

import { h, toast, download, fmtAgo, confirmDialog, fmtBytes } from '../ui.js';
import { get, put, del, now, blobUrl, revokeBlobUrl } from '../db.js';
import { state } from '../state.js';
import { formatSeconds } from '../time.js';

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers or no permission: a hidden textarea and the copy command.
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand?.('copy');
    ta.remove();
    return !!ok;
  }
}

async function postFile(post) {
  const rec = await get('blobs', post.blobId);
  if (!rec?.blob) throw new Error('The video file is no longer stored in this browser.');
  return new File([rec.blob], post.filename || 'post.mp4', { type: 'video/mp4' });
}

export async function markPosted(post, posted = true) {
  const next = { ...post, status: posted ? 'posted' : 'ready', postedAt: posted ? now() : null, updatedAt: now() };
  await put('posts', next);
  return next;
}

// Share sheet on phones (TikTok, Instagram, YouTube…), download elsewhere. The caption is
// copied first: most apps drop text shared together with a video, so it's ready to paste.
export async function sharePost(post) {
  const file = await postFile(post);
  const copied = await copyText(post.caption || '');
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: post.title, text: post.caption || '' });
      toast(copied ? 'Shared. The caption is copied: paste it in the app.' : 'Shared.', 'ok', 6000);
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  download(file, file.name);
  toast(copied ? 'Downloaded, and the caption is copied. Upload it in the app and paste the caption.' : 'Downloaded.', 'ok', 7000);
  return 'downloaded';
}

/** A post card. onChange() after anything that changes the list (posted, deleted). */
export async function postCard(post, { onChange = () => {}, compact = false } = {}) {
  const url = await blobUrl(post.blobId);
  const video = url ? h('video', { src: `${url}#t=0.5`, controls: true, playsinline: true, preload: 'metadata', class: 'post-video' }) : h('div', { class: 'post-video is-missing muted small' }, 'Video not on this device');
  const caption = h('textarea', { class: 'post-caption', rows: compact ? 3 : 5, 'aria-label': `Caption for ${post.title}` }, post.caption || '');
  caption.addEventListener('change', async () => {
    post = { ...post, caption: caption.value, updatedAt: now() };
    await put('posts', post);
    toast('Caption saved', 'ok', 1500);
  });
  const posted = post.status === 'posted';
  const card = h('article', { class: `post-card${posted ? ' is-posted' : ''}`, dataset: { id: post.id } },
    video,
    h('div', { class: 'post-body' },
      h('div', { class: 'card-top' }, h('h3', null, post.title), posted ? h('span', { class: 'chip chip-done' }, 'Posted') : h('span', { class: 'chip chip-waiting' }, 'Ready')),
      h('p', { class: 'muted small mono' }, [formatSeconds(post.durationSec || 0), fmtBytes(post.size), post.audioCodec ? `${post.audioCodec.toUpperCase()} sound` : null, posted ? `posted ${fmtAgo(post.postedAt)}` : `made ${fmtAgo(post.createdAt)}`].filter(Boolean).join(' · ')),
      caption,
      post.notes?.length && !compact ? h('details', { class: 'small muted' }, h('summary', null, 'Notes'), h('ul', null, post.notes.map((n) => h('li', null, n)))) : null,
      h('div', { class: 'card-actions' },
        url ? h('button', { class: 'btn btn-primary btn-small post-share', onclick: async () => {
          post = { ...post, caption: caption.value };
          const r = await sharePost(post).catch((e) => toast(e.message, 'error', 6000));
          if ((r === 'shared' || r === 'downloaded') && post.status !== 'posted') {
            const ok = await confirmDialog('Did you post it? Marking it keeps your weekly count and streak right.', { confirm: 'Yes, I posted it', kind: 'primary', title: 'Posted?' });
            if (ok) {
              await markPosted(post);
              onChange();
            }
          }
        } }, 'Share') : null,
        url ? h('button', { class: 'btn btn-small', onclick: async () => download(await postFile(post), post.filename || 'post.mp4') }, 'Download') : null,
        h('button', { class: 'btn btn-small', onclick: async () => toast((await copyText(caption.value)) ? 'Caption copied' : 'Copy failed: select the text and copy it', 'ok', 2000) }, 'Copy caption'),
        h('button', { class: 'btn btn-small post-mark', onclick: async () => {
          await markPosted(post, !posted);
          toast(posted ? 'Moved back to Ready' : 'Marked as posted. Nice.', 'ok', 2500);
          onChange();
        } }, posted ? 'Not posted yet' : 'I posted it'),
        post.projectId ? h('button', { class: 'btn btn-small', onclick: () => state.openProject(post.projectId, 'timeline') }, 'Fine-tune') : null,
        h('button', { class: 'btn btn-small btn-danger-ghost', onclick: async () => {
          if (!(await confirmDialog(`Delete the video “${post.title}”? Its project and recording stay.`))) return;
          revokeBlobUrl(post.blobId);
          await del('blobs', post.blobId);
          await del('posts', post.id);
          onChange();
        } }, 'Delete'))));
  return card;
}
