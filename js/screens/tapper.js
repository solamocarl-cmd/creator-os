// "Watch and tap cuts" for a pasted link. The video plays in the platform's own embedded
// player; you tap CUT each time the shot changes.
//
// Timing:
// - TikTok's embedded player reports its playback time to the page. When those messages
//   arrive, taps are timed by the player itself, so pausing or buffering doesn't matter.
// - Otherwise (Instagram, Facebook, or a TikTok player that doesn't report), this page runs
//   its own clock. It starts when you tap the video to play it, or when you press Start.
//   It works with the video playing anywhere, even on another device.

import { h, toast } from '../ui.js';
import { formatSeconds } from '../time.js';
import { PLATFORMS, saveTappedAnalysis, analysisFromTaps } from '../links.js';

const TIKTOK_ORIGIN = 'https://www.tiktok.com';

function clockText(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

// TikTok player messages look like {type:'onCurrentTime', value:{currentTime, duration}}.
// They are read defensively: anything unexpected is ignored.
export function readPlayerMessage(data) {
  let d = data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  if (!d || typeof d !== 'object' || typeof d.type !== 'string') return null;
  const v = d.value;
  if (d.type === 'onCurrentTime') {
    const t = Number(typeof v === 'object' && v ? v.currentTime : v);
    const dur = Number(typeof v === 'object' && v ? v.duration : NaN);
    if (!Number.isFinite(t) || t < 0) return null;
    return { kind: 'time', t, duration: Number.isFinite(dur) && dur > 0 ? dur : null };
  }
  if (d.type === 'onStateChange') {
    const s = Number(typeof v === 'object' && v ? v.state ?? v.value : v);
    const states = { '-1': 'init', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' };
    return states[s] ? { kind: 'state', state: states[s] } : null;
  }
  if (d.type === 'onPlayerReady') return { kind: 'ready' };
  return null;
}

export function openTapper(asset) {
  return new Promise((resolve) => {
    const platform = PLATFORMS[asset.platform]?.name || 'the platform';
    const cuts = [];
    let mode = 'manual'; // 'manual' | 'player'
    // Manual clock
    let running = false;
    let startedAt = 0;
    let base = 0;
    let duration = null;
    // Player clock
    let pT = 0;
    let pAt = 0;
    let pPlaying = false;
    let pDuration = null;
    let pState = null;
    let armed = false; // second Escape discards taps
    let raf = 0;
    let done = false;

    const time = () => {
      if (mode === 'player') {
        const t = pPlaying ? pT + (performance.now() - pAt) / 1000 : pT;
        return pDuration ? Math.min(t, pDuration) : t;
      }
      return base + (running ? (performance.now() - startedAt) / 1000 : 0);
    };

    const iframe = h('iframe', {
      src: asset.embedUrl,
      title: `${platform} video: ${asset.title}`,
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
      // The app page may be cross-origin isolated (for the fast video converter); a
      // credentialless frame can still show the embed there.
      credentialless: true,
      class: 'tapper-frame',
    });
    const status = h('p', { class: 'tapper-status small', id: 'tap-status', 'aria-live': 'polite' });
    const clock = h('div', { class: 'tapper-clock mono', id: 'tap-clock', 'aria-label': 'Time' }, '0:00.0');
    const lenNote = h('span', { class: 'muted small', id: 'tap-length' });
    const startBtn = h('button', { class: 'btn', id: 'tap-start', type: 'button' }, 'Start clock');
    const endBtn = h('button', { class: 'btn', id: 'tap-end', type: 'button' }, 'Video ended');
    const resetBtn = h('button', { class: 'btn btn-small', id: 'tap-reset', type: 'button' }, 'Reset');
    const lengthInput = h('input', { type: 'number', min: '1', step: '0.1', id: 'tap-duration', inputmode: 'decimal', placeholder: 'e.g. 23.4' });
    const lengthField = h('label', { class: 'tapper-len small' }, 'Video length in seconds, if you know it ', lengthInput);
    const manualRow = h('div', { class: 'tapper-manual' }, startBtn, endBtn, resetBtn);
    const cutBtn = h('button', { class: 'tapper-cut', id: 'tap-cut', type: 'button', 'aria-describedby': 'tap-status' }, h('span', null, 'CUT'), h('small', null, 'tap at every cut · C'));
    const undoBtn = h('button', { class: 'btn btn-small', id: 'tap-undo', type: 'button' }, 'Undo last');
    const count = h('span', { class: 'tapper-count', id: 'tap-count' }, '0 cuts');
    const track = h('div', { class: 'tapper-track', role: 'list', 'aria-label': 'Tapped cuts. Click one to remove it.' });
    const head = h('div', { class: 'tapper-head' });
    track.append(head);
    const live = h('p', { class: 'muted small mono', id: 'tap-live' });
    const saveBtn = h('button', { class: 'btn btn-primary', id: 'tap-save', type: 'button' }, 'Save measurements');
    const cancelBtn = h('button', { class: 'btn', id: 'tap-cancel', type: 'button' }, 'Cancel');

    const dlg = h('dialog', { class: 'dlg tapper', 'aria-labelledby': 'tap-title' },
      h('div', { class: 'dlg-head' },
        h('h2', { id: 'tap-title' }, 'Watch and tap the cuts'),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', type: 'button', onclick: () => cancel() }, '×')),
      h('div', { class: 'tapper-body' },
        h('div', { class: 'tapper-player' },
          iframe,
          h('p', { class: 'muted small' }, 'Not showing? Private posts and some accounts block embedding. ',
            h('a', { href: asset.url, target: '_blank', rel: 'noopener noreferrer', id: 'tap-open' }, `Open it on ${platform}`),
            ' (another tab or your phone) and tap along here; press Start clock as it starts.')),
        h('div', { class: 'tapper-side' },
          h('p', { class: 'muted small' }, h('strong', null, asset.title), asset.author ? ` · ${asset.author}` : ''),
          status,
          h('div', { class: 'tapper-clockrow' }, clock, lenNote),
          manualRow,
          cutBtn,
          h('div', { class: 'tapper-row' }, count, undoBtn),
          track,
          live,
          lengthField)),
      h('div', { class: 'dlg-foot' }, cancelBtn, saveBtn));

    function setStatus(text) {
      status.textContent = text;
    }
    function manualStatus() {
      if (running) setStatus('Clock running. Tap CUT the moment the picture changes, and press Video ended when it finishes.');
      else if (base > 0) setStatus(duration ? 'Stopped. Save, or press Reset to time it again.' : 'Clock paused. Press Resume when the video plays again.');
      else setStatus(`Play the video: the clock starts when you tap it. If you play it somewhere else, press Start clock at the same moment.`);
    }
    function refreshButtons() {
      const player = mode === 'player';
      manualRow.hidden = player;
      lengthField.hidden = player;
      startBtn.textContent = running ? 'Pause clock' : base > 0 && !duration ? 'Resume clock' : 'Start clock';
      startBtn.disabled = !!duration && !running;
      endBtn.disabled = !(running || base > 0) || !!duration;
      undoBtn.disabled = !cuts.length;
    }

    function startClock() {
      if (running || duration) return;
      running = true;
      startedAt = performance.now();
      refreshButtons();
      manualStatus();
    }
    function pauseClock() {
      if (!running) return;
      base = time();
      running = false;
      refreshButtons();
      manualStatus();
    }
    function endClock() {
      if (mode !== 'manual') return;
      base = time();
      running = false;
      duration = base;
      refreshButtons();
      manualStatus();
    }
    function resetClock() {
      running = false;
      base = 0;
      duration = null;
      cuts.length = 0;
      paintTrack();
      refreshButtons();
      manualStatus();
    }

    function cut() {
      const t = time();
      if (mode === 'manual' && !running) {
        if (!base) startClock(); // first tap starts a stopped clock: the video is clearly playing
        else {
          setStatus(duration ? 'The video has ended. Press Reset to time it again.' : 'The clock is paused. Press Resume first.');
          return;
        }
      }
      if (mode === 'manual' && !base && t === 0) return; // started just now
      cuts.push(Number(t.toFixed(2)));
      cuts.sort((a, b) => a - b);
      navigator.vibrate?.(12);
      cutBtn.classList.remove('flash');
      void cutBtn.offsetWidth;
      cutBtn.classList.add('flash');
      armed = false;
      paintTrack();
      refreshButtons();
    }
    function undo() {
      if (!cuts.length) return;
      // Undo the most recent tap in time, which is the last one in play order.
      cuts.pop();
      paintTrack();
      refreshButtons();
    }

    function span() {
      return (mode === 'player' ? pDuration : duration) || Math.max(10, time() * 1.15, (cuts[cuts.length - 1] || 0) * 1.15);
    }
    function paintTrack() {
      const D = span();
      for (const el of [...track.querySelectorAll('.tapper-tick')]) el.remove();
      cuts.forEach((c, i) => {
        track.append(h('button', {
          class: 'tapper-tick', type: 'button', role: 'listitem', style: { left: `${Math.min(100, (c / D) * 100)}%` },
          title: `Cut ${i + 1} at ${clockText(c)}. Click to remove.`, 'aria-label': `Cut ${i + 1} at ${clockText(c)}, remove`,
          onclick: () => {
            const k = cuts.indexOf(c);
            if (k >= 0) cuts.splice(k, 1);
            paintTrack();
            refreshButtons();
            cutBtn.focus();
          },
        }));
      });
      count.textContent = `${cuts.length} cut${cuts.length === 1 ? '' : 's'}`;
      const known = (mode === 'player' ? pDuration : duration) || null;
      const total = known || time();
      if (cuts.length && total >= 1) {
        // Same rules as saving (double taps merged), so what you see is what gets saved.
        const a = analysisFromTaps({ assetId: asset.id, cuts, durationSec: Math.max(total, cuts[cuts.length - 1] + 0.2) });
        live.textContent = `${a.shotCount} shots · average ${a.avgShotSec.toFixed(2)}s · first cut ${a.firstCutSec?.toFixed(2) ?? '–'}s · shortest ${a.shortestShotSec.toFixed(2)}s${known ? '' : ' so far'}`;
      } else live.textContent = 'No cuts yet. A video with no cuts is saved as one continuous shot.';
    }

    function tick() {
      const t = time();
      clock.textContent = clockText(t);
      const D = span();
      head.style.left = `${Math.min(100, (t / D) * 100)}%`;
      const known = mode === 'player' ? pDuration : duration;
      lenNote.textContent = known ? `of ${formatSeconds(known)}` : '';
      raf = requestAnimationFrame(tick);
    }

    // Player sync (TikTok)
    function onMessage(e) {
      if (e.origin !== TIKTOK_ORIGIN || e.source !== iframe.contentWindow) return;
      const msg = readPlayerMessage(e.data);
      if (!msg) return;
      if (mode !== 'player') {
        if (msg.kind !== 'time') return;
        if (cuts.length && mode === 'manual') return; // already timing by hand: don't mix clocks
        mode = 'player';
        running = false;
        base = 0;
        duration = null;
        refreshButtons();
        setStatus(`Synced with ${platform}'s player: taps are timed by the video itself, so pausing or rewinding is fine. Play it and tap CUT at every cut.`);
      }
      if (msg.kind === 'time') {
        pT = msg.t;
        pAt = performance.now();
        if (msg.duration) pDuration = msg.duration;
      } else if (msg.kind === 'state') {
        pT = time();
        pAt = performance.now();
        pPlaying = msg.state === 'playing';
        pState = msg.state;
        if (msg.state === 'ended') {
          if (!pDuration) pDuration = pT;
          setStatus('Video ended. Save, or play it again to add cuts you missed (taps closer than a quarter second are merged).');
        }
      }
      // Time updates mean it's playing, unless the player said it's paused or over.
      if (msg.kind === 'time' && !pPlaying && pState !== 'paused' && pState !== 'ended') pPlaying = true;
      paintTrack();
    }
    // Pause interpolation if updates stop arriving (paused without a state message).
    const stall = setInterval(() => {
      if (mode === 'player' && pPlaying && performance.now() - pAt > 1500) {
        pT = time();
        pAt = performance.now();
        pPlaying = false;
      }
    }, 500);

    // Tapping the video (focus moves into the iframe) starts the manual clock.
    function onBlur() {
      setTimeout(() => {
        if (document.activeElement === iframe && mode === 'manual' && !running && !base && !done) startClock();
      }, 0);
    }

    function finish(value) {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      clearInterval(stall);
      removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey);
      removeEventListener('blur', onBlur);
      iframe.src = 'about:blank';
      dlg.close();
      dlg.remove();
      resolve(value);
    }
    function cancel() {
      finish(null);
    }

    async function save() {
      const typed = Number.parseFloat(lengthInput.value);
      let D;
      let clockKind = mode;
      if (mode === 'player') D = pDuration || time();
      else {
        if (running) endClock();
        D = Number.isFinite(typed) && typed >= 1 ? typed : duration || base;
        if (Number.isFinite(typed) && typed >= 1) clockKind = 'manual';
      }
      if (!(D >= 1)) {
        setStatus('Play the video and let the clock run (or type its length) before saving.');
        toast('Nothing timed yet.', 'error');
        return;
      }
      saveBtn.disabled = true;
      try {
        const a = await saveTappedAnalysis(asset, { cuts, durationSec: D, clock: clockKind });
        toast(cuts.length ? `Saved ${a.shotCount} shots from your taps` : 'No cuts tapped: saved as one continuous shot');
        finish(a);
      } catch (e) {
        toast(e.message, 'error', 6000);
        saveBtn.disabled = false;
      }
    }

    cutBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      cut();
    });
    cutBtn.addEventListener('click', (e) => {
      if (e.detail === 0) cut(); // keyboard (Enter/Space); pointer taps are handled on pointerdown
    });
    startBtn.onclick = () => (running ? pauseClock() : startClock());
    endBtn.onclick = endClock;
    resetBtn.onclick = resetClock;
    undoBtn.onclick = undo;
    saveBtn.onclick = save;
    cancelBtn.onclick = cancel;
    // On the document, not the dialog: removing a tick can drop focus to the page body.
    function onKey(e) {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'c') {
        e.preventDefault();
        cut();
      } else if (k === 'z' || k === 'backspace') {
        e.preventDefault();
        undo();
      } else if (k === 'p' && mode === 'manual') {
        e.preventDefault();
        running ? pauseClock() : startClock();
      }
    }
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (cuts.length && !armed) {
        armed = true;
        setStatus(`Press Esc again to close and discard your ${cuts.length} taps, or Save to keep them.`);
        return;
      }
      cancel();
    });

    document.addEventListener('keydown', onKey);
    addEventListener('message', onMessage);
    addEventListener('blur', onBlur);
    document.body.append(dlg);
    dlg.showModal();
    cutBtn.focus();
    refreshButtons();
    manualStatus();
    paintTrack();
    tick();
  });
}
