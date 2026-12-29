// Turns an exported Creator OS package into an FFmpeg command. Pure: no file or process access.

import { framesToSeconds, aspectSize, visiblePart, shotFraming, isSplit, splitHeight, splitTop } from '../js/time.js';
import { stableStringify } from '../js/timeline.js';
import { DEFAULT_LOOK, inkOn, captionPlace } from '../js/look.js';
import { pictureFilter } from '../js/picture.js';
import { voiceClean, voiceFilters } from '../js/voice.js';
import { clipGain, fadesOf } from '../js/mix.js';
import { createHash } from 'node:crypto';

export const DEFAULT_SETTINGS = {
  crf: 20,
  preset: 'medium',
  audioBitrate: '192k',
  loudnessTarget: -14,
  truePeak: -1.5,
};

const even = (n) => Math.max(2, Math.ceil(n / 2) * 2);
const sec = (frames, rate) => Number(framesToSeconds(frames, rate).toFixed(6));

export function renderKey(pkg, settings) {
  const h = createHash('sha256');
  h.update(stableStringify({
    timeline: pkg.timeline,
    settings,
    assets: (pkg.assets || []).map((a) => ({ id: a.id, size: a.size, rate: a.rate })),
  }));
  return h.digest('hex');
}

export function wrapText(text, maxChars) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if ((line + ' ' + w).length <= maxChars) line += ' ' + w;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

/**
 * pkg: parsed project.json
 * media: Map(assetId -> { path, hasAudio })
 * opts: { settings, fontFile: relative font name or null, captionFile: (i, j) => relative name,
 *         overlay: path of the app-drawn captions' concat list (overlay/overlay.ffconcat) or null }
 * returns { args, captionFiles: [{ name, text }], totalFrames, width, height, warnings }
 */
