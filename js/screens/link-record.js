// Copy a video from its link: record it from the platform's own player, in this tab, as it
// plays. A web page can't download a TikTok, Reel or Facebook video (the sites don't allow it),
// but Chrome and Edge on a computer can record a part of their own tab. The recording is cut to
// the player alone, with its sound, and kept on this device. It then goes through the same
// reader as a video you drop in: its format, cuts, zooms, transitions, captions, graphics,
// colour, music and sound effects.

import { h, toast } from '../ui.js';
import { PLATFORMS, tiktokEmbedUrl } from '../links.js';
import { readPlayerMessage } from './tapper.js';
import { importFiles } from './footage.js';
import { put, now } from '../db.js';

const TIKTOK_ORIGIN = 'https://www.tiktok.com';

/** Whether this browser can record a part of its own tab (Chrome or Edge on a computer). */
export function canRecordPlayer() {
  // A phone or tablet (by name, or no mouse or trackpad at all): it can't record a tab.
  const touchOnly = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (typeof matchMedia === 'function' && !matchMedia('(any-pointer: fine)').matches);
  return !touchOnly && !!navigator.mediaDevices?.getDisplayMedia && typeof MediaRecorder !== 'undefined'
    && (typeof window.RestrictionTarget !== 'undefined' || typeof window.CropTarget !== 'undefined');
}

