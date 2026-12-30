// The tracks, the way a phone editor shows them: the playhead stays in the middle and the
// tracks slide under it (swipe, or Shift+wheel, to move through the video; pinch or Ctrl+wheel
// to zoom). Shots show their pictures and their sound; music shows its sound. Tap a clip to
// pick it; a picked clip gets handles to trim it and can be dragged (on the main track, to
// another place in the order). Edges snap to the playhead and to other clips.

import { h } from '../ui.js';
import { framesToSeconds, secondsToFrames } from '../time.js';
import { trackInfo, clipEnd } from '../timeline.js';
import { trimClip, moveClip, moveMainClip, snapPoints, snapTo } from '../edit-ops.js';
import { grabFramesAt } from '../media.js';
import { get } from '../db.js';
import { clipGain, fadeAt, distorts, trackGain } from '../mix.js';

const LANE_H = { main: 58, broll: 40, graphics: 30, captions: 30, fx: 30, audio: 38 };
// Clips on the captions track drawn in their own Graphics lane.
const GRAPHIC_ROLES = new Set(['icon', 'big', 'chapter', 'title', 'cta', 'scene']);
const isGraphic = (c) => GRAPHIC_ROLES.has(c.role) || (!c.role && (c.title === 'Title card' || c.title === 'Call to action'));
const PPS_MIN = 6;
const PPS_MAX = 480;
const SNAP_PX = 9;

