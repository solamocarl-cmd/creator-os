// References from a pasted link (TikTok, Instagram, Facebook).
//
// The video is never downloaded: it plays in the platform's own embedded player, and you
// tap each cut while watching. The taps become the same pacing measurements a measured
// file gives (shots, average and median shot, cuts per minute, first cut), so blueprints
// can follow a linked reference exactly like an uploaded one.

import { put, uid, now } from './db.js';

export const PLATFORMS = {
  tiktok: { name: 'TikTok' },
  instagram: { name: 'Instagram' },
  facebook: { name: 'Facebook' },
};

const NOT_A_LINK = "That doesn't look like a link. In TikTok, Instagram or Facebook, tap Share → Copy link, then paste it here.";

export function tiktokEmbedUrl(id) {
  const q = new URLSearchParams({
    controls: '1', progress_bar: '1', play_button: '1', volume_control: '1', timestamp: '1', fullscreen_button: '0',
    music_info: '0', description: '0', rel: '0', native_context_menu: '0', closed_caption: '0', loop: '0', autoplay: '0',
  });
  return `https://www.tiktok.com/player/v1/${id}?${q}`;
}

// Turns pasted text (a link, or a share message that contains one) into a link record.
export function parseVideoLink(raw) {
  let s = String(raw || '').trim();
  const found = s.match(/https?:\/\/[^\s<>"']+/i);
  if (found) s = found[0];
  else if (/^((www|m|vm|vt|mobile)\.)?(tiktok|instagram|facebook)\.com\/|^fb\.watch\//i.test(s)) s = `https://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(NOT_A_LINK);
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error(NOT_A_LINK);
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
  const path = u.pathname;

  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const id = path.match(/\/(?:video|photo|v|embed\/v2|embed|player\/v1)\/(\d{6,})/)?.[1];
    const user = path.match(/\/@([^/]+)/)?.[1] || null;
    if (id) {
      return { platform: 'tiktok', url: `https://www.tiktok.com/${user ? `@${user}` : '@'}/video/${id}`, videoId: id, author: user ? `@${user}` : null, embedUrl: tiktokEmbedUrl(id) };
    }
    if (/^(vm|vt)\.tiktok\.com$/.test(host) || /^\/t\//.test(path)) return { platform: 'tiktok', url: `https://${u.hostname}${path}`, videoId: null, short: true };
    throw new Error("This TikTok link doesn't point to a video. Open the video, tap Share → Copy link, and paste that.");
  }

  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const m = path.match(/\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    if (!m) throw new Error("This Instagram link doesn't point to a post or reel. Open the reel, tap Share → Copy link, and paste that.");
    const kind = m[1] === 'reels' ? 'reel' : m[1];
    return { platform: 'instagram', url: `https://www.instagram.com/${kind}/${m[2]}/`, videoId: m[2], embedUrl: `https://www.instagram.com/${kind}/${m[2]}/embed/` };
  }

  if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch') {
    const isVideo = host === 'fb.watch' || /\/(videos|reel|reels|watch|share\/(v|r))\b/.test(path) || u.searchParams.has('v');
    if (!isVideo) throw new Error("This Facebook link doesn't point to a video. Open the video, tap Share → Copy link, and paste that.");
    const v = u.searchParams.get('v');
    const clean = host === 'fb.watch' ? `https://fb.watch${path}` : `https://www.facebook.com${path}${v ? `?v=${encodeURIComponent(v)}` : ''}`;
    return {
      platform: 'facebook', url: clean,
      videoId: path.match(/\/(?:videos|reel|reels)\/(\d+)/)?.[1] || v || null,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(clean)}&show_text=false&width=360`,
    };
  }

  throw new Error('Paste a TikTok, Instagram or Facebook video link. For other videos, download the file and use Upload a reference.');
}

// Title, author and thumbnail from TikTok's public oEmbed endpoint. Best effort: when it
// can't be reached the link still works, it just gets a plainer title.
export async function linkMetadata(link, { timeoutMs = 6000 } = {}) {
  if (link.platform !== 'tiktok') return {};
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(link.url)}`, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) return {};
    const j = await r.json();
    const videoId = String(j.embed_product_id || j.html?.match(/data-video-id="(\d+)"/)?.[1] || '') || null;
    return {
      title: typeof j.title === 'string' ? j.title.trim() : null,
      author: j.author_unique_id ? `@${j.author_unique_id}` : j.author_name || null,
      thumbnailUrl: typeof j.thumbnail_url === 'string' && /^https:\/\//.test(j.thumbnail_url) ? j.thumbnail_url : null,
      videoId,
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export function defaultLinkTitle(link) {
  const name = PLATFORMS[link.platform]?.name || 'Video';
  if (link.author) return `${name} ${link.author}`;
  if (link.platform === 'instagram') return `Instagram reel ${link.videoId}`;
  return `${name} video${link.videoId ? ` ${String(link.videoId).slice(-6)}` : ''}`;
}

// Saves a pasted link as a reference in the library (no file, just the link).
export async function addLinkReference(raw) {
  let link = parseVideoLink(raw);
  const meta = await linkMetadata(link);
  if (link.platform === 'tiktok' && !link.videoId) {
    if (!meta.videoId) {
      throw new Error("Couldn't open this short TikTok link here. Open it in your browser or the TikTok app, copy the full link (it has /video/ and a long number), and paste that.");
    }
    link = { ...link, videoId: meta.videoId, embedUrl: tiktokEmbedUrl(meta.videoId), url: `https://www.tiktok.com/${meta.author || '@'}/video/${meta.videoId}` };
  }
  const caption = meta.title || null;
  const asset = {
    id: uid('asset'),
    kind: 'link',
    role: 'reference',
    platform: link.platform,
    url: link.url,
    videoId: link.videoId,
    embedUrl: link.embedUrl,
    author: meta.author || link.author || null,
    caption,
    thumbnailUrl: meta.thumbnailUrl || null,
    title: (caption ? caption.split('\n')[0].slice(0, 70) : '') || defaultLinkTitle({ ...link, author: meta.author || link.author }),
    description: '',
    tags: [],
    durationSec: null,
    createdAt: now(),
    updatedAt: now(),
  };
  await put('assets', asset);
  return asset;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];
}

// Tapped cut times → the pacing measurements blueprints use.
// Taps closer than 0.25 s to the previous one are treated as a double tap.
export function analysisFromTaps({ assetId, cuts, durationSec, clock = 'manual', platform = null }) {
  const D = Number(Number(durationSec).toFixed(2));
  if (!(D >= 1)) throw new Error('The video needs to play for at least a second before you save.');
  const kept = [];
  for (const c of [...cuts].map(Number).filter((c) => c > 0.15 && c < D - 0.15).sort((a, b) => a - b)) {
    if (!kept.length || c - kept[kept.length - 1] >= 0.25) kept.push(Number(c.toFixed(2)));
  }
  const bounds = [0, ...kept, D];
  const shots = [];
  for (let i = 1; i < bounds.length; i++) shots.push({ start: bounds[i - 1], end: bounds[i] });
  const lens = shots.map((s) => s.end - s.start).sort((a, b) => a - b);
  const player = clock === 'player' && platform ? `the ${platform} player's own clock` : "this page's clock, from when you pressed Start";
  return {
    assetId,
    createdAt: now(),
    method: 'tapped-cuts-v1',
    clock,
    durationSec: D,
    cuts: kept,
    shots,
    shotCount: shots.length,
    avgShotSec: Number((D / shots.length).toFixed(2)),
    medianShotSec: Number(percentile(lens, 0.5).toFixed(2)),
    shortestShotSec: Number(lens[0].toFixed(2)),
    longestShotSec: Number(lens[lens.length - 1].toFixed(2)),
    cutsPerMin: Number(((kept.length / D) * 60).toFixed(1)),
    firstCutSec: kept[0] ?? null,
    evidence: [],
    notes: [
      `You tapped ${kept.length} cut${kept.length === 1 ? '' : 's'} while watching, timed by ${player}. Each tap is about ±0.3 s (reaction time), so shot lengths and pacing are reliable but exact frames are not.`,
      'The video itself was not downloaded, so pauses, talking time, levels and evidence frames are not measured. Upload the file instead if you need those.',
    ],
  };
}

export async function saveTappedAnalysis(asset, taps) {
  const a = analysisFromTaps({ assetId: asset.id, platform: PLATFORMS[asset.platform]?.name, ...taps });
  await put('analyses', a);
  await put('assets', { ...asset, durationSec: a.durationSec, updatedAt: now() });
  return a;
}
