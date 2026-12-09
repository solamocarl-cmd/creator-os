#!/usr/bin/env node
// Creator OS render worker. Renders an exported project package to MP4 with FFmpeg,
// verifies the file, runs technical QA, and writes a report the app can import.
// Source files are opened read-only and checked before and after the render.
//
//   node worker/render.mjs <package-folder> [--media <folder>] [--out <folder>]
//                          [--font <file.ttf>] [--crf 20] [--preset medium] [--force]

import { spawn } from 'node:child_process';
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildPlan, renderKey, loudnessCorrection, DEFAULT_SETTINGS } from './plan.mjs';
import { checkTimeline } from '../js/timeline.js';
import { snapRate, framesToSeconds } from '../js/time.js';

const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/Library/Fonts/Arial Bold.ttf',
  'C:\\Windows\\Fonts\\arialbd.ttf',
];

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') out.force = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

class UserError extends Error {}

function run(cmd, args, { cwd, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      const s = d.toString();
      stdout += s;
      onStdout?.(s);
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 4_000_000) stderr = stderr.slice(-2_000_000);
    });
    child.on('error', (e) => {
      if (e.code === 'ENOENT') reject(new UserError(`${cmd} was not found. Install FFmpeg (it includes ffprobe) and make sure it is on your PATH.`));
      else reject(e);
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function probe(file) {
  const { code, stdout, stderr } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (code !== 0) throw new UserError(`ffprobe could not read ${file}: ${stderr.trim().split('\n').pop()}`);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const toNum = (r) => {
    const [n, d] = String(r || '0/1').split('/').map(Number);
    return d ? n / d : 0;
  };
  const rFps = v ? toNum(v.r_frame_rate) : 0;
  const avgFps = v ? toNum(v.avg_frame_rate) : 0;
  return {
    durationSec: Number(j.format.duration) || 0,
    hasVideo: !!v,
    hasAudio: !!a,
    width: v?.width,
    height: v?.height,
    videoCodec: v?.codec_name,
    audioCodec: a?.codec_name,
    rate: avgFps ? snapRate(avgFps) : null,
    variableRate: !!(rFps && avgFps && Math.abs(rFps - avgFps) / avgFps > 0.01),
  };
}

async function fingerprint(file) {
  const st = await fs.stat(file);
  return { size: st.size, mtimeMs: st.mtimeMs };
}

async function findMedia(asset, roots) {
  const names = [asset.mediaPath, asset.mediaPath && path.basename(asset.mediaPath), asset.filename].filter(Boolean);
  for (const root of roots) {
    for (const n of names) {
      for (const p of [path.join(root, n), path.join(root, 'media', path.basename(n))]) {
        if (existsSync(p)) return p;
      }
    }
  }
  return null;
}

function parseQa(stderr) {
  const at = stderr.lastIndexOf('Summary:');
  const summary = at >= 0 ? stderr.slice(at) : '';
  const pick = (re) => {
    const m = summary.match(re);
    if (!m) return null;
    return m[1] === '-inf' ? -Infinity : Number(m[1]);
  };
  const loud = {
    integrated: pick(/I:\s+(-?[\d.]+|-inf) LUFS/),
    lra: pick(/LRA:\s+(-?[\d.]+) LU/),
    truePeak: pick(/Peak:\s+(-?[\d.]+|-inf) dBFS/),
  };
  const black = [...stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const freezeStarts = [...stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const freezeEnds = [...stderr.matchAll(/freeze_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const silenceStarts = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const silenceEnds = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return {
    loudness: loud,
    black,
    freezes: freezeStarts.map((s, i) => [s, freezeEnds[i] ?? null]),
    silences: silenceStarts.map((s, i) => [s, silenceEnds[i] ?? null]),
  };
}

const t2 = (s) => (s === null || s === undefined ? 'end' : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`);

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts._[0]) {
    console.log('Usage: node worker/render.mjs <package-folder> [--media <folder>] [--out <folder>] [--font <file.ttf>] [--crf 20] [--preset medium] [--force]');
    process.exit(opts.help ? 0 : 2);
  }
  const pkgDir = path.resolve(opts._[0]);
  const pkgFile = existsSync(path.join(pkgDir, 'project.json')) ? path.join(pkgDir, 'project.json') : pkgDir;
  if (!existsSync(pkgFile) || (await fs.stat(pkgFile)).isDirectory()) {
    throw new UserError(`No project.json found in ${pkgDir}. Unzip the package from the Render Queue and point the worker at that folder.`);
  }
  const root = path.dirname(pkgFile);
  const pkg = JSON.parse(await fs.readFile(pkgFile, 'utf8'));
  if (pkg.format !== 'creator-os-package') throw new UserError(`${pkgFile} is not a Creator OS project package.`);

  const outDir = path.resolve(opts.out || path.join(root, 'renders'));
  const mediaRoots = [opts.media && path.resolve(opts.media), root].filter(Boolean);
  const settings = { ...DEFAULT_SETTINGS, ...(pkg.renderSettings || {}) };
  if (opts.crf) settings.crf = Number(opts.crf);
  if (opts.preset) settings.preset = opts.preset;

  // Resolve and probe media referenced by the timeline.
  const used = new Set(pkg.timeline.tracks.flatMap((t) => t.clips.map((c) => c.assetId)).filter(Boolean));
  const media = new Map();
  const sources = [];
  const missing = [];
  const assetsForQa = new Map();
  for (const a of pkg.assets) {
    if (!used.has(a.id)) continue;
    const file = await findMedia(a, mediaRoots);
    if (!file) {
      missing.push(a);
      continue;
    }
    const info = await probe(file);
    if (a.size && info && (await fs.stat(file)).size !== a.size) {
      console.warn(`! ${path.basename(file)} is ${(await fs.stat(file)).size} bytes but the package expected ${a.size}. Using it anyway.`);
    }
    media.set(a.id, { path: file, hasAudio: info.hasAudio });
    sources.push({ assetId: a.id, title: a.title, path: file, before: await fingerprint(file), probe: info });
    assetsForQa.set(a.id, { ...a, durationSec: info.durationSec || a.durationSec, blobId: 'file' });
    if (info.variableRate) console.log(`• ${a.title}: variable frame rate detected; conforming to ${pkg.timeline.rate.num}/${pkg.timeline.rate.den}.`);
  }
  if (missing.length) {
    throw new UserError(`Missing media:\n${missing.map((a) => `  - ${a.title} (${a.filename})`).join('\n')}\nDownload the originals from the Footage Library into ${path.join(root, 'media')} or pass --media <folder>.`);
  }

  // Preflight with the same QA rules the app uses.
  const preflight = checkTimeline(
    { tracks: pkg.timeline.tracks.map((t) => ({ id: t.id, clips: t.clips })) },
    { rate: pkg.timeline.rate },
    assetsForQa,
  );
  const blocking = preflight.filter((i) => i.severity === 'error');
  if (blocking.length) {
    throw new UserError(`The timeline has problems to fix in the app first:\n${blocking.map((i) => `  - ${i.message}`).join('\n')}`);
  }

  const key = renderKey(pkg, settings);
  const slug = String(pkg.project.title || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';
  const base = `${slug}-v${pkg.timelineVersion?.version ?? 0}-${key.slice(0, 8)}`;
  const outFile = path.join(outDir, `${base}.mp4`);
  const reportFile = path.join(outDir, `${base}.report.json`);
  for (const s of sources) {
    if (path.resolve(s.path) === path.resolve(outFile)) throw new UserError('The output path is the same as a source file. Choose another --out folder.');
  }
  await fs.mkdir(outDir, { recursive: true });

  if (!opts.force && existsSync(outFile) && existsSync(reportFile)) {
    const prev = JSON.parse(await fs.readFile(reportFile, 'utf8'));
    if (prev.key === key && prev.verified) {
      console.log(`Already rendered with the same timeline and settings:\n  ${outFile}\nUse --force to render again.`);
      return;
    }
  }

  // Work folder: captions and font are referenced by relative names, so nothing in the
  // filter graph needs path escaping on any OS.
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-os-'));
  const fontSrc = opts.font ? path.resolve(opts.font) : FONT_CANDIDATES.find((f) => existsSync(f));
  let fontFile = null;
  if (fontSrc && existsSync(fontSrc)) {
    fontFile = `font${path.extname(fontSrc) || '.ttf'}`;
    await fs.copyFile(fontSrc, path.join(work, fontFile));
  }
  // Captions, cards and emoji the app drew (the same pictures as its own renders).
  const overlayFile = pkg.overlay?.list ? path.join(root, pkg.overlay.list) : null;
  const overlay = overlayFile && existsSync(overlayFile) ? overlayFile : null;
  if (overlayFile && !overlay) console.log(`! ${pkg.overlay.list} is missing, so captions are drawn by FFmpeg (no word highlight or emoji).`);
  const plan = buildPlan(pkg, media, { settings, fontFile, overlay });
  for (const c of plan.captionFiles) await fs.writeFile(path.join(work, c.name), c.text, 'utf8');

  const partial = path.join(outDir, `${base}.partial.mp4`);
  const started = new Date();
  console.log(`Rendering ${plan.width}x${plan.height} at ${plan.rate.num}/${plan.rate.den} fps, ${plan.totalSec.toFixed(2)}s (${plan.totalFrames} frames)`);
  for (const w of plan.warnings) console.log(`! ${w.message}`);

  let lastPct = -1;
  const res = await run('ffmpeg', [...plan.args, '-progress', 'pipe:1', '-nostats', partial], {
    cwd: work,
    onStdout: (s) => {
      const m = [...s.matchAll(/out_time_us=(\d+)/g)].pop();
      if (!m) return;
      const pct = Math.min(100, Math.floor((Number(m[1]) / 1e6 / plan.totalSec) * 100));
      if (pct !== lastPct) {
        lastPct = pct;
        process.stdout.write(`\r  ${String(pct).padStart(3)}%`);
      }
    },
  });
  process.stdout.write('\n');
  if (res.code !== 0) {
    await fs.rm(partial, { force: true });
    const tail = res.stderr.trim().split('\n').slice(-25).join('\n');
    throw new UserError(`FFmpeg failed (exit ${res.code}). Nothing was written. Last output:\n${tail}`);
  }

  // Verify the file.
  const out = await probe(partial);
  const frameSec = framesToSeconds(1, plan.rate);
  const checks = [
    { ok: out.hasVideo && out.videoCodec === 'h264', what: 'H.264 video stream present' },
    { ok: out.hasAudio && out.audioCodec === 'aac', what: 'AAC audio stream present' },
    { ok: out.width === plan.width && out.height === plan.height, what: `Frame size ${plan.width}x${plan.height}` },
    { ok: Math.abs(out.durationSec - plan.totalSec) <= frameSec * 2 + 0.05, what: `Duration ${plan.totalSec.toFixed(3)}s (got ${out.durationSec.toFixed(3)}s)` },
  ];
  // Loudness: measure the mix, then apply one gain change (with a limiter only when the
  // gain would push peaks past the ceiling). Video is copied, not re-encoded.
  let loudnessFix = null;
  const measure = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', partial, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const corr = loudnessCorrection(parseQa(measure.stderr).loudness, settings);
  if (corr) {
    const fixed = path.join(outDir, `${base}.partial2.mp4`);
    const af = [`volume=${corr.gainDb}dB`];
    if (corr.limit) af.push(`alimiter=limit=${corr.limit}:level=false:attack=5:release=50`);
    const fx = await run('ffmpeg', [
      '-hide_banner', '-nostdin', '-y', '-i', partial, '-map', '0:v', '-map', '0:a',
      '-c:v', 'copy', '-af', af.join(','), '-c:a', 'aac', '-b:a', settings.audioBitrate, '-ar', '48000',
      '-movflags', '+faststart', fixed,
    ]);
    if (fx.code !== 0) {
      await fs.rm(fixed, { force: true });
      console.warn('! Loudness correction failed; keeping the uncorrected audio.');
    } else {
      await fs.rename(fixed, partial);
      loudnessFix = corr;
      console.log(`Loudness corrected by ${corr.gainDb > 0 ? '+' : ''}${corr.gainDb} dB${corr.limit ? ' with a peak limiter' : ''}.`);
    }
  }
  const verified = checks.every((c) => c.ok);

  // Technical QA pass on the rendered file.
  const qaRun = await run('ffmpeg', [
    '-hide_banner', '-nostats', '-i', partial,
    '-filter_complex', '[0:v]blackdetect=d=0.25:pix_th=0.10,freezedetect=n=0.003:d=1.5[v];[0:a]ebur128=peak=true:framelog=quiet,silencedetect=n=-50dB:d=1[a]',
    '-map', '[v]', '-map', '[a]', '-f', 'null', '-',
  ]);
  const qa = parseQa(qaRun.stderr);
  const warnings = [...plan.warnings];
  const L = qa.loudness;
  if (L.integrated !== null && Number.isFinite(L.integrated) && Math.abs(L.integrated - settings.loudnessTarget) > 2) {
    warnings.push({ severity: 'warning', code: 'loudness', message: `Integrated loudness is ${L.integrated} LUFS; the target is ${settings.loudnessTarget} LUFS.` });
  }
  if (L.truePeak !== null && L.truePeak > -1) {
    warnings.push({ severity: 'warning', code: 'true-peak', message: `True peak reaches ${L.truePeak} dBFS. Platforms may clip anything above −1 dBFS.` });
  }
  for (const [a, b] of qa.black) warnings.push({ severity: 'warning', code: 'black', atSec: a, message: `Black frames from ${t2(a)} to ${t2(b)}.` });
  for (const [a, b] of qa.silences) warnings.push({ severity: 'warning', code: 'silence', atSec: a, message: `Silence from ${t2(a)} to ${t2(b)}.` });
  for (const [a, b] of qa.freezes) warnings.push({ severity: 'info', code: 'freeze', atSec: a, message: `Picture doesn't change from ${t2(a)} to ${t2(b)}. Fine for a still shot; check it if it should be moving.` });
  for (const c of checks) if (!c.ok) warnings.push({ severity: 'error', code: 'verify', message: `Output check failed: ${c.what}.` });

  // Confirm sources were not modified.
  for (const s of sources) {
    s.after = await fingerprint(s.path);
    s.unchanged = s.after.size === s.before.size && s.after.mtimeMs === s.before.mtimeMs;
    if (!s.unchanged) warnings.push({ severity: 'error', code: 'source-changed', message: `${s.title} changed on disk during the render.` });
  }

  await fs.rename(partial, outFile);
  await fs.rm(work, { recursive: true, force: true });
  const size = (await fs.stat(outFile)).size;
  const report = {
    format: 'creator-os-render-report',
    formatVersion: 1,
    key,
    verified,
    projectId: pkg.project.id,
    projectTitle: pkg.project.title,
    timelineVersionId: pkg.timelineVersion?.id ?? null,
    timelineVersion: pkg.timelineVersion?.version ?? null,
    timelineHash: pkg.timelineVersion?.hash ?? null,
    settings,
    output: {
      file: path.basename(outFile),
      size,
      durationSec: out.durationSec,
      width: out.width,
      height: out.height,
      rate: plan.rate,
      videoCodec: out.videoCodec,
      audioCodec: out.audioCodec,
    },
    checks,
    qa: { loudness: L, loudnessCorrection: loudnessFix, warnings },
    sources: sources.map((s) => ({ assetId: s.assetId, title: s.title, file: path.basename(s.path), unchanged: s.unchanged, variableRate: s.probe.variableRate })),
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
  };
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2));

  console.log(`${verified ? 'Verified' : 'NOT verified'}: ${outFile} (${(size / 1e6).toFixed(1)} MB)`);
  console.log(`Loudness ${L.integrated ?? '?'} LUFS, true peak ${L.truePeak ?? '?'} dBFS`);
  const shown = warnings.filter((w) => w.severity !== 'info');
  if (shown.length) {
    console.log(`${shown.length} QA warning${shown.length === 1 ? '' : 's'}:`);
    for (const w of shown) console.log(`  - ${w.message}`);
  } else {
    console.log('No QA warnings.');
  }
  console.log(`Report: ${reportFile}\nImport the report in the app's Render Queue to attach it to the project.`);
  if (!verified) process.exitCode = 1;
}

main().catch((e) => {
  if (e instanceof UserError) {
    console.error(`\n${e.message}`);
    process.exit(1);
  }
  console.error(e);
  process.exit(1);
});