// Pictures and sound of each recording, made once per session and shared by every editor.
const strips = new Map(); // assetId -> { frames: [{ sec, url }] | null }
const peaks = new Map(); // assetId -> { rate, data: Float32Array } | null | 'loading'
const queue = [];
let pumping = false;
const listeners = new Set();
function changed() {
  for (const fn of listeners) fn();
}
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      await new Promise((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(r, { timeout: 600 }) : setTimeout(r, 60)));
      try {
        await job();
      } catch {}
      changed();
    }
  } finally {
    pumping = false;
  }
}
function stripOf(a) {
  if (!a || a.kind !== 'video' || !a.blobId || !(a.durationSec > 0)) return null;
  let s = strips.get(a.id);
  if (!s) {
    s = { frames: null };
    strips.set(a.id, s);
    queue.push(async () => {
      const n = Math.min(48, Math.max(4, Math.ceil(a.durationSec / 1.25)));
      const secs = Array.from({ length: n }, (_, i) => ((i + 0.5) * a.durationSec) / n);
      const got = await grabFramesAt(a, secs, 120).catch(() => []);
      s.frames = got.filter((g) => g.blob).map((g) => ({ sec: g.sec, url: URL.createObjectURL(g.blob) }));
    });
    pump();
  }
  return s.frames;
}
function peaksOf(a) {
  if (!a?.blobId || !(a.durationSec > 0) || a.durationSec > 1200) return null;
  const p = peaks.get(a.id);
  if (p !== undefined) return p === 'loading' ? null : p;
  peaks.set(a.id, 'loading');
  queue.push(async () => {
    try {
      const rec = await get('blobs', a.blobId);
      const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      if (!rec?.blob || !Ctx) throw new Error('no audio');
      const ctx = new Ctx(1, 8000, 8000);
      const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
      const ch = buf.getChannelData(0);
      const per = Math.max(1, Math.round(buf.sampleRate / 50)); // 50 peaks a second
      const data = new Float32Array(Math.ceil(ch.length / per));
      let top = 1e-6;
      for (let i = 0; i < data.length; i++) {
        let m = 0;
        for (let j = i * per, e = Math.min(ch.length, j + per); j < e; j++) m = Math.max(m, Math.abs(ch[j]));
        data[i] = m;
        top = Math.max(top, m);
      }
      for (let i = 0; i < data.length; i++) data[i] = Math.min(1, data[i] / top);
      peaks.set(a.id, { rate: buf.sampleRate / per, data, top });
    } catch {
      peaks.set(a.id, null);
    }
  });
  pump();
  return null;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const typingIn = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * opts: getTimeline(), getAssets(), rate, getSelected(), select(id), seek(frame), frame(),
 * playing(), pause(), apply(timeline, message, { select }), labelOf(track, clip),
 * onClipTap(track, clip), getMark(), split(), cutSide('left'|'right'), remove(), duplicate()
 */
export function createTrackView(opts) {
  const r = opts.rate;
  const fps = r.num / r.den;
  let pps = 0; // pixels a second; 0 until fitted
  let fitted = false;
  let dragging = null;
  let lastSet = -1;
  let paintQueued = false;

  const labels = h('div', { class: 'tv-labels', 'aria-hidden': 'true' });
  const content = h('div', { class: 'tv-content' });
  const viewport = h('div', { class: 'tl-scroll tv-viewport', tabindex: '0', 'aria-label': 'Tracks: swipe to move through the video, pinch to zoom' }, content);
  const playhead = h('div', { class: 'playhead tv-playhead', 'aria-hidden': 'true' });
  const snapLine = h('div', { class: 'tv-snapline', hidden: true });
  const tip = h('div', { class: 'tv-tip mono', hidden: true });
  const stage = h('div', { class: 'tv-stage' }, viewport, playhead, tip);
  const el = h('div', { class: 'tl tv' }, labels, stage);

  const zoomRange = h('input', { type: 'range', min: 0, max: 1000, value: 500, id: 'tv-zoom', class: 'tv-zoom', 'aria-label': 'Zoom the tracks' });
  const btn = (id, label, title, onclick) => h('button', { class: 'btn btn-small tv-btn', id, type: 'button', title, onclick }, label);
  const splitBtn = btn('tv-split', 'Split', 'Split at the playhead (S)', () => opts.split());
  const delBtn = btn('tv-delete', 'Delete', 'Delete the picked clip (Delete)', () => opts.remove());
  const dupBtn = btn('tv-duplicate', 'Duplicate', 'Duplicate the picked clip (Ctrl+D)', () => opts.duplicate());
  // Like CapCut: cut away the part of a clip before or after the playhead in one tap.
  const leftBtn = btn('tv-cut-left', '⇤ Delete left', 'Delete the part of the clip before the playhead (Q)', () => opts.cutSide('left'));
  const rightBtn = btn('tv-cut-right', 'Delete right ⇥', 'Delete the part of the clip after the playhead (W)', () => opts.cutSide('right'));
  const toolbar = h('div', { class: 'tv-toolbar', role: 'toolbar', 'aria-label': 'Edit the tracks' },
    splitBtn, leftBtn, rightBtn, delBtn, dupBtn,
    h('span', { class: 'tv-spacer' }),
    btn('tv-zoom-out', '−', 'Zoom out (-)', () => zoomBy(1 / 1.5)),
    zoomRange,
    btn('tv-zoom-in', '+', 'Zoom in (+)', () => zoomBy(1.5)),
    btn('tv-fit', 'Fit', 'Show the whole video', () => fit()));

  const totalSec = () => Math.max(0.5, framesToSeconds(Math.max(1, timelineEnd()), r));
  function timelineEnd() {
    let e = 1;
    for (const t of opts.getTimeline().tracks) for (const c of t.clips) e = Math.max(e, clipEnd(c));
    return e;
  }
  const pad = () => Math.max(40, Math.round(viewport.clientWidth / 2));
  const xOf = (frame) => pad() + (frame / fps) * pps;
  const frameAtScroll = () => clamp(Math.round((viewport.scrollLeft / pps) * fps), 0, timelineEnd());

  // Zoom: a log scale from PPS_MIN to PPS_MAX; the playhead stays put.
  const toRange = (p) => Math.round((Math.log(p / PPS_MIN) / Math.log(PPS_MAX / PPS_MIN)) * 1000);
  const fromRange = (v) => PPS_MIN * Math.pow(PPS_MAX / PPS_MIN, v / 1000);
  function setZoom(p) {
    const f = opts.frame();
    pps = clamp(p, PPS_MIN, PPS_MAX);
    zoomRange.value = String(toRange(pps));
    paint();
    scrollTo(f);
  }
  function zoomBy(k) {
    setZoom((pps || 40) * k);
  }
  function fit() {
    const w = Math.max(120, viewport.clientWidth - 24);
    setZoom(w / totalSec());
  }
  zoomRange.addEventListener('input', () => setZoom(fromRange(Number(zoomRange.value))));

  function scrollTo(frame) {
    const x = Math.round((frame / fps) * pps);
    lastSet = x;
    viewport.scrollLeft = x;
  }

  // Swiping the tracks moves the playhead (it stays in the middle; the video follows).
  let scrollRaf = 0;
  viewport.addEventListener('scroll', () => {
    if (dragging || Math.abs(viewport.scrollLeft - lastSet) <= 1) return;
    cancelAnimationFrame(scrollRaf);
    scrollRaf = requestAnimationFrame(() => {
      lastSet = viewport.scrollLeft;
      opts.seek(frameAtScroll());
    });
  }, { passive: true });
  viewport.addEventListener('pointerdown', () => opts.playing() && opts.pause(), { capture: true });
  viewport.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.0025));
    } else if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      viewport.scrollLeft += e.deltaY;
    }
  }, { passive: false });
  // Pinch to zoom.
  let pinch = null;
  viewport.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), pps };
  }, { passive: true });
  viewport.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    if (d > 10) setZoom(pinch.pps * (d / pinch.d));
  }, { passive: true });
  viewport.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinch = null;
  }, { passive: true });

  // ---- Painting ---------------------------------------------------------------------------
  function paint() {
    paintQueued = false;
    const tl = opts.getTimeline();
    const assets = opts.getAssets();
    if (!fitted && viewport.clientWidth > 0) {
      fitted = true;
      pps = clamp((Math.max(120, viewport.clientWidth - 24)) / totalSec(), PPS_MIN, PPS_MAX);
      zoomRange.value = String(toRange(pps));
    }
    if (!pps) pps = 40;
    const P = pad();
    const T = totalSec();
    const width = Math.ceil(P * 2 + T * pps);
    const sel = opts.getSelected();
    labels.replaceChildren(h('div', { class: 'tv-label-ruler' }));
    const rows = [];
    // Ruler: a mark every step, a time label on the bigger ones.
    const steps = [1 / fps, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const major = steps.find((s) => s * pps >= 64) || 600;
    const minor = steps.slice().reverse().find((s) => s < major && s * pps >= 10 && (major / s) % 1 < 1e-6) || major;
    const ruler = h('div', { class: 'tl-row tl-ruler tv-ruler', style: { width: `${width}px` } });
    for (let s = 0, i = 0; s <= T + 1e-6 && i < 4000; s += minor, i++) {
      const isMajor = Math.abs(s / major - Math.round(s / major)) < 1e-6;
      const label = !isMajor ? null : major < 1 ? `${Math.floor(s)}s ${Math.round((s % 1) * fps)}f` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      ruler.append(h('span', { class: `tick${isMajor ? ' major' : ''}`, style: { left: `${P + s * pps}px` } }, label ? h('i', { class: 'mono' }, label) : null));
    }
    ruler.addEventListener('click', (e) => {
      const x = e.clientX - content.getBoundingClientRect().left;
      opts.seek(clamp(Math.round(((x - P) / pps) * fps), 0, timelineEnd()));
    });
    rows.push(ruler);
    const addLane = (t, key, name, clips) => {
      labels.append(h('div', { class: `tl-label tv-label tv-label-${key}`, style: { height: `${LANE_H[key] || 34}px` } }, name));
      const quiet = (t.id === 'main' || t.id === 'audio') && trackGain(tl, t.id) === 0;
      const lane = h('div', { class: `tl-lane tv-lane tv-lane-${key}${quiet ? ' tv-lane-muted' : ''}`, dataset: { track: t.id }, style: { height: `${LANE_H[key] || 34}px` } });
      lane.addEventListener('click', (e) => {
        if (e.target === lane && sel) opts.select(null);
      });
      for (const c of clips) lane.append(clipEl(t, c, assets, sel, P, tl, clips));
      rows.push(h('div', { class: 'tl-row tv-row', style: { width: `${width}px` } }, lane));
    };
    for (const t of tl.tracks) {
      const info = trackInfo(t.id);
      if (t.id === 'captions') {
        // Like a phone editor: graphics (icons, big words, chapter cards, the title) get their
        // own lane over the captions, so each is easy to tap even where they overlap in time.
        const graphics = t.clips.filter(isGraphic);
        if (graphics.length) addLane(t, 'graphics', 'Graphics', graphics);
        addLane(t, 'captions', info.name, t.clips.filter((c) => !isGraphic(c)));
      } else addLane(t, t.id, info.name, t.clips);
    }
    const mark = opts.getMark?.();
    const overlay = h('div', { class: 'tl-row tl-overlay tv-overlay', style: { width: `${width}px` } }, h('div', { class: 'tl-lane-overlay' }, snapLine,
      mark ? h('div', { class: 'tl-mark', id: 'tl-mark', style: { left: `${xOf(mark.from)}px`, width: `${Math.max(3, ((mark.to - mark.from) / fps) * pps)}px` } }) : null));
    content.style.width = `${width}px`;
    content.replaceChildren(...rows, overlay);
    const f = findSel(tl, sel);
    const inside = f && opts.frame() > f.clip.start && opts.frame() < clipEnd(f.clip);
    const mainHere = tl.tracks.find((t) => t.id === 'main')?.clips.some((c) => opts.frame() > c.start && opts.frame() < clipEnd(c));
    splitBtn.disabled = !(inside || (!f && mainHere));
    delBtn.disabled = !f;
    dupBtn.disabled = !f;
    if (!dragging) scrollTo(opts.frame());
  }
  function findSel(tl, id) {
    if (!id) return null;
    for (const t of tl.tracks) {
      const c = t.clips.find((x) => x.id === id);
      if (c) return { track: t, clip: c };
    }
    return null;
  }
  function schedulePaint() {
    if (paintQueued || dragging) return;
    paintQueued = true;
    requestAnimationFrame(() => paintQueued && paint());
  }
  listeners.add(schedulePaint);

  function clipEl(t, c, assets, sel, P, tl, siblings = t.clips) {
    const a = c.assetId ? assets.get(c.assetId) : null;
    const left = P + (c.start / fps) * pps;
    const w = Math.max(4, (c.duration / fps) * pps);
    const isSel = c.id === sel;
    const label = opts.labelOf(t, c);
    const overlap = siblings.some((o) => o !== c && o.start < clipEnd(c) && c.start < clipEnd(o));
    const node = h('button', {
      class: `clip clip-${t.id} tv-clip${isSel ? ' selected' : ''}${overlap ? ' overlap' : ''}${trackInfo(t.id).media && !c.assetId ? ' placeholder' : ''}${c.role ? ` role-${c.role}` : ''}`,
      type: 'button',
      dataset: { id: c.id },
      style: { left: `${left}px`, width: `${w}px` },
      title: label,
      'aria-pressed': String(isSel),
    });
    // Pictures along a shot.
    if ((t.id === 'main' || t.id === 'broll') && a) {
      const frames = stripOf(a);
      if (frames?.length) {
        const H = (LANE_H[t.id] || 40) - (t.id === 'main' ? 16 : 0);
        const tileW = clamp(Math.round(H * ((a.width || 16) / (a.height || 9))), 22, 96);
        const n = Math.min(160, Math.ceil(w / tileW));
        const ar = a.rate || r;
        const in0 = framesToSeconds(c.srcIn || 0, ar);
        const strip = h('span', { class: 'tv-strip', style: { height: `${H}px` } });
        for (let i = 0; i < n; i++) {
          const sec = in0 + ((i + 0.5) * tileW) / pps;
          let best = frames[0];
          for (const fr of frames) if (Math.abs(fr.sec - sec) < Math.abs(best.sec - sec)) best = fr;
          strip.append(h('img', { src: best.url, alt: '', draggable: 'false', style: { left: `${i * tileW}px`, width: `${tileW}px` } }));
        }
        node.append(strip);
      }
    }
    // Its sound, under the pictures of a shot and along music and audio.
    if ((t.id === 'main' || t.id === 'audio') && a) {
      const pk = peaksOf(a);
      if (pk) {
        const Hh = t.id === 'main' ? 16 : (LANE_H.audio - 4);
        const cw = Math.min(Math.round(w), 4000);
        const cv = h('canvas', { class: 'tv-wave', width: cw, height: Hh * 2, style: { width: `${cw}px`, height: `${Hh}px` } });
        const g = cv.getContext('2d');
        if (g) {
          // The waveform follows the mixer: louder is taller, fades taper it, and it turns red
          // where the sound is loud enough to distort.
          const gain = clipGain(tl, t.id, c);
          const durS = framesToSeconds(c.duration, r);
          const ar = a.rate || r;
          const in0 = framesToSeconds(c.srcIn || 0, ar);
          let hot = false;
          for (let x = 0; x < cw; x += 2) {
            const at = (x * (w / cw)) / pps;
            const v = pk.data[Math.min(pk.data.length - 1, Math.max(0, Math.round((in0 + at) * pk.rate)))] || 0;
            const k = gain * fadeAt(c, at, durS);
            const red = distorts(v * (pk.top || 1), k);
            hot ||= red;
            g.fillStyle = red ? 'rgba(255,82,82,0.95)' : 'rgba(255,255,255,0.75)';
            const bh = Math.max(1, Math.min(1, v * k) * (Hh * 2 - 2));
            g.fillRect(x, (Hh * 2 - bh) / 2, 1.5, bh);
          }
          if (hot) node.classList.add('tv-hot');
        }
        node.append(cv);
      }
    }
    node.append(h('span', { class: 'tv-name' }, label));
    if (isSel) {
      node.append(h('span', { class: 'tv-h tv-h-in', dataset: { edge: 'in' }, 'aria-label': 'Trim the start' }), h('span', { class: 'tv-h tv-h-out', dataset: { edge: 'out' }, 'aria-label': 'Trim the end' }));
      node.append(h('span', { class: 'tv-dur mono' }, `${framesToSeconds(c.duration, r).toFixed(1)}s`));
    }
    node.addEventListener('pointerdown', (e) => onClipDown(e, t, c, node, tl));
    node.addEventListener('click', (e) => {
      if (node.dataset.dragged) {
        delete node.dataset.dragged;
        e.preventDefault();
        return;
      }
      opts.onClipTap(t, c);
    });
    return node;
  }

  // ---- Trim and move ----------------------------------------------------------------------
  function onClipDown(e, t, c, node, tl) {
    if (e.button > 0) return;
    const edge = e.target.dataset?.edge || null;
    const isSel = c.id === opts.getSelected();
    if (!isSel && !edge) return; // a tap picks it; a swipe moves through the video
    e.preventDefault();
    e.stopPropagation();
    try {
      node.setPointerCapture?.(e.pointerId);
    } catch {}
    const x0 = e.clientX;
    const startF = c.start;
    const endF = clipEnd(c);
    const pts = snapPoints(tl, { exceptId: c.id, playhead: opts.frame() });
    const tol = Math.max(1, Math.round((SNAP_PX / pps) * fps));
    const head = opts.frame();
    let moved = false;
    let to = null;
    let snapped = null;
    dragging = { id: c.id };
    const P = pad();
    const mainClips = t.id === 'main' ? tl.tracks.find((x) => x.id === 'main').clips : null;
    const onMove = (ev) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      const df = Math.round((dx / pps) * fps);
      let s = null;
      if (edge === 'in') {
        to = startF + df;
        s = snapTo(to, pts, tol);
        if (s != null) to = s;
        to = Math.min(to, endF - 3);
        if (t.id === 'main') {
          // The shot stays in place on the main track; show how much comes off.
          const w = Math.max(4, ((endF - to) / fps) * pps);
          node.style.width = `${w}px`;
        } else {
          node.style.left = `${P + (Math.max(0, to) / fps) * pps}px`;
          node.style.width = `${Math.max(4, ((endF - Math.max(0, to)) / fps) * pps)}px`;
        }
        showTip(ev, `${framesToSeconds(endF - to, r).toFixed(2)}s`);
        opts.preview?.(Math.max(0, to));
      } else if (edge === 'out') {
        to = endF + df;
        s = snapTo(to, pts, tol);
        if (s != null) to = s;
        to = Math.max(to, startF + 3);
        node.style.width = `${Math.max(4, ((to - startF) / fps) * pps)}px`;
        showTip(ev, `${framesToSeconds(to - startF, r).toFixed(2)}s`);
        opts.preview?.(Math.max(0, to - 1));
      } else if (t.id === 'main') {
        node.style.transform = `translateX(${dx}px)`;
        node.classList.add('dragging');
        // Where it would go in the order.
        const mid = (startF + endF) / 2 + df;
        to = mainClips.filter((o) => o.id !== c.id && (o.start + clipEnd(o)) / 2 < mid).length;
        showTip(ev, `Move to place ${to + 1}`);
      } else {
        to = Math.max(0, startF + df);
        const sStart = snapTo(to, pts, tol);
        const sEnd = snapTo(to + c.duration, pts, tol);
        if (sStart != null) s = to = sStart;
        else if (sEnd != null) {
          s = sEnd;
          to = sEnd - c.duration;
        }
        to = Math.max(0, to);
        node.style.left = `${P + (to / fps) * pps}px`;
        showTip(ev, `${framesToSeconds(to, r).toFixed(2)}s`);
      }
      if (s !== snapped) {
        snapped = s;
        if (s != null) navigator.vibrate?.(6);
      }
      snapLine.hidden = s == null;
      if (s != null) snapLine.style.left = `${P + (s / fps) * pps}px`;
    };
    const onUp = async () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
      snapLine.hidden = true;
      tip.hidden = true;
      dragging = null;
      if (!moved || to == null) {
        paint();
        return;
      }
      node.dataset.dragged = '1';
      const cur = opts.getTimeline();
      const ctx = { rate: r, assets: opts.getAssets() };
      if (edge) {
        const next = trimClip(cur, c.id, edge, to, ctx);
        opts.seek(head);
        await opts.apply(next, edge === 'in' ? 'Trimmed the start' : 'Trimmed the end', { select: c.id });
      } else if (t.id === 'main') {
        await opts.apply(moveMainClip(cur, c.id, to), 'Moved the shot', { select: c.id });
      } else {
        await opts.apply(moveClip(cur, c.id, to), 'Moved', { select: c.id });
      }
    };
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
  }
  function showTip(ev, text) {
    tip.hidden = false;
    tip.textContent = text;
    const sr = stage.getBoundingClientRect();
    tip.style.left = `${clamp(ev.clientX - sr.left, 30, sr.width - 30)}px`;
  }

  // ---- Keys ---------------------------------------------------------------------------------
  function onKey(e) {
    if (typingIn(e.target) || e.altKey || !document.body.contains(el)) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    if ((k === 's' && !mod) || (k.toLowerCase() === 'b' && mod)) {
      if (splitBtn.disabled) return;
      e.preventDefault();
      opts.split();
    } else if ((k === 'q' || k === 'w') && !mod) {
      if (leftBtn.disabled) return;
      e.preventDefault();
      opts.cutSide(k === 'q' ? 'left' : 'right');
    } else if ((k === 'Delete' || k === 'Backspace') && !mod && opts.getSelected()) {
      e.preventDefault();
      opts.remove();
    } else if (k.toLowerCase() === 'd' && mod && opts.getSelected()) {
      e.preventDefault();
      opts.duplicate();
    } else if ((k === '+' || k === '=') && !mod) {
      e.preventDefault();
      zoomBy(1.5);
    } else if (k === '-' && !mod) {
      e.preventDefault();
      zoomBy(1 / 1.5);
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !mod && !(e.target instanceof HTMLButtonElement && e.target.getAttribute('role') === 'tab')) {
      e.preventDefault();
      const step = e.shiftKey ? Math.round(fps) : 1;
      opts.seek(clamp(opts.frame() + (k === 'ArrowLeft' ? -step : step), 0, timelineEnd()));
    }
  }
  document.addEventListener('keydown', onKey);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedulePaint()) : null;
  ro?.observe(viewport);

  const api = {
    el,
    toolbar,
    paint,
    /** The playhead moved (playback or a seek): slide the tracks under it. */
    setTime(frame) {
      if (!dragging && pps) scrollTo(frame);
      const f = findSel(opts.getTimeline(), opts.getSelected());
      const inside = f && frame > f.clip.start && frame < clipEnd(f.clip);
      const mainHere = opts.getTimeline().tracks.find((t) => t.id === 'main')?.clips.some((c) => frame > c.start && frame < clipEnd(c));
      splitBtn.disabled = !(inside || (!f && mainHere));
      // Delete left / right work on the picked clip, or else on the shot under the playhead.
      leftBtn.disabled = rightBtn.disabled = !(inside || mainHere);
    },
    /** The frame on the timeline under a point on screen (for files dropped on the tracks). */
    frameAtClientX(x) {
      const left = content.getBoundingClientRect().left;
      return clamp(Math.round(((x - left - pad()) / pps) * fps), 0, Number.MAX_SAFE_INTEGER);
    },
    /** Where a frame is on screen (tests and drop hints). */
    clientXOfFrame(frame) {
      return content.getBoundingClientRect().left + xOf(frame);
    },
    zoom: () => pps,
    setZoom,
    fit,
    destroy() {
      document.removeEventListener('keydown', onKey);
      listeners.delete(schedulePaint);
      ro?.disconnect();
    },
  };
  el.trackView = api;
  return api;
}
