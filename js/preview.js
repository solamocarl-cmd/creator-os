// Timeline preview on a canvas. Uses the same frame layout as the in-browser renderer and
// the render worker (cover-fit, punch-in, caption placement).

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

// One frame of the edit: black background, the top picture cover-fitted with its punch-in,
// then captions. Shared by the preview and the in-browser renderer so they match.
export function drawComposite(ctx, W, H, src, zoom, captions) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (src) {
    const z = Math.max(1, zoom || 1);
    const scale = Math.max((W * z) / src.width, (H * z) / src.height);
    const dw = src.width * scale;
    const dh = src.height * scale;
    ctx.drawImage(src.image, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }
  for (const c of captions || []) {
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

export class TimelinePlayer {
  constructor({ canvas, project, timeline, assets, onTime }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.project = project;
    this.timeline = timeline;
    this.assets = assets;
    this.onTime = onTime || (() => {});
    // statusFor(assetId) -> { title, detail, p } shown over a clip whose picture isn't there
    // (a video being converted so this browser can show it), or null.
    this.statusFor = () => null;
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
      const { ctx } = this.audio;
      const src = ctx.createMediaElementSource(rec.el);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(ctx.destination);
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
    this.audio = { ctx };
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
    const v = top ? this.els.get(top.assetId)?.el : null;
    const shows = !!(v && v.videoWidth);
    drawComposite(this.ctx, this.canvas.width, this.canvas.height, shows ? { image: v, width: v.videoWidth, height: v.videoHeight } : null, top?.zoom, captions);
    const msg = top && !shows ? this.statusFor(top.assetId) : null;
    if (msg) this.drawMessage(msg);
  }

  // A note in the middle of the frame, with a progress bar when p is given.
  drawMessage({ title, detail = '', p = null }) {
    const { ctx } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const size = Math.max(11, Math.round(Math.min(W, H) * 0.05));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const lines = wrapCaption(ctx, title, W * 0.8);
    let y = H * 0.42 - ((lines.length - 1) * size * 1.25) / 2;
    ctx.fillStyle = '#fff';
    for (const l of lines) {
      ctx.fillText(l, W / 2, y);
      y += size * 1.25;
    }
    if (p !== null) {
      const bw = W * 0.6;
      const bh = Math.max(4, Math.round(size * 0.35));
      const bx = (W - bw) / 2;
      const by = y + size * 0.2;
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = '#ffd34d';
      ctx.fillRect(bx, by, (bw * Math.max(0, Math.min(100, p))) / 100, bh);
      y = by + bh + size;
    }
    if (detail) {
      ctx.font = `400 ${Math.round(size * 0.8)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (const l of wrapCaption(ctx, detail, W * 0.84)) {
        ctx.fillText(l, W / 2, y);
        y += size;
      }
    }
    ctx.restore();
  }

  // Draws the current frame again (e.g. when a conversion's progress changes) while paused.
  redraw() {
    if (this.playing) return;
    const { top, captions } = this.plan(this.frame);
    this.draw(top, captions);
  }

  // A video's file was replaced (converted so it plays): load the new one in place.
  async replaceAsset(asset) {
    this.assets.set(asset.id, asset);
    const rec = this.els.get(asset.id);
    if (rec) {
      rec.el.pause();
      rec.el.removeAttribute('src');
      rec.el.load();
      rec.gain?.disconnect();
      this.els.delete(asset.id);
    }
    await this.syncAssets();
    const el = this.els.get(asset.id)?.el;
    if (el && el.readyState < 1) {
      await new Promise((res) => {
        el.addEventListener('loadedmetadata', res, { once: true });
        el.addEventListener('error', res, { once: true });
        setTimeout(res, 3000);
      });
    }
    if (!this.playing) await this.seek(this.frame);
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