/** The recording format: MP4 where the browser can write it, else WebM. */
export function recordingType(isSupported = (t) => MediaRecorder.isTypeSupported(t)) {
  return ['video/mp4;codecs=avc1,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(isSupported) || '';
}

/** The player for recording: TikTok without its buttons and text, so only the video is read. */
export function recordEmbedUrl(asset) {
  if (asset.platform !== 'tiktok' || !asset.videoId) return asset.embedUrl;
  const u = new URL(tiktokEmbedUrl(asset.videoId));
  for (const k of ['controls', 'progress_bar', 'play_button', 'volume_control', 'timestamp']) u.searchParams.set(k, '0');
  return u.toString();
}

const fileName = (asset, type) => `${String(asset.title || 'reference').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'reference'} (recorded).${type.includes('mp4') ? 'mp4' : 'webm'}`;

/**
 * Opens the recorder for a link reference. Resolves to { file, sound } when a recording was
 * made, { tap: true } when you'd rather tap the cuts, or null when closed.
 */
export function recordFromPlayer(asset) {
  return new Promise((resolve) => {
    const platform = PLATFORMS[asset.platform]?.name || 'the platform';
    const tiktok = asset.platform === 'tiktok';
    const can = canRecordPlayer();
    let stream = null;
    let rec = null;
    const chunks = [];
    let startedAt = 0;
    let playing = false;
    let waitTimer = 0;
    let clockTimer = 0;
    let done = false;
    let stopping = false;
    let sound = false;
    // Picture frames seen in what is recorded (none: the browser sent only the sound).
    let frames = 0;
    // The loudest the shared sound got (none: the tab is muted, or its sound wasn't shared).
    let level = 0;
    let levelTimer = 0;
    // What the watcher sees now: { moved, still, loud } (set once the picture is shared).
    let probe = null;
    // Instagram and Facebook don't say when they end: the picture freezing in silence does.
    let pausedAt = 0;

    const iframe = h('iframe', {
      src: recordEmbedUrl(asset),
      title: `${platform} video: ${asset.title}`,
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
      credentialless: true,
      class: 'tapper-frame rec-frame',
      id: 'rec-frame',
    });
    const status = h('p', { class: 'tapper-status small', id: 'rec-status', 'aria-live': 'polite' });
    const clock = h('div', { class: 'tapper-clock mono', id: 'rec-clock' }, '0:00');
    const recBtn = h('button', { class: 'btn btn-primary', id: 'rec-start', type: 'button', disabled: !can }, '● Record it');
    const stopBtn = h('button', { class: 'btn', id: 'rec-stop', type: 'button', disabled: true }, '■ Stop and copy');
    const tapBtn = h('button', { class: 'btn btn-small', id: 'rec-tap', type: 'button' }, 'Tap the cuts instead');
    // Saved the video already (or on a phone)? Choose it here: it is copied whole, like a recording.
    const pickInput = h('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm,.m4v', id: 'rec-pick-file', hidden: true });
    const pickBtn = h('button', { class: can ? 'btn btn-small' : 'btn btn-primary', id: 'rec-pick', type: 'button', onclick: () => pickInput.click() }, 'Choose the saved video');
    pickInput.addEventListener('change', () => {
      const file = pickInput.files?.[0];
      if (file) finish({ file, sound: true, picked: true });
    });
    const bigBtn = can && document.fullscreenEnabled ? h('button', { class: 'btn btn-small', id: 'rec-big', type: 'button' }, '⛶ Full screen') : null;
    const cancelBtn = h('button', { class: 'btn', id: 'rec-cancel', type: 'button' }, 'Cancel');
    const steps = h('ol', { class: 'small rec-steps' },
      h('li', null, 'Press ', h('strong', null, 'Record it'), '. Your browser asks what to share: choose ', h('strong', null, 'this tab'), ' and keep ', h('strong', null, 'Also share tab audio'), ' on, so the music and sound effects are copied too.'),
      h('li', null, tiktok ? 'The video plays from the start by itself.' : 'Press play on the video, with the sound on.'),
      h('li', null, tiktok ? 'It stops by itself at the end.' : 'It stops by itself when the video ends. If it starts again instead, press Stop and copy.'));
    const why = h('p', { class: 'muted small' }, `Only the player is recorded, and the recording stays on this device. It is read like a video you drop in: its format, cuts, zooms, transitions, captions, graphics, colour, music and sound effects.`);
    const save = {
      tiktok: 'In TikTok: Share → Save video.',
      instagram: 'In Instagram: ⋯ → Download, if the creator allows it (else your phone’s screen recording, played full screen).',
      facebook: 'In Facebook: ⋯ → Download video, if offered (else your phone’s screen recording, played full screen).',
    }[asset.platform] || 'Save it from the app.';
    const cannot = can ? null : h('div', { class: 'callout-soft small', id: 'rec-cannot' },
      h('p', null, 'Recording the player needs Chrome or Edge on a computer. On this device, save the video and choose it here: it is copied whole, the same way.'),
      h('p', null, h('strong', null, 'How to save it: '), save));
    const sizeNote = h('p', { class: 'muted small', id: 'rec-size', hidden: true });

    const dlg = h('dialog', { class: 'dlg tapper rec', 'aria-labelledby': 'rec-title' },
      h('div', { class: 'dlg-head' },
        h('h2', { id: 'rec-title' }, 'Copy it from the player'),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', type: 'button', onclick: () => finish(null) }, '×')),
      h('div', { class: 'tapper-body' },
        h('div', { class: 'tapper-player' }, iframe,
          h('p', { class: 'muted small' }, 'Not showing? Private posts and some accounts block embedding: save the video and drop the file instead.')),
        h('div', { class: 'tapper-side' },
          h('p', { class: 'muted small' }, h('strong', null, asset.title), asset.author ? ` · ${asset.author}` : ''),
          cannot, can ? steps : null, status, can ? h('div', { class: 'tapper-clockrow' }, clock) : null,
          can ? h('div', { class: 'tapper-manual' }, recBtn, stopBtn, bigBtn) : null, sizeNote, can ? why : null,
          h('div', { class: 'tapper-manual' }, pickBtn, tapBtn), pickInput)),
      h('div', { class: 'dlg-foot' }, cancelBtn));

    const setStatus = (t) => (status.textContent = t);
    const post = (type, value) => iframe.contentWindow?.postMessage({ type, value, 'x-tiktok-player': true }, TIKTOK_ORIGIN);
    const tickClock = () => {
      const s = startedAt ? (performance.now() - startedAt) / 1000 : 0;
      clock.textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    };

    // Recording runs only while the video plays, so the copy starts on its first frame.
    function began() {
      if (playing || !rec) return;
      playing = true;
      clearTimeout(waitTimer);
      if (rec.state === 'paused') rec.resume();
      startedAt = performance.now();
      clockTimer = setInterval(tickClock, 250);
      setStatus(tiktok ? 'Recording. It stops by itself at the end.' : 'Recording. It stops by itself when the video ends.');
      stopBtn.disabled = false;
      if (!tiktok) watchForEnd();
    }

    // The end, where the player doesn't say: the picture frozen and no sound. The recorder
    // pauses after 0.8 s of that (so the copy doesn't end on a long still), and stops after 2 s
    // more; sound, or the picture moving again, picks it back up.
    function watchForEnd() {
      // The last moment it was really playing: sound, or the picture moving for 2 looks in a
      // row (one change alone can be the player's own "watch again" card appearing).
      let lastActive = performance.now();
      let moving = 0;
      const tick = () => {
        if (done || stopping || !rec || !playing || !probe) return;
        const t = performance.now();
        const { still, moved, loud } = probe();
        moving = moved ? moving + 1 : 0;
        const active = loud || moving >= 2;
        if (active) {
          lastActive = t;
          if (pausedAt) {
            if (rec.state === 'paused') rec.resume();
            pausedAt = 0;
            setStatus('Recording. It stops by itself when the video ends.');
          }
        } else if (!pausedAt && still && t - lastActive > 800 && t - startedAt > 3000) {
          if (rec.state === 'recording') rec.pause();
          pausedAt = t;
          setStatus('The video seems to have ended…');
        }
        if (pausedAt && t - pausedAt > 2000) return stop();
        setTimeout(tick, 100);
      };
      tick();
    }

    // Instagram and Facebook don't say when they play: the picture changing, or sound, says so.
    function watchForPlay(track, audio) {
      const v = document.createElement('video');
      v.muted = true;
      v.srcObject = new MediaStream([track]);
      v.play().catch(() => {});
      const count = () => {
        if (done || !stream) return;
        frames++;
        v.requestVideoFrameCallback(count);
      };
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(count);
      else frames = 1; // can't count: trust it
      dlg.addEventListener('close', () => { v.srcObject = null; }, { once: true });
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      let last = null;
      let meter = null;
      if (audio) {
        try {
          const ac = new AudioContext();
          const an = ac.createAnalyser();
          an.fftSize = 1024;
          ac.createMediaStreamSource(new MediaStream([audio])).connect(an);
          const buf = new Float32Array(an.fftSize);
          meter = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x; return Math.sqrt(s / buf.length); };
          levelTimer = setInterval(() => { level = Math.max(level, meter()); }, 100);
          dlg.addEventListener('close', () => ac.close().catch(() => {}), { once: true });
        } catch { /* no meter: the picture alone says */ }
      }
      // How much the picture changed since the last look (average per colour, 0-255).
      const change = () => {
        if (!v.videoWidth) return null;
        g.drawImage(v, 0, 0, 32, 32);
        const d = g.getImageData(0, 0, 32, 32).data;
        let diff = null;
        if (last) {
          diff = 0;
          for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - last[i]) + Math.abs(d[i + 1] - last[i + 1]) + Math.abs(d[i + 2] - last[i + 2]);
          diff /= 32 * 32 * 3;
        }
        last = d;
        return diff;
      };
      // A frozen picture changes by almost nothing (a still person or a slow shot still does).
      probe = () => {
        const diff = change();
        return { still: diff !== null && diff < 0.35, moved: diff === null || diff > 1.5, loud: meter ? meter() > 0.003 : false };
      };
      const look = () => {
        if (done || playing) return;
        const diff = change();
        if (diff !== null && diff > 6) return began();
        if (meter && meter() > 0.01) return began();
        waitTimer = setTimeout(look, 120);
      };
      look();
    }

    async function start() {
      recBtn.disabled = true;
      tapBtn.disabled = true;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: 30, height: { ideal: 1440 } },
          audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', systemAudio: 'include',
        });
        const track = stream.getVideoTracks()[0];
        if (track.getSettings().displaySurface && track.getSettings().displaySurface !== 'browser') throw new Error('Choose “this tab” (not a window or the whole screen), so only the video is recorded.');
        // Only the player, even if something moves over it. Chrome sends no picture at all when
        // the player can't be cut out that way, so then the player's area is cropped instead.
        let restricted = false;
        if (typeof window.RestrictionTarget !== 'undefined' && track.restrictTo) {
          try {
            await track.restrictTo(await window.RestrictionTarget.fromElement(iframe));
            restricted = true;
          } catch { /* cropped below */ }
        }
        if (!restricted) await track.cropTo(await window.CropTarget.fromElement(iframe));
        track.addEventListener('ended', () => stop());
        showSize();
        sound = stream.getAudioTracks().length > 0;
        const type = recordingType();
        rec = new MediaRecorder(stream, { mimeType: type || undefined, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.start(1000);
        rec.pause();
        setStatus(`${sound ? '' : 'No sound is shared, so the music and sound effects can’t be copied (press Cancel and try again with Also share tab audio on). '}Waiting for the video to play…`);
        if (tiktok) {
          post('seekTo', 0);
          post('unMute');
          post('play');
        }
        watchForPlay(track, stream.getAudioTracks()[0] || null);
        if (restricted && window.CropTarget) {
          await new Promise((r) => setTimeout(r, 1500));
          if (!frames && stream) {
            await track.restrictTo(null).catch(() => {});
            await track.cropTo(await window.CropTarget.fromElement(iframe));
          }
        }
        // A TikTok player that never says it plays: the picture watcher still starts it.
      } catch (e) {
        cleanup();
        recBtn.disabled = false;
        tapBtn.disabled = false;
        const denied = e?.name === 'NotAllowedError';
        setStatus(denied ? 'Recording was not allowed. Press Record it again and choose this tab.' : `Couldn’t record: ${e.message}`);
        if (!denied) toast(`Couldn’t record the player: ${e.message}`, 'error', 7000);
      }
    }

    // The copy is read from the picture at the size the player shows on this screen.
    function showSize() {
      const r = iframe.getBoundingClientRect();
      const px = (n) => Math.round(n * (devicePixelRatio || 1));
      const small = px(r.height) < 960;
      sizeNote.hidden = false;
      sizeNote.textContent = `The player shows ${px(r.width)}×${px(r.height)} pixels here${small ? ': a bigger window (or Full screen) copies it sharper.' : ', sharp enough to read its text and colours.'}`;
    }

    function cleanup() {
      clearTimeout(waitTimer);
      clearInterval(levelTimer);
      clearInterval(clockTimer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    }

    async function stop() {
      if (stopping || !rec) return;
      stopping = true;
      stopBtn.disabled = true;
      // (Paused at the end: the recording ends there.)
      const secs = startedAt ? ((pausedAt || performance.now()) - startedAt) / 1000 : 0;
      const type = rec.mimeType || 'video/webm';
      const ended = new Promise((r) => rec.addEventListener('stop', r, { once: true }));
      if (rec.state !== 'inactive') rec.stop();
      await ended;
      cleanup();
      if (!playing || secs < 1 || !frames) {
        setStatus(!frames && playing
          ? 'Only the sound was recorded: the browser didn’t share the picture. Press Record it and try again (choose this tab). If it happens again, save the video and drop the file.'
          : 'Nothing was recorded: the video didn’t play. Press Record it and play the video.');
        rec = null;
        stopping = false;
        playing = false;
        chunks.length = 0;
        recBtn.disabled = false;
        tapBtn.disabled = false;
        return;
      }
      const file = new File(chunks, fileName(asset, type), { type: type.split(';')[0] });
      // Sound was shared but none came through: a muted tab records silence.
      const silent = sound && !!levelTimer && level < 0.002;
      finish({ file, sound: sound && !silent, silent, seconds: secs });
    }

    function onMessage(e) {
      if (e.origin !== TIKTOK_ORIGIN || e.source !== iframe.contentWindow) return;
      const msg = readPlayerMessage(e.data);
      if (!msg || !rec) return;
      if ((msg.kind === 'state' && msg.state === 'playing') || (msg.kind === 'time' && msg.t > 0.05)) began();
      if (msg.kind === 'state' && msg.state === 'ended' && playing) setTimeout(stop, 250);
    }

    function finish(value) {
      if (done) return;
      done = true;
      if (rec && rec.state !== 'inactive') rec.stop();
      cleanup();
      removeEventListener('message', onMessage);
      if (document.fullscreenElement === dlg) document.exitFullscreen().catch(() => {});
      iframe.src = 'about:blank';
      dlg.close();
      dlg.remove();
      resolve(value);
    }

    recBtn.onclick = start;
    if (bigBtn) bigBtn.onclick = () => (document.fullscreenElement === dlg ? document.exitFullscreen() : dlg.requestFullscreen()).catch(() => {});
    dlg.addEventListener('fullscreenchange', () => {
      if (bigBtn) bigBtn.textContent = document.fullscreenElement === dlg ? '⛶ Smaller' : '⛶ Full screen';
      if (stream) setTimeout(showSize, 300);
    });
    stopBtn.onclick = stop;
    tapBtn.onclick = () => finish({ tap: true });
    cancelBtn.onclick = () => finish(null);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (!rec) finish(null);
    });
    addEventListener('message', onMessage);
    document.body.append(dlg);
    dlg.showModal();
    setStatus(can ? `Record the ${platform} video as it plays here, and the app copies its whole style.` : 'Choose the saved video to copy everything, or tap the cuts to copy its pace only.');
    (can ? recBtn : pickBtn).focus();
  });
}

/**
 * Keeps a recording as a reference video, tied to its link (title, platform, author, link), so
 * it is read like a video you dropped in. Returns the new asset; throws when it can't be read.
 */
export async function saveRecording(link, { file, sound, picked = false }, onProgress) {
  let why = null;
  const [v] = await importFiles([file], 'reference', (_a, err) => { if (err) why = err; }, onProgress);
  if (!v) throw new Error(`the ${picked ? 'video' : 'recording'} couldn’t be read (${why?.message || 'unknown reason'}). Record it again, or save the video and drop the file.`);
  const linked = {
    ...v,
    title: link.title,
    linkUrl: link.url,
    platform: link.platform,
    author: link.author || null,
    fromLinkId: link.id,
    ...(picked ? {} : { recordedFromPlayer: true, recordedSound: !!sound }),
    updatedAt: now(),
  };
  await put('assets', linked);
  return linked;
}
