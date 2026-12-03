// Timeline preview on a canvas. Matches the render worker's layout (cover-fit, punch-in,
// caption placement) so what you see is close to what the worker renders. It can also
// record a real-time draft with MediaRecorder.

import { blobUrl } from './db.js';
import { framesToSeconds, secondsToFrames, aspectSize } from './time.js';
import { timelineDuration, activeClipsAt, sourceSecondsAt } from './timeline.js';

export function wrapCaption(ctx, text, maxWidth) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (!line || ctx.measureText(test).width <= maxWidth) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

export class TimelinePlayer {
  constructor({ canvas, project, timeline, assets, onTime }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.project = project;
    this.timeline = timeline;
    this.assets = assets;
    this.onTime = onTime || (() => {});
    this.frame = 0;
    this.playing = false;
    this.els = new Map();
    this.audio = null;
    this.total = Math.max(1, timelineDuration(timeline));
    this.setSize(360);
  }

  setSize(shortEdge) {
    const { width, height } = aspectSize(this.project.aspect, shortEdge);
    this.canvas.width = width;
    this.canvas.height = height;
  }

  async load() {
    await this.syncAssets();
    await this.seek(0);
  }

  // Create media elements for any asset the timeline uses that isn't loaded yet.
  async syncAssets() {
    const ids = new Set(this.timeline.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
    for (const id of ids) {
      if (this.els.has(id)) continue;
      const a = this.assets.get(id);
      if (!a?.blobId) continue;
      const url = await blobUrl(a.blobId);
      if (!url) continue;
      const el = document.createElement(a.kind === 'audio' ? 'audio' : 'video');
      el.preload = 'auto';
      el.playsInline = true;
      el.src = url;
      el.muted = false;
      el.volume = 1;
      const rec = { el, asset: a, gain: null };
      this.els.set(id, rec);
      if (this.audio) this.route(rec);
    }
  }

  async update(timeline, assets) {
    this.timeline = timeline;
    if (assets) this.assets = assets;
    this.total = Math.max(1, timelineDuration(timeline));
    if (this.frame > this.total) this.frame = 0;
    await this.syncAssets();
    if (!this.playing) await this.seek(this.frame);
  }

  route(rec) {
    try {
      const { ctx, dest } = this.audio;
      const src = ctx.createMediaElementSource(rec.el);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(ctx.destination);
      gain.connect(dest);
      rec.gain = gain;
    } catch (e) {
      console.warn('Audio routing failed', e);
    }
  }

  ensureAudio() {
    if (this.audio) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.audio = { ctx, dest: ctx.createMediaStreamDestination() };
    for (const rec of this.els.values()) this.route(rec);
  }

  // Which element plays what at a frame.
  plan(frame) {
    const active = activeClipsAt(this.timeline, frame);
    const r = this.project.rate;
    const want = new Map();
    const visual = [...(active.main || []), ...(active.broll || [])].filter((c) => c.assetId && this.els.has(c.assetId));
    const top = visual[visual.length - 1] || null;
    for (const c of visual) {
      const rec = this.els.get(c.assetId);
      const t = sourceSecondsAt(c, frame, r, rec.asset.rate);
      const isMain = (active.main || []).includes(c);
      want.set(c.assetId, { t, volume: isMain ? c.volume ?? 1 : 0, clip: c });
    }
    for (const c of active.audio || []) {
      if (!c.assetId || !this.els.has(c.assetId)) continue;
      const rec = this.els.get(c.assetId);
      const prev = want.get(c.assetId);
      want.set(c.assetId, { t: sourceSecondsAt(c, frame, r, rec.asset.rate), volume: (prev?.volume || 0) + (c.volume ?? 1), clip: c });
    }
    return { want, top, captions: (active.captions || []).filter((c) => String(c.text || '').trim()) };
  }

  draw(top, captions) {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (top) {
      const v = this.els.get(top.assetId)?.el;
      if (v && v.videoWidth) {
        const z = Math.max(1, top.zoom || 1);
        const scale = Math.max((W * z) / v.videoWidth, (H * z) / v.videoHeight);
        const dw = v.videoWidth * scale;
        const dh = v.videoHeight * scale;
        ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
    }
    for (const c of captions) {
      const size = Math.round(Math.min(W, H) * 0.068);
      ctx.font = `700 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textBaseline = 'top';
      const lines = wrapCaption(ctx, c.text, W * 0.86);
      const lineH = Math.round(size * 1.3);
      const pad = Math.round(size * 0.28);
      const blockTop = Math.round(H * 0.7 - (lines.length * lineH) / 2);
      lines.forEach((line, j) => {
        const w = ctx.measureText(line).width;
        const x = (W - w) / 2;
        const y = blockTop + j * lineH;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x - pad, y - pad, w + pad * 2, size + pad * 2);
        ctx.fillStyle = '#fff';
        ctx.fillText(line, x, y);
      });
    }
  }

  async seek(frame) {
    this.frame = Math.max(0, Math.min(frame, this.total - 1));
    const { want, top, captions } = this.plan(this.frame);
    const waits = [];
    for (const [id, w] of want) {
      const el = this.els.get(id).el;
      if (Math.abs(el.currentTime - w.t) > 0.02) {
        waits.push(new Promise((res) => {
          const done = () => res();
          el.addEventListener('seeked', done, { once: true });
          setTimeout(done, 1500);
        }));
        el.currentTime = w.t;
      }
    }
    await Promise.all(waits);
    this.draw(top, captions);
    this.onTime(this.frame);
  }

  async play() {
    if (this.playing) return;
    this.ensureAudio();
    await this.audio?.ctx.resume().catch(() => {});
    if (this.frame >= this.total - 1) await this.seek(0);
    this.playing = true;
    this.clock0 = performance.now() - framesToSeconds(this.frame, this.project.rate) * 1000;
    const tick = () => {
      if (!this.playing) return;
      const sec = (performance.now() - this.clock0) / 1000;
      const f = secondsToFrames(sec, this.project.rate, 'floor');
      if (f >= this.total) {
        this.pause();
        this.frame = this.total - 1;
        this.onTime(this.frame);
        this.onEnd?.();
        return;
      }
      this.frame = f;
      const { want, top, captions } = this.plan(f);
      for (const [id, rec] of this.els) {
        const w = want.get(id);
        if (w) {
          if (Math.abs(rec.el.currentTime - w.t) > 0.25) rec.el.currentTime = w.t;
          if (rec.el.paused) rec.el.play().catch(() => {});
          if (rec.gain) rec.gain.gain.value = w.volume;
        } else {
          if (!rec.el.paused) rec.el.pause();
          if (rec.gain) rec.gain.gain.value = 0;
        }
      }
      this.draw(top, captions);
      this.onTime(f);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const rec of this.els.values()) {
      rec.el.pause();
      if (rec.gain) rec.gain.gain.value = 0;
    }
  }

  static recordingType() {
    if (typeof MediaRecorder === 'undefined') return null;
    // H.264 MP4 plays almost everywhere; WebM next. A bare "video/mp4" may hold VP9, which
    // many players can't open, so it is the last resort.
    for (const t of ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']) {
      if (MediaRecorder.isTypeSupported(t)) return t;
    }
    return null;
  }

  // Real-time draft render. Plays the whole timeline once while recording the canvas.
  async record(onProgress = () => {}) {
    const type = TimelinePlayer.recordingType();
    if (!type || !this.canvas.captureStream) throw new Error('This browser cannot record video. Use the render worker instead.');
    this.pause();
    const prevShort = Math.min(this.canvas.width, this.canvas.height);
    this.setSize(720);
    this.ensureAudio();
    await this.seek(0);
    const fps = Math.min(60, Math.round(this.project.rate.num / this.project.rate.den));
    const stream = this.canvas.captureStream(fps);
    for (const t of this.audio?.dest.stream.getAudioTracks() || []) stream.addTrack(t);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((res) => (rec.onstop = res));
    const origOnTime = this.onTime;
    this.onTime = (f) => {
      origOnTime(f);
      onProgress(f / this.total);
    };
    rec.start(1000);
    await new Promise((resolve) => {
      this.onEnd = resolve;
      this.play();
    });
    this.onEnd = null;
    this.onTime = origOnTime;
    rec.stop();
    await stopped;
    this.setSize(prevShort);
    await this.seek(0);
    return new Blob(chunks, { type: type.split(';')[0] });
  }

  destroy() {
    this.pause();
    for (const rec of this.els.values()) {
      rec.el.removeAttribute('src');
      rec.el.load();
    }
    this.els.clear();
    this.audio?.ctx.close().catch(() => {});
  }
}
