import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { useDatabase, get } from '../js/db.js';
import { parseVideoLink, analysisFromTaps, addLinkReference, saveTappedAnalysis, linkMetadata } from '../js/links.js';
import { readPlayerMessage } from '../js/screens/tapper.js';
import { targetShotLength } from '../js/blueprint.js';

test('parses TikTok links, including share text and embed URLs', () => {
  const a = parseVideoLink('Check this out! https://www.tiktok.com/@some.creator/video/7312345678901234567?is_from_webapp=1&sender_device=pc #fyp');
  assert.equal(a.platform, 'tiktok');
  assert.equal(a.videoId, '7312345678901234567');
  assert.equal(a.author, '@some.creator');
  assert.equal(a.url, 'https://www.tiktok.com/@some.creator/video/7312345678901234567');
  assert.match(a.embedUrl, /^https:\/\/www\.tiktok\.com\/player\/v1\/7312345678901234567\?/);
  assert.equal(parseVideoLink('https://m.tiktok.com/v/7312345678901234567.html').videoId, '7312345678901234567');
  assert.equal(parseVideoLink('https://www.tiktok.com/embed/v2/7312345678901234567').videoId, '7312345678901234567');
  assert.equal(parseVideoLink('tiktok.com/@x/video/7312345678901234567').videoId, '7312345678901234567');
  const short = parseVideoLink('https://vm.tiktok.com/ZMabc123/');
  assert.equal(short.short, true);
  assert.equal(short.videoId, null);
  assert.throws(() => parseVideoLink('https://www.tiktok.com/@some.creator'), /doesn't point to a video/);
});

test('parses Instagram and Facebook links', () => {
  const ig = parseVideoLink('https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=abc123');
  assert.equal(ig.platform, 'instagram');
  assert.equal(ig.embedUrl, 'https://www.instagram.com/reel/C1a2B3c4D5e/embed/');
  assert.equal(parseVideoLink('https://instagram.com/reels/C1a2B3c4D5e/').url, 'https://www.instagram.com/reel/C1a2B3c4D5e/');
  assert.equal(parseVideoLink('https://www.instagram.com/p/C1a2B3c4D5e/').embedUrl, 'https://www.instagram.com/p/C1a2B3c4D5e/embed/');
  assert.throws(() => parseVideoLink('https://www.instagram.com/someone/'), /post or reel/);

  const fb = parseVideoLink('https://www.facebook.com/somepage/videos/1234567890123456/?mibextid=xyz');
  assert.equal(fb.platform, 'facebook');
  assert.equal(fb.videoId, '1234567890123456');
  assert.equal(fb.url, 'https://www.facebook.com/somepage/videos/1234567890123456/');
  assert.equal(fb.embedUrl, `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(fb.url)}&show_text=false&width=360`);
  assert.equal(parseVideoLink('https://m.facebook.com/watch/?v=987654321').videoId, '987654321');
  assert.equal(parseVideoLink('https://fb.watch/abcDEF123/').platform, 'facebook');
  assert.equal(parseVideoLink('https://www.facebook.com/reel/1122334455').videoId, '1122334455');
  assert.equal(parseVideoLink('https://www.facebook.com/share/v/1AbCdE/').platform, 'facebook');
  assert.throws(() => parseVideoLink('https://www.facebook.com/somepage'), /doesn't point to a video/);
});

test('rejects things that are not supported links', () => {
  assert.throws(() => parseVideoLink(''), /doesn't look like a link/);
  assert.throws(() => parseVideoLink('hello there'), /doesn't look like a link/);
  assert.throws(() => parseVideoLink('https://www.youtube.com/watch?v=abc'), /TikTok, Instagram or Facebook/);
  assert.throws(() => parseVideoLink('javascript:alert(1)'), /doesn't look like a link/);
  assert.throws(() => parseVideoLink('https://evil-tiktok.com/@a/video/7312345678901234567'), /TikTok, Instagram or Facebook/);
});

test('turns tapped cuts into pacing measurements', () => {
  const a = analysisFromTaps({ assetId: 'x', cuts: [6, 2, 2.1, 0.05, 4, 9.95], durationSec: 10, clock: 'player', platform: 'TikTok' });
  // 2.1 merges into 2 (double tap), 0.05 and 9.95 are at the very ends and dropped.
  assert.deepEqual(a.cuts, [2, 4, 6]);
  assert.deepEqual(a.shots, [{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 6 }, { start: 6, end: 10 }]);
  assert.equal(a.shotCount, 4);
  assert.equal(a.avgShotSec, 2.5);
  assert.equal(a.medianShotSec, 2);
  assert.equal(a.shortestShotSec, 2);
  assert.equal(a.longestShotSec, 4);
  assert.equal(a.cutsPerMin, 18);
  assert.equal(a.firstCutSec, 2);
  assert.equal(a.method, 'tapped-cuts-v1');
  assert.deepEqual(a.evidence, []);
  assert.match(a.notes[0], /TikTok player's own clock/);

  const none = analysisFromTaps({ assetId: 'y', cuts: [], durationSec: 12.345 });
  assert.equal(none.shotCount, 1);
  assert.equal(none.firstCutSec, null);
  assert.equal(none.avgShotSec, 12.35);
  assert.throws(() => analysisFromTaps({ assetId: 'z', cuts: [], durationSec: 0.4 }), /at least a second/);

  // A blueprint matching this reference aims for its measured average shot.
  const t = targetShotLength('match', { pacing: 'balanced' }, a);
  assert.equal(t.sec, 2.5);
});

test('reads TikTok player messages defensively', () => {
  assert.deepEqual(readPlayerMessage({ type: 'onCurrentTime', value: { currentTime: 3.5, duration: 20 }, 'x-tiktok-player': true }), { kind: 'time', t: 3.5, duration: 20 });
  assert.deepEqual(readPlayerMessage(JSON.stringify({ type: 'onCurrentTime', value: { currentTime: 1 } })), { kind: 'time', t: 1, duration: null });
  assert.deepEqual(readPlayerMessage({ type: 'onStateChange', value: 0 }), { kind: 'state', state: 'ended' });
  assert.deepEqual(readPlayerMessage({ type: 'onStateChange', value: 2 }), { kind: 'state', state: 'paused' });
  assert.equal(readPlayerMessage('not json'), null);
  assert.equal(readPlayerMessage({ type: 'onCurrentTime', value: { currentTime: 'x' } }), null);
  assert.equal(readPlayerMessage({ hello: 1 }), null);
  assert.equal(readPlayerMessage(null), null);
});

test('saves a link reference and its tapped measurements', async () => {
  await useDatabase(`links-${Math.random()}`);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/www\.tiktok\.com\/oembed\?url=/);
    return { ok: true, json: async () => ({ title: 'My morning routine\n#fyp', author_unique_id: 'some.creator', thumbnail_url: 'https://p16.example/thumb.jpg', embed_product_id: '7312345678901234567' }) };
  };
  try {
    const asset = await addLinkReference('https://vm.tiktok.com/ZMabc123/');
    assert.equal(asset.kind, 'link');
    assert.equal(asset.videoId, '7312345678901234567');
    assert.equal(asset.title, 'My morning routine');
    assert.equal(asset.author, '@some.creator');
    assert.equal(asset.blobId, undefined);
    const a = await saveTappedAnalysis(asset, { cuts: [1.5, 3], durationSec: 6, clock: 'manual' });
    assert.equal((await get('analyses', asset.id)).avgShotSec, a.avgShotSec);
    assert.equal((await get('assets', asset.id)).durationSec, 6);

    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    assert.deepEqual(await linkMetadata({ platform: 'tiktok', url: 'https://www.tiktok.com/@a/video/1' }), {});
    await assert.rejects(addLinkReference('https://vm.tiktok.com/ZMabc123/'), /short TikTok link/);
    const ig = await addLinkReference('https://www.instagram.com/reel/C1a2B3c4D5e/');
    assert.equal(ig.title, 'Instagram reel C1a2B3c4D5e');
  } finally {
    globalThis.fetch = realFetch;
  }
});
