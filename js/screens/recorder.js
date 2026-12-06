// Record straight into the app, with a teleprompter. For days with no time: open, read, done.
// The camera opens full screen with your script scrolling over it, a 3-2-1 countdown, and
// "Use this take" or "Again". The take is returned as a File; nothing leaves the device.

import { h, toast } from '../ui.js';
import { finishRecording } from '../convert.js';

const TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function recordingSupported() {
  return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

function pickType() {
  return TYPES.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Opens the recorder. script: teleprompter text (optional). Resolves to a File, or null if
 * closed without a take.
 */
export function openRecorder({ script = '', title = 'Recording' } = {}) {
  if (!recordingSupported()) {
    toast('This browser can\'t record video. Record with your camera app, then choose the file.', 'error', 7000);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let stream = null;
    let recorder = null;
    let chunks = [];
    let facing = 'user';
    let started = 0;
    let timer = null;
    let scrollRaf = null;
    let take = null;
    let finished = false;

    const video = h('video', { class: 'rec-video', playsinline: true, muted: true, autoplay: true });
    const prompter = h('div', { class: 'rec-prompter', 'aria-live': 'off' }, h('div', { class: 'rec-prompter-text' }, script || ''));
    prompter.hidden = !script.trim();
    const count = h('div', { class: 'rec-count', 'aria-live': 'assertive' });
    const clock = h('span', { class: 'rec-clock mono' }, '0:00');
    const status = h('p', { class: 'rec-status small' }, 'Starting the camera…');
    const scriptBox = h('textarea', { class: 'rec-script', rows: 3, placeholder: 'Teleprompter: type or paste what you want to say (optional)', 'aria-label': 'Teleprompter script' }, script);
    const speed = h('input', { type: 'range', min: 5, max: 100, value: 22, 'aria-label': 'Teleprompter speed' });
    const recBtn = h('button', { class: 'btn btn-primary rec-btn', type: 'button', disabled: true }, 'Record');
    const flipBtn = h('button', { class: 'btn btn-small', type: 'button' }, 'Flip camera');
    const closeBtn = h('button', { class: 'icon-btn rec-close', type: 'button', 'aria-label': 'Close' }, '×');
    const review = h('video', { class: 'rec-video', playsinline: true, controls: true });
    review.hidden = true;
    const useBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Use this take');
    const againBtn = h('button', { class: 'btn', type: 'button' }, 'Again');
    const reviewBar = h('div', { class: 'rec-bar' }, againBtn, useBtn);
    reviewBar.hidden = true;
    const liveBar = h('div', { class: 'rec-bar' }, flipBtn, recBtn, clock);
    const dlg = h('dialog', { class: 'rec-dialog', 'aria-label': `Record: ${title}` },
      h('div', { class: 'rec-stage' }, video, review, prompter, count, closeBtn),
      h('div', { class: 'rec-panel' }, status, scriptBox, h('label', { class: 'small rec-speed' }, 'Scroll speed ', speed), liveBar, reviewBar));

    scriptBox.addEventListener('input', () => {
      prompter.firstChild.textContent = scriptBox.value;
      prompter.hidden = !scriptBox.value.trim();
    });

    async function startCamera() {
      stopStream();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1920 }, aspectRatio: { ideal: 9 / 16 }, frameRate: { ideal: 30 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        video.srcObject = stream;
        video.classList.toggle('mirror', facing === 'user');
        await video.play().catch(() => {});
        recBtn.disabled = false;
        status.textContent = 'Frame yourself, then press Record. A 3-second countdown gives you time.';
      } catch (e) {
        status.textContent = e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera and microphone for this site in the browser settings, then try again.' : `The camera didn't start: ${e.message}`;
      }
    }
    function stopStream() {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    function scrollPrompter() {
      const el = prompter;
      let last = performance.now();
      let pos = 0; // kept here: scrollTop rounds away moves of under a pixel per frame
      el.scrollTop = 0;
      const step = (t) => {
        pos += ((t - last) / 1000) * Number(speed.value);
        el.scrollTop = pos;
        last = t;
        scrollRaf = requestAnimationFrame(step);
      };
      scrollRaf = requestAnimationFrame(step);
    }
    async function countdown() {
      for (const n of [3, 2, 1]) {
        count.textContent = n;
        await new Promise((r) => setTimeout(r, 700));
      }
      count.textContent = '';
    }
    async function record() {
      if (recorder?.state === 'recording') {
        recorder.stop();
        return;
      }
      recBtn.disabled = true;
      flipBtn.disabled = true;
      await countdown();
      chunks = [];
      const type = pickType();
      recorder = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 8_000_000 } : undefined);
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = async () => {
        clearInterval(timer);
        cancelAnimationFrame(scrollRaf);
        recBtn.textContent = 'Record';
        recBtn.classList.remove('is-recording');
        const blob = new Blob(chunks, { type: recorder.mimeType || type || 'video/webm' });
        if (blob.size < 1000) {
          status.textContent = 'Nothing was recorded. Try again.';
          recBtn.disabled = false;
          flipBtn.disabled = false;
          return;
        }
        status.textContent = 'Getting the take ready…';
        take = await finishRecording(blob, `${title.replace(/[^\w -]+/g, '').trim() || 'recording'} ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}`);
        review.src = URL.createObjectURL(take);
        review.hidden = false;
        video.hidden = true;
        liveBar.hidden = true;
        reviewBar.hidden = false;
        status.textContent = `Take: ${fmt((Date.now() - started) / 1000)}. Watch it back, then use it or record again.`;
      };
      recorder.start(1000);
      started = Date.now();
      timer = setInterval(() => (clock.textContent = fmt((Date.now() - started) / 1000)), 250);
      if (!prompter.hidden) scrollPrompter();
      recBtn.disabled = false;
      recBtn.textContent = 'Stop';
      recBtn.classList.add('is-recording');
      status.textContent = 'Recording. Press Stop when you are done.';
    }
    function close(result) {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      cancelAnimationFrame(scrollRaf);
      if (recorder?.state === 'recording') {
        recorder.onstop = null;
        recorder.stop();
      }
      stopStream();
      if (review.src) URL.revokeObjectURL(review.src);
      dlg.close();
      dlg.remove();
      resolve(result);
    }

    recBtn.addEventListener('click', record);
    flipBtn.addEventListener('click', () => {
      facing = facing === 'user' ? 'environment' : 'user';
      startCamera();
    });
    againBtn.addEventListener('click', () => {
      take = null;
      URL.revokeObjectURL(review.src);
      review.removeAttribute('src');
      review.hidden = true;
      video.hidden = false;
      liveBar.hidden = false;
      reviewBar.hidden = true;
      recBtn.disabled = false;
      flipBtn.disabled = false;
      clock.textContent = '0:00';
      status.textContent = 'Ready when you are.';
    });
    useBtn.addEventListener('click', () => close(take));
    closeBtn.addEventListener('click', () => close(null));
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    startCamera();
  });
}