export function buildPlan(pkg, media, opts = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...(opts.settings || {}) };
  const rate = pkg.timeline.rate || pkg.project.rate;
  const R = `${rate.num}/${rate.den}`;
  const { width: W, height: H } = pkg.project.width && pkg.project.height
    ? { width: pkg.project.width, height: pkg.project.height }
    : aspectSize(pkg.timeline.aspect || pkg.project.aspect || '9:16');
  const fit = pkg.timeline.fit || pkg.project.fit || 'fill';
  const tracks = Object.fromEntries(pkg.timeline.tracks.map((t) => [t.id, t.clips]));

  // One clip's picture as a full W×H frame, placed like the app's preview: the visible part
  // of the source, scaled, on black (bars) or on a blurred copy of itself.
  const FRAME = { W, H };
  // dims: the area it fills (the whole frame, or the top half of a split screen).
  function clipPicture(input, timed, asset, framing, label, clip = null, dims = null) {
    const { W, H } = dims || FRAME;
    const sw = Number(asset.width) || 0;
    const sh = Number(asset.height) || 0;
    const z = Math.max(1, Number(framing.zoom) || 1);
    if (!sw || !sh) {
      // Size unknown: cover the frame, centred (the old behaviour).
      return [`[${input}]${timed},scale=${even(W * z)}:${even(H * z)}:force_original_aspect_ratio=increase,crop=${W}:${H}[${label}]`];
    }
    const p = visiblePart(sw, sh, W, H, framing);
    const ev = (n) => Math.max(2, Math.round(n / 2) * 2);
    const w = Math.min(W, ev(p.rect.w));
    const hh = Math.min(H, ev(p.rect.h));
    const x = Math.min(W - w, Math.max(0, Math.round(p.rect.x / 2) * 2));
    const y = Math.min(H - hh, Math.max(0, Math.round(p.rect.y / 2) * 2));
    // ffmpeg turns phone videos upright first, so crop in upright source pixels.
    const crop = `crop=${p.crop.width}:${p.crop.height}:${p.crop.left}:${p.crop.top},scale=${w}:${hh}`;
    // The push-in (time.js pushScale/pushRect): closer about the person through the shot, on a
    // picture that fills the frame. The frame grows each frame and is cut back to W×H around
    // the point, so the face stays where it is and gets bigger, as in the app.
    if (framing.push > 0 && clip && w === W && hh === H) {
      const T0 = sec(clip.start, rate);
      const D = Math.max(1e-3, Number(sec(clip.duration, rate)));
      const p = `clip((t-${T0})/${D},0,1)`;
      const S = `(1+${framing.push}*${p}*${p}*(3-2*${p}))`;
      const px = framing.point?.x ?? 0.5;
      const py = framing.point?.y ?? 0.5;
      return [`[${input}]${timed},${crop},scale=w='2*trunc(${W}*${S}/2)':h='2*trunc(${H}*${S}/2)':eval=frame,crop=${W}:${H}:x='${px}*(iw-ow)':y='${py}*(ih-oh)',setsar=1[${label}]`];
    }
    if (framing.fit !== 'blur' || (w === W && hh === H)) {
      return [`[${input}]${timed},${crop},pad=${W}:${H}:${x}:${y}:black[${label}]`];
    }
    const blur = Math.max(2, Math.round(Math.min(W, H) / 40));
    return [
      `[${input}]${timed},split=2[${label}bg0][${label}fg0]`,
      `[${label}bg0]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=${blur}:3,lutyuv=y=val*0.65[${label}bg]`,
      `[${label}fg0]${crop}[${label}fg]`,
      `[${label}bg][${label}fg]overlay=${x}:${y}:format=auto,format=yuv420p[${label}]`,
    ];
  }
  const assetById = new Map((pkg.assets || []).map((a) => [a.id, a]));
  const warnings = [];

  const allClips = Object.values(tracks).flat();
  const mainClips = tracks.main || [];
  const totalFrames = Math.max(0, ...mainClips.map((c) => c.start + c.duration));
  if (!totalFrames) throw new Error('The main track is empty, so there is nothing to render.');
  const overrun = allClips.filter((c) => c.start + c.duration > totalFrames);
  if (overrun.length) warnings.push({ severity: 'warning', code: 'trimmed-to-main', message: `${overrun.length} clip(s) run past the end of the main video and are cut off at ${sec(totalFrames, rate)}s.` });
  const totalSec = sec(totalFrames, rate);

  const args = ['-hide_banner', '-nostdin', '-y'];
  const filters = [];
  let inputIndex = 0;
  const audioLabels = [];

  filters.push(`color=c=black:s=${W}x${H}:r=${R}:d=${totalSec},format=yuv420p[base0]`);
  let base = 'base0';
  let step = 0;

  const visual = [
    ...mainClips.map((c) => ({ c, track: 'main' })),
    ...(tracks.broll || []).map((c) => ({ c, track: 'broll' })),
  ].filter(({ c }) => c.start < totalFrames);

  const audioOnly = (tracks.audio || []).filter((c) => c.start < totalFrames);

  const addInput = (clip, m, assetRate) => {
    const srcIn = sec(clip.srcIn, assetRate);
    const dur = sec(Math.min(clip.duration, totalFrames - clip.start), rate);
    args.push('-ss', String(srcIn), '-t', String(dur), '-i', m.path);
    return { idx: inputIndex++, dur };
  };

  for (const { c, track } of visual) {
    if (!c.assetId) {
      warnings.push({ severity: 'warning', code: 'placeholder-skipped', message: `“${c.title || 'clip'}” on ${track} has no footage and was left out.` });
      continue;
    }
    const m = media.get(c.assetId);
    const a = assetById.get(c.assetId);
    if (!m || !a) throw new Error(`Media for “${c.title || c.assetId}” is missing from the package.`);
    const { idx } = addInput(c, m, a.rate);
    const frames = Math.min(c.duration, totalFrames - c.start);
    const label = `v${step}`;
    const timed = `fps=${R},setsar=1,format=yuv420p,trim=end_frame=${frames},setpts=PTS-STARTPTS+(${c.start}*${rate.den}/${rate.num})/TB`;
    const next = `base${step + 1}`;
    if (track === 'broll' && isSplit(c, W, H)) {
      // Split screen (time.js): the B-roll fills the top half; you stay in the bottom half,
      // your full-frame shot (already on the frame) cut to the half around your face.
      const PH = splitHeight(H);
      filters.push(...clipPicture(`${idx}:v`, timed, a, shotFraming('fill', c, a, W, PH), label, c, { W, H: PH }));
      const end = c.start + frames;
      const under = mainClips.filter((m) => m.assetId && assetById.get(m.assetId) && m.start < end && m.start + m.duration > c.start).sort((x, y) => x.start - y.start);
      const topOf = (m) => splitTop(shotFraming(fit, m, assetById.get(m.assetId), W, H).point, H);
      const yExpr = under.length ? under.slice(0, -1).reduceRight((acc, m) => `if(lt(t,${sec(m.start + m.duration, rate)}),${topOf(m)},${acc})`, String(topOf(under[under.length - 1]))) : String(splitTop(null, H));
      const on = `gte(t,${sec(c.start, rate)})*lt(t,${sec(end, rate)})`;
      const accent = `0x${String((pkg.timeline.look || pkg.project.look || {}).accent || DEFAULT_LOOK.accent).replace('#', '').toUpperCase()}`;
      filters.push(
        `[${base}]split=2[${label}k][${label}s]`,
        `[${label}s]crop=w=${W}:h=${H - PH}:x=0:y='${yExpr}'[${label}u]`,
        `[${label}k][${label}]overlay=eof_action=pass:x=0:y=0[${label}t]`,
        `[${label}t][${label}u]overlay=x=0:y=${PH}:enable='${on}'[${label}y]`,
        `[${label}y]drawbox=x=0:y=${PH - 3}:w=${W}:h=6:color=${accent}:t=fill:enable='${on}'[${next}]`,
      );
    } else {
      filters.push(...clipPicture(`${idx}:v`, timed, a, shotFraming(fit, c, a, W, H), label, c));
      filters.push(`[${base}][${label}]overlay=eof_action=pass:x=0:y=0[${next}]`);
    }
    base = next;
    step++;
    if (track === 'main' && m.hasAudio) audioLabels.push(audioChain(idx, c, rate, frames, voiceClean(pkg.timeline), 'main'));
  }

  for (const c of audioOnly) {
    if (!c.assetId) {
      warnings.push({ severity: 'warning', code: 'placeholder-skipped', message: `Audio “${c.title || 'clip'}” has no file and was left out.` });
      continue;
    }
    const m = media.get(c.assetId);
    const a = assetById.get(c.assetId);
    if (!m || !a) throw new Error(`Media for “${c.title || c.assetId}” is missing from the package.`);
    if (!m.hasAudio) {
      warnings.push({ severity: 'warning', code: 'no-audio-stream', message: `“${a.title}” has no audio stream, so the audio clip “${c.title}” is silent.` });
      continue;
    }
    const { idx } = addInput(c, m, a.rate);
    audioLabels.push(audioChain(idx, c, rate, Math.min(c.duration, totalFrames - c.start)));
  }

  function audioChain(idx, c, r, frames, voice = false, track = 'audio') {
    const label = `a${audioLabels.length}`;
    const delayMs = Math.round((c.start * r.den * 1000) / r.num);
    const vol = clipGain(pkg.timeline, track, c);
    // The mixer's fades, inside the clip (afade times are from the clip's own start).
    const dur = Number(sec(frames, r));
    const { fadeIn, fadeOut } = fadesOf(c, dur);
    const fades = `${fadeIn > 0 ? `afade=t=in:st=0:d=${fadeIn},` : ''}${fadeOut > 0 ? `afade=t=out:st=${Number((dur - fadeOut).toFixed(6))}:d=${fadeOut},` : ''}`;
    filters.push(
      `[${idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `atrim=end=${sec(frames, r)},asetpts=PTS-STARTPTS,${voice ? `${voiceFilters()},` : ''}volume=${vol},${fades}adelay=${delayMs}:all=1[${label}]`,
    );
    return label;
  }

  // Chapter cards (look.js drawChapter): you move to the bottom half, cut around your face like
  // the split screen, dissolving in and out; the dark top half comes with the captions' pictures.
  const PHc = splitHeight(H);
  (tracks.captions || []).filter((c) => c.role === 'chapter' && String(c.text || '').trim() && c.start < totalFrames).forEach((c, i) => {
    const end = Math.min(totalFrames, c.start + c.duration);
    const m = mainClips.find((x) => x.assetId && assetById.get(x.assetId) && x.start <= c.start && x.start + x.duration > c.start);
    const y = splitTop(m ? shotFraming(fit, m, assetById.get(m.assetId), W, H).point : null, H);
    const st = sec(c.start, rate);
    const d = sec(end - c.start, rate);
    const label = `ch${i}`;
    const next = `base${step + 1}`;
    filters.push(
      `[${base}]split=2[${label}k][${label}s]`,
      `[${label}s]crop=w=${W}:h=${H - PHc}:x=0:y=${y},format=yuva420p,fade=t=in:st=${st}:d=0.25:alpha=1,fade=t=out:st=${Math.max(st, Number((st + d - 0.2).toFixed(6)))}:d=0.2:alpha=1[${label}u]`,
      `[${label}k][${label}u]overlay=x=0:y=${PHc}:enable='between(t,${st},${Number((st + d).toFixed(6))})':format=auto[${next}]`,
    );
    base = next;
    step++;
  });

  // Captions and cards, styled like the app (Look & sound): the title card on an accent box
  // near the top, the end card on an accent box near the bottom, captions bold with an
  // outline, boxed or clean. Each fades in and out. One drawtext per line, the text read from
  // files so nothing needs escaping. FFmpeg can't do the word-by-word highlight or the emoji
  // pops; the in-app renderer draws those.
  const look = { ...DEFAULT_LOOK, ...(pkg.timeline.look || pkg.project.look || {}) };
  // The picture's finishing touches, on the whole frame before captions (same maths as the
  // app: js/picture.js).
  const grade = pictureFilter(look.picture);
  if (grade) {
    const next = `base${step + 1}`;
    filters.push(`[${base}]${grade}[${next}]`);
    base = next;
    step++;
  }
  const ff = (hex) => `0x${String(hex).replace('#', '').toUpperCase()}`;
  const captionFiles = [];
  const caps = (tracks.captions || []).filter((c) => String(c.text || '').trim() && c.start < totalFrames);
  if (caps.length && opts.overlay) {
    // The app drew them: transparent pictures, each up for an exact number of frames.
    args.push('-f', 'concat', '-safe', '0', '-i', opts.overlay);
    const idx = inputIndex++;
    filters.push(`[${idx}:v]fps=${R}:round=near,format=rgba,setpts=PTS-STARTPTS,scale=${W}:${H},trim=end_frame=${totalFrames}[ovl]`);
    const next = `base${step + 1}`;
    filters.push(`[${base}][ovl]overlay=eof_action=pass:x=0:y=0:format=auto[${next}]`);
    base = next;
    step++;
  } else if (caps.length && !opts.fontFile) {
    warnings.push({ severity: 'warning', code: 'no-font', message: 'No font file was found, so captions were not drawn. Pass --font /path/to/font.ttf.' });
  } else if (caps.length) {
    const roleOf = (c) => c.role || (c.title === 'Title card' ? 'title' : c.title === 'Call to action' ? 'cta' : 'caption');
    caps.forEach((c, i) => {
      const role = roleOf(c);
      const card = role === 'title' || role === 'cta';
      const place = captionPlace(look);
      const fontSize = Math.round(Math.min(W, H) * (card ? 0.075 : (look.captionStyle === 'bold' ? 0.074 : 0.068) * place.size));
      const lineH = Math.round(fontSize * 1.3);
      const maxChars = Math.max(8, Math.floor((W * (card ? 0.74 : 0.86)) / (fontSize * 0.56)));
      const lines = wrapText(c.text, maxChars);
      const a = sec(c.start, rate);
      const b = sec(Math.min(c.start + c.duration, totalFrames), rate);
      const centre = card ? (role === 'title' ? 0.2 : 0.84) : (look.captionStyle === 'bold' ? 0.62 : 0.7) + place.y;
      const blockTop = Math.round(H * centre - (lines.length * lineH) / 2);
      const fade = Math.min(0.15, (b - a) / 4).toFixed(3);
      const alpha = `alpha='if(lt(t,${a}+${fade}),(t-${a})/${fade},if(gt(t,${b}-${fade}),(${b}-t)/${fade},1))'`;
      const pad = Math.round(fontSize * 0.32);
      const style = card
        ? `fontcolor=${inkOn(look.accent) === '#111' ? '0x111111' : 'white'}:box=1:boxcolor=${ff(look.accent)}:boxborderw=${pad}`
        : look.captionStyle === 'boxed'
          ? `fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=${Math.round(fontSize * 0.28)}`
          : look.captionStyle === 'clean'
            ? `fontcolor=white:shadowcolor=black@0.7:shadowx=2:shadowy=3`
            : `fontcolor=white:borderw=${Math.max(2, Math.round(fontSize * 0.12))}:bordercolor=black@0.85:shadowcolor=black@0.5:shadowx=0:shadowy=${Math.round(fontSize * 0.06)}`;
      lines.forEach((line, j) => {
        const name = opts.captionFile ? opts.captionFile(i, j) : `cap_${i}_${j}.txt`;
        captionFiles.push({ name, text: line });
        const next = `base${step + 1}`;
        filters.push(
          `[${base}]drawtext=fontfile=${opts.fontFile}:textfile=${name}:expansion=none:` +
          `fontsize=${fontSize}:${style}:` +
          `x=(w-text_w)/2:y=${blockTop + j * lineH}:${alpha}:enable='between(t,${a},${b})'[${next}]`,
        );
        base = next;
        step++;
      });
    });
    if ((look.captionStyle === 'bold' && caps.some((c) => c.words?.length)) || look.emojis) {
      // Only without the app's pictures (a package from an older version, or the folder lost).
      warnings.push({ severity: 'info', code: 'look-simplified', message: 'This package has no captions drawn by the app (export it again from Creator OS 3.5 or later to get them), so FFmpeg drew whole captions and cards in your style and colour, without the word-by-word highlight or emoji pops.' });
    }
  }

  // Progress bar along the top, in the accent colour.
  if (look.progressBar && totalSec > 0) {
    const barH = Math.max(4, Math.round(H * 0.008));
    filters.push(`color=c=${ff(look.accent)}:s=${W}x${barH}:r=${R}:d=${totalSec}[bar]`);
    const next = `base${step + 1}`;
    filters.push(`[${base}][bar]overlay=x='-W+W*t/${totalSec}':y=0:eof_action=pass[${next}]`);
    base = next;
    step++;
  }

  filters.push(`[${base}]trim=end_frame=${totalFrames},setpts=PTS-STARTPTS[vout]`);

  if (audioLabels.length) {
    const mixIn = audioLabels.map((l) => `[${l}]`).join('');
    filters.push(
      `${mixIn}amix=inputs=${audioLabels.length}:normalize=0:dropout_transition=0,` +
      `apad,atrim=end=${totalSec}[aout]`,
    );
  } else {
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=end=${totalSec}[aout]`);
    warnings.push({ severity: 'warning', code: 'silent', message: 'No clip has audio, so the render has a silent audio track.' });
  }

  args.push(
    '-filter_complex', filters.join(';\n'),
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', settings.preset, '-crf', String(settings.crf),
    '-pix_fmt', 'yuv420p', '-r', R,
    '-c:a', 'aac', '-b:a', settings.audioBitrate, '-ar', '48000',
    '-movflags', '+faststart',
  );

  return { args, captionFiles, totalFrames, totalSec, width: W, height: H, rate, warnings, settings };
}

// Gain that brings measured loudness to the target without pushing the peak past the
// ceiling. Returns null when no correction is needed or the audio is silent.
export function loudnessCorrection(measured, settings) {
  const { integrated, truePeak } = measured || {};
  if (!Number.isFinite(integrated) || integrated < -60) return null;
  const gain = settings.loudnessTarget - integrated;
  if (Math.abs(gain) < 0.5) return null;
  const peakAfter = Number.isFinite(truePeak) ? truePeak + gain : -Infinity;
  const limit = peakAfter > settings.truePeak ? Math.pow(10, (settings.truePeak - 0.5) / 20) : null;
  return { gainDb: Number(gain.toFixed(2)), limit: limit ? Number(limit.toFixed(4)) : null };
}
