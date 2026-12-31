// A template's preview: its sample played with the real motion graphics (the same drawing as the
// editor's preview and the export: look.js and the animation sheets), over a stand-in of a
// person talking, or over one of your own videos. The picture cuts wide and close on each
// point and pushes in slowly, like the edit will.

import { previewTimeline, templateLook, posterSec } from './templates.js';
import { overlaysAt, drawOverlays, loadLookFonts, DEFAULT_LOOK } from './look.js';
import { loadAddon, addonsIn, onAddonReady } from './addons.js';
import { secondsToFrames } from './time.js';

const RATE = { num: 30, den: 1 };

// The stand-in's room, per niche: [top, bottom, glow, person, rim].
const SCENES = {
  fitness: ['#0d1215', '#1d272b', 'rgba(198,255,61,0.10)', '#06090a', 'rgba(198,255,61,0.35)'],
  motivation: ['#070a16', '#2a1424', 'rgba(255,122,47,0.24)', '#05060c', 'rgba(255,150,80,0.45)'],
  advice: ['#e7d8c6', '#bda792', 'rgba(255,236,200,0.6)', '#4b3a30', 'rgba(255,245,225,0.7)'],
};

function standIn(ctx, W, H, niche, sec) {
  const [top, bottom, glow, person, rim] = SCENES[niche] || SCENES.fitness;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // A soft light behind the head, and a few out-of-focus lights drifting.
  const r = ctx.createRadialGradient(W * 0.5, H * 0.38, 0, W * 0.5, H * 0.38, W * 0.8);
  r.addColorStop(0, glow);
  r.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = r;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 7; i++) {
    const x = ((i * 0.37 + sec * 0.012 * (i % 2 ? 1 : -1)) % 1 + 1) % 1;
    const y = 0.12 + ((i * 0.23) % 0.5);
    ctx.fillStyle = niche === 'advice' ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.arc(W * x, H * y, W * (0.05 + (i % 3) * 0.025), 0, Math.PI * 2);
    ctx.fill();
  }
  // The person: head and shoulders, breathing and nodding a little as they talk.
  const breathe = Math.sin(sec * 1.7) * H * 0.003;
  const nod = Math.sin(sec * 5.3) * Math.sin(sec * 1.3) * H * 0.004;
  const hx = W * 0.5;
  const hy = H * 0.43 + breathe + nod;
  ctx.save();
  ctx.shadowColor = rim;
  ctx.shadowBlur = W * 0.05;
  ctx.fillStyle = person;
  // Shoulders and chest: sloping shoulders, a little wider than the head, arms down the sides.
  const sy = H * 0.665 + breathe;
  ctx.beginPath();
  ctx.moveTo(W * 0.04, H);
  ctx.lineTo(W * 0.06, H * 0.84 + breathe);
  ctx.bezierCurveTo(W * 0.07, H * 0.74 + breathe, W * 0.16, sy, W * 0.36, sy - H * 0.02);
  ctx.lineTo(W * 0.43, sy - H * 0.045);
  ctx.lineTo(W * 0.57, sy - H * 0.045);
  ctx.lineTo(W * 0.64, sy - H * 0.02);
  ctx.bezierCurveTo(W * 0.84, sy, W * 0.93, H * 0.74 + breathe, W * 0.94, H * 0.84 + breathe);
  ctx.lineTo(W * 0.96, H);
  ctx.closePath();
  ctx.fill();
  // The neck, then the head (a little taller than wide, the jaw narrower).
  ctx.beginPath();
  ctx.moveTo(W * 0.445, hy + H * 0.05);
  ctx.lineTo(W * 0.43, sy - H * 0.035);
  ctx.lineTo(W * 0.57, sy - H * 0.035);
  ctx.lineTo(W * 0.555, hy + H * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(hx, hy - H * 0.088);
  ctx.bezierCurveTo(hx + W * 0.15, hy - H * 0.088, hx + W * 0.145, hy + H * 0.035, hx + W * 0.085, hy + H * 0.07);
  ctx.quadraticCurveTo(hx, hy + H * 0.1, hx - W * 0.085, hy + H * 0.07);
  ctx.bezierCurveTo(hx - W * 0.145, hy + H * 0.035, hx - W * 0.15, hy - H * 0.088, hx, hy - H * 0.088);
  ctx.fill();
  ctx.restore();
}

// A video drawn to fill the frame (cropped, centred).
function cover(ctx, W, H, v) {
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  if (!vw || !vh) return false;
  const s = Math.max(W / vw, H / vh);
  ctx.drawImage(v, (W - vw * s) / 2, (H - vh * s) / 2, vw * s, vh * s);
  return true;
}

function pictureFilter(p) {
  if (!p) return 'none';
  const b = 1 + (p.brightness || 0);
  const c = p.contrast || 1;
  const s = p.saturation ?? 1;
  return `brightness(${b.toFixed(3)}) contrast(${c.toFixed(3)}) saturate(${s.toFixed(3)})`;
}

export class TemplatePreview {
  /**
   * canvas: where it plays. template: from templates.js. brandAccent: your colour (else the
   * template's own). onTime(sec, total): called each frame it draws.
   */
  constructor(canvas, template, { brandAccent = null, onTime = null, spec = null } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.t = template;
    if (spec) {
      // Anything else that plays like a template: an editing style (style-preview.js).
      this.look = { ...DEFAULT_LOOK, ...spec.look };
      this.timeline = spec.timeline;
      this.total = spec.total;
      this.shots = spec.shots;
      this.zoomTo = spec.zoom;
      this.push = spec.push;
      this.niche = spec.niche;
      this.sec = spec.poster;
    } else {
      this.look = { ...DEFAULT_LOOK, emojis: false, ...templateLook(template, { brandAccent }) };
      if (brandAccent) this.look.accent = brandAccent;
      const p = previewTimeline(template, RATE);
      this.timeline = p.timeline;
      this.total = p.totalSec;
      this.shots = p.shots;
      this.niche = template.niche;
      this.sec = posterSec(template, RATE);
    }
    this.playing = false;
    this.video = null;
    this.onTime = onTime;
    this.raf = 0;
    this.last = 0;
    this.ready = Promise.all([loadLookFonts?.(), ...addonsIn(this.timeline).map((id) => loadAddon(id).catch(() => null))]).then(() => this.draw());
    this.off = onAddonReady(() => this.draw());
    this.draw();
  }

  /** Plays over one of your videos (a blob URL), or the stand-in with null. */
  async useVideo(url) {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video = null;
    }
    if (url) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.loop = true;
      v.preload = 'auto';
      v.src = url;
      this.video = v;
      await new Promise((res) => {
        v.addEventListener('loadeddata', res, { once: true });
        v.addEventListener('error', res, { once: true });
        setTimeout(res, 4000);
      });
      if (this.playing) v.play().catch(() => {});
      else v.currentTime = Math.min(this.sec, Math.max(0, (v.duration || 1) - 0.1));
      v.addEventListener('seeked', () => !this.playing && this.draw());
    }
    this.draw();
  }

  draw() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const sec = this.sec;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    // Wide and close in turn on each point, with a slow push in.
    let k = 0;
    while (k + 1 < this.shots.length && this.shots[k + 1] <= sec) k++;
    const zoom = (k % 2 ? (this.zoomTo || 1.16) : 1) + Math.min(0.05, (sec - this.shots[k]) * (this.push ?? 0.012));
    ctx.translate(W / 2, H * 0.42);
    ctx.scale(zoom, zoom);
    ctx.translate(-W / 2, -H * 0.42);
    ctx.filter = pictureFilter(this.look.picture);
    if (!(this.video && cover(ctx, W, H, this.video))) standIn(ctx, W, H, this.niche, sec);
    ctx.filter = 'none';
    const warm = this.look.picture?.warmth || 0;
    if (warm) {
      ctx.fillStyle = warm > 0 ? `rgba(255,140,40,${Math.min(0.2, warm)})` : `rgba(60,120,255,${Math.min(0.2, -warm)})`;
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
    const items = overlaysAt(this.timeline, secondsToFrames(sec, RATE), RATE);
    drawOverlays(ctx, W, H, items, { ...this.look, progress: sec / this.total });
    this.onTime?.(sec, this.total);
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.video?.play().catch(() => {});
    this.last = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      this.sec = (this.sec + Math.min(0.1, (now - this.last) / 1000)) % this.total;
      this.last = now;
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.video?.pause();
  }

  seek(sec) {
    this.sec = Math.max(0, Math.min(this.total - 0.01, sec));
    this.draw();
  }

  destroy() {
    this.pause();
    this.off?.();
    if (this.video) this.video.removeAttribute('src');
    this.video = null;
  }
}
