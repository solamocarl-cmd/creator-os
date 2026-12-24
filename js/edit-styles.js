// The editing style library: 15 popular short-video styles, each written as a recipe the app
// can really carry out (how long a picture may stay, which pauses go, how often it punches in,
// the captions, the picture finish, the music) and, said plainly, what the app can't do for that
// style, so you know what to film or add yourself.
//
// A style sets look.editStyle on the video (or in your Editing DNA, for all new videos). The
// editor's notes then judge the edit by the style's own pace, and "Apply the style" makes the
// changes in one step you can undo. In the Reference Lab, a measured reference is matched to the
// closest styles.

export const STYLE_GROUPS = [
  ['story', 'Storytelling & pacing'],
  ['graphics', 'Graphics & motion'],
  ['effects', 'Look, transitions & effects'],
];

// recipe:
//   maxShotSec  the longest the same picture may stay (punch-ins are added past it)
//   punchSec    punch in about this often on a sentence break (null: no regular punch-ins)
//   pauseSec    cut pauses longer than this (null: keep your pauses, they're part of the style)
//   look        caption style, key words, punch text, caption size, picture finish
//   mood, sfx   the soundtrack
//   captions    true: every word captioned
// measure: what a reference in this style typically measures (average shot length, seconds;
//   share of the video with sound activity), used to match a reference to styles.
// yours: the parts of the style the app can't do, and what to do instead.
export const EDIT_STYLES = [
  {
    id: 'mini-doc', group: 'story', name: 'Documentary / mini-doc',
    what: 'Voice-over narration over B-roll and photos, slow zooms, quiet suspense under the story.',
    recipe: { maxShotSec: 6, punchSec: null, pauseSec: 0.9, captions: true, mood: 'cinematic', sfx: false, zoom: 1.06,
      look: { captionStyle: 'clean', keyWords: true, punchText: false, captionSize: 0.9, picture: { brightness: -0.02, contrast: 1.1, saturation: 0.85, warmth: 0.15 } } },
    measure: { shotSec: [3, 7], active: [0.75, 1] },
    yours: ['Record the narration as your main take and put archive clips and photos on the B-roll track: they cover the picture while your voice carries on.', 'A slow zoom on a still photo: set the B-roll clip’s Zoom above 100%. The app holds it; it doesn’t animate it over time.'],
  },
  {
    id: 'fast-retention', group: 'story', name: 'Fast-paced retention (jump cuts)',
    what: 'Every breath and pause cut, a punch-in every 2–3 seconds, bold word-by-word captions with the key words highlighted.',
    recipe: { maxShotSec: 3, punchSec: 2.5, pauseSec: 0.3, captions: true, mood: 'upbeat', sfx: true, zoom: 1.14,
      look: { captionStyle: 'bold', keyWords: true, punchText: true, captionSize: 1.15, picture: { brightness: 0.01, contrast: 1.1, saturation: 1.15, warmth: 0.1 } } },
    measure: { shotSec: [0.8, 2.6], active: [0.85, 1] },
    yours: ['Talk in short, punchy sentences: the punch-ins land on sentence breaks, so they never cut a word.'],
  },
  {
    id: 'silent-vlog', group: 'story', name: 'Silent vlog / day in the life',
    what: 'Crisp natural sounds (coffee pouring, typing, footsteps), a soft, airy picture and very little text.',
    recipe: { maxShotSec: 5, punchSec: null, pauseSec: null, captions: false, mood: 'gentle', sfx: false, musicVolume: 0.15,
      look: { captionStyle: 'clean', keyWords: false, punchText: false, captionSize: 0.8, emojis: false, picture: { brightness: 0.03, contrast: 0.92, saturation: 0.9, warmth: 0.25 } } },
    measure: { shotSec: [1.5, 5], active: [0, 0.55] },
    yours: ['Film close to the sound: the app keeps your clips’ own sound and lays the music quietly under it.', 'Keep shots to a few seconds each: cut them on the Timeline, or let “Apply the style” punch in on the long ones.'],
  },
  {
    id: 'green-screen', group: 'story', name: 'Green screen commentary',
    what: 'You in the corner, reacting to or breaking down an article, a post or a viral video behind you.',
    recipe: { maxShotSec: 5, punchSec: 5, pauseSec: 0.4, captions: true, mood: 'tension', sfx: true,
      look: { captionStyle: 'boxed', keyWords: true, punchText: false, captionSize: 1, picture: { brightness: 0.01, contrast: 1.06, saturation: 1.05, warmth: 0 } } },
    measure: { shotSec: [2, 5], active: [0.8, 1] },
    yours: ['The app can’t remove a green screen. Record with the article or video on a screen behind you, or put screenshots on the B-roll track as full-screen cutaways while you talk.'],
  },
  {
    id: 'reveal', group: 'story', name: 'Before and after / reveal',
    what: 'A slow build-up, then a snap to the result on a hard hit.',
    recipe: { maxShotSec: 6, punchSec: null, pauseSec: 0.5, captions: true, mood: 'tension', sfx: true,
      look: { captionStyle: 'motivation', keyWords: true, punchText: true, captionSize: 1.1, picture: { brightness: 0, contrast: 1.12, saturation: 1.1, warmth: 0 } } },
    measure: { shotSec: [2, 6], active: [0.4, 0.9] },
    yours: ['Put the “after” shot right after the build-up: the soundtrack puts an impact on that cut.', 'A blurred preview isn’t in the app; show the “before” for longer instead.'],
  },
  {
    id: 'explainer', group: 'graphics', name: 'Motion graphics explainer',
    what: 'Icons, moving charts and smooth animations that show the idea while you explain it.',
    recipe: { maxShotSec: 5, punchSec: 4, pauseSec: 0.45, captions: true, mood: 'bright', sfx: true,
      look: { captionStyle: 'clean', keyWords: true, punchText: false, captionSize: 0.95, picture: { brightness: 0.02, contrast: 1.05, saturation: 1.05, warmth: 0 } } },
    measure: { shotSec: [2, 5], active: [0.85, 1] },
    yours: ['Add the animations from the Animations track (Place for me puts them on your key moments). Custom icons, charts and paper textures aren’t in the app yet.'],
  },
  {
    id: 'depth-sandwich', group: 'graphics', name: 'Text behind the subject',
    what: 'Bold titles that sit between the background and you, so you stand in front of the words.',
    recipe: { maxShotSec: 4, punchSec: 4, pauseSec: 0.4, captions: true, mood: 'cinematic', sfx: true,
      look: { captionStyle: 'motivation', keyWords: true, punchText: true, captionSize: 1.2, picture: { brightness: 0, contrast: 1.12, saturation: 1.05, warmth: 0.05 } } },
    measure: { shotSec: [1.5, 4], active: [0.7, 1] },
    yours: ['The app can’t cut you out of the picture, so its titles sit in front of you. For the real effect, make the title shot in a tool that cuts out people and add it to the timeline as a clip.'],
  },
  {
    id: 'scrapbook', group: 'graphics', name: 'Scrapbook / collage',
    what: 'Paper cut-outs, ripped edges, tape and stickers, with a warm, handmade feel.',
    recipe: { maxShotSec: 3, punchSec: 3, pauseSec: 0.4, captions: true, mood: 'playful', sfx: true,
      look: { captionStyle: 'boxed', keyWords: true, punchText: false, captionSize: 1, emojis: true, picture: { brightness: 0.03, contrast: 1.02, saturation: 0.95, warmth: 0.4 } } },
    measure: { shotSec: [0.8, 3], active: [0.5, 1] },
    yours: ['Paper textures, tape and stickers aren’t in the app; the boxed captions and emoji pops give the closest feel. Photos of real cut-outs on the B-roll track work well.'],
  },
  {
    id: 'parallax', group: 'graphics', name: '3D camera & parallax',
    what: 'A virtual camera moving through flat photos or text, with depth blur.',
    recipe: { maxShotSec: 4, punchSec: 3.5, pauseSec: 0.5, captions: true, mood: 'cinematic', sfx: true, zoom: 1.08,
      look: { captionStyle: 'clean', keyWords: true, punchText: false, captionSize: 1, picture: { brightness: -0.01, contrast: 1.1, saturation: 0.95, warmth: 0.1 } } },
    measure: { shotSec: [2, 4.5], active: [0.5, 1] },
    yours: ['The app has no 3D camera; gentle punch-ins stand in for the push. Make the parallax shots in a 3D tool or a phone app with 3D zoom and add them as clips.'],
  },
  {
    id: 'glass-ui', group: 'graphics', name: 'Minimal UI / glass cards',
    what: 'Sleek see-through cards and pop-up banners in clean sans-serif type, over calm B-roll.',
    recipe: { maxShotSec: 5, punchSec: null, pauseSec: 0.5, captions: true, mood: 'chill', sfx: true,
      look: { captionStyle: 'boxed', keyWords: false, punchText: false, captionSize: 0.85, picture: { brightness: 0.02, contrast: 1, saturation: 0.9, warmth: -0.2 } } },
    measure: { shotSec: [2.5, 6], active: [0.5, 1] },
    yours: ['The title and end cards and the boxed captions are the cards here; true frosted glass isn’t in the app. Calm B-roll on the B-roll track finishes the look.'],
  },
  {
    id: 'speed-ramp', group: 'effects', name: 'Velocity & speed ramps',
    what: 'Slows right before the move, snaps fast on the beat: dance, sport, fitness, cars.',
    recipe: { maxShotSec: 2.5, punchSec: 2, pauseSec: 0.3, captions: false, mood: 'upbeat', sfx: true, zoom: 1.15,
      look: { captionStyle: 'fitness', keyWords: true, punchText: true, captionSize: 1.1, picture: { brightness: 0, contrast: 1.18, saturation: 1.1, warmth: 0 } } },
    measure: { shotSec: [0.4, 1.8], active: [0.3, 1] },
    yours: ['The app doesn’t change clip speed yet. Film the move in slow motion on your phone and cut it in on the beat; the punch-ins and impact sounds give the snap.'],
  },
  {
    id: 'whip-pan', group: 'effects', name: 'Whip pans & motion blur',
    what: 'Fast camera sweeps that hide an outfit change or a jump to a new place.',
    recipe: { maxShotSec: 3, punchSec: null, pauseSec: 0.35, captions: true, mood: 'upbeat', sfx: true,
      look: { captionStyle: 'bold', keyWords: true, punchText: false, captionSize: 1, picture: { brightness: 0.01, contrast: 1.08, saturation: 1.1, warmth: 0.05 } } },
    measure: { shotSec: [0.8, 3], active: [0.3, 1] },
    yours: ['Whip the camera yourself at the end of one shot and the start of the next, and cut in the middle of the blur: the soundtrack puts a whoosh on every cut. The app doesn’t add blur.'],
  },
  {
    id: 'retro-film', group: 'effects', name: 'Retro film (VHS, 8 mm, digicam)',
    what: 'Faded, warm tones and a nostalgic, home-video feel.',
    recipe: { maxShotSec: 4, punchSec: null, pauseSec: 0.6, captions: true, mood: 'chill', sfx: false,
      look: { captionStyle: 'clean', keyWords: false, punchText: false, captionSize: 0.85, picture: { brightness: 0.04, contrast: 0.86, saturation: 0.72, warmth: 0.6 } } },
    measure: { shotSec: [1.5, 5], active: [0.2, 0.9] },
    yours: ['The faded warm finish is the app’s; grain, light leaks, a date stamp and halation aren’t in it yet.'],
  },
  {
    id: 'amv', group: 'effects', name: 'Anime / fandom edit (AMV)',
    what: 'Beat-synced hits, glow and colour splits, slow motion and aggressive transitions.',
    recipe: { maxShotSec: 1.8, punchSec: 1.5, pauseSec: 0.25, captions: false, mood: 'tension', sfx: true, zoom: 1.18,
      look: { captionStyle: 'motivation', keyWords: true, punchText: true, captionSize: 1.2, picture: { brightness: -0.02, contrast: 1.25, saturation: 1.3, warmth: -0.1 } } },
    measure: { shotSec: [0.2, 1.2], active: [0, 1] },
    yours: ['Shakes, glow, RGB splits and frame-blended slow motion aren’t in the app. It gives the fast cut, the hard punch-ins and the hits.'],
  },
  {
    id: 'split-screen', group: 'effects', name: 'Split screen & grids',
    what: 'Two to four clips at once, to compare, react or stack satisfying shots.',
    recipe: { maxShotSec: 5, punchSec: null, pauseSec: 0.45, captions: true, mood: 'playful', sfx: true,
      look: { captionStyle: 'boxed', keyWords: true, punchText: false, captionSize: 0.9, picture: { brightness: 0.01, contrast: 1.05, saturation: 1.05, warmth: 0 } } },
    measure: { shotSec: [2, 6], active: [0.5, 1] },
    yours: ['The app shows one picture at a time. Make the grid in your phone’s camera (dual or reaction recording) or another tool and add it as a clip; the app does the cut, the captions and the sound.'],
  },
];

export const styleById = (id) => EDIT_STYLES.find((s) => s.id === id) || null;
export const groupLabel = (id) => STYLE_GROUPS.find(([g]) => g === id)?.[1] || '';

const CAPTION_NAMES = { bold: 'bold word-by-word', boxed: 'boxed', clean: 'clean', fitness: 'Fitness', advice: 'Life advice', motivation: 'Motivation', brand: 'My brand' };

/** What the app does for this style, in plain words, derived from the recipe (so it stays true). */
export function styleDoes(style) {
  const r = style.recipe;
  const out = [];
  out.push(r.pauseSec === null ? 'Keeps your pauses: they are part of the style' : r.pauseSec <= 0.35 ? 'Cuts every breath and pause' : `Cuts pauses longer than ${r.pauseSec.toFixed(1)} s`);
  if (r.punchSec) out.push(`Punches in about every ${r.punchSec} s, on a sentence break`);
  else out.push(`Changes the picture at least every ${r.maxShotSec} s`);
  out.push(r.captions ? `${cap(CAPTION_NAMES[r.look.captionStyle] || r.look.captionStyle)} captions${r.look.keyWords ? ', key words highlighted' : ''}${r.look.punchText ? ', big punch words' : ''}` : 'Keeps text to a minimum');
  out.push(`Music: ${r.mood}${r.sfx ? ', with sound effects on the cuts' : ', no sound effects'}${r.musicVolume ? ', kept low under your clips’ own sound' : ''}`);
  return out;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Your own brand faces (look.js): a style keeps them, and changes the rest around them.
const BRAND_FACES = new Set(['brand', 'fitness', 'advice', 'motivation']);

/**
 * The look patch a style sets (captions and picture), plus its id. With `current` (the video's
 * look) a caption face of your own brand stays: the style brings its pace, size and colour.
 */
export function styleLook(style, current = null) {
  const { picture, ...rest } = style.recipe.look;
  const out = { ...rest, picture: { ...picture }, editStyle: style.id };
  // (Not when the face came from the style the video was in before: then it's that style's.)
  const fromStyle = styleById(current?.editStyle)?.recipe.look.captionStyle === current?.captionStyle;
  if (BRAND_FACES.has(current?.captionStyle) && !fromStyle) out.captionStyle = current.captionStyle;
  return out;
}

/**
 * Ranks the styles for a measured reference video (analysis from the Reference Lab):
 * how close its average shot length and its sound activity are to each style's.
 * Returns [{ style, score (0–100), why }], best first.
 */
export function matchStyles(a) {
  if (!a || !(a.avgShotSec > 0)) return [];
  const shot = a.medianShotSec > 0 ? (a.avgShotSec + a.medianShotSec) / 2 : a.avgShotSec;
  const active = Number.isFinite(a.activeRatio) ? a.activeRatio : null;
  const dist = ([lo, hi], v, scale) => (v < lo ? (lo - v) / scale : v > hi ? (v - hi) / scale : 0);
  return EDIT_STYLES.map((style) => {
    const m = style.measure;
    // Shot length on a log scale: 1 s vs 2 s is as different as 3 s vs 6 s.
    const ds = dist([Math.log(m.shotSec[0]), Math.log(m.shotSec[1])], Math.log(Math.max(0.1, shot)), 0.5);
    const da = active === null ? 0 : dist(m.active, active, 0.25);
    // Inside the range, closer to its middle is a better match (ranges overlap).
    const mid = (Math.log(m.shotSec[0]) + Math.log(m.shotSec[1])) / 2;
    const dc = Math.log(Math.max(0.1, shot)) - mid;
    const score = Math.round(100 * Math.exp(-(ds * ds + da * da + 0.5 * dc * dc)));
    const talk = active === null ? '' : active > 0.8 ? ', with talking almost all the way through' : active < 0.5 ? ', with long quiet stretches' : '';
    return { style, score, why: `A new shot every ${shot.toFixed(1)} s on average${talk}.` };
  }).sort((x, y) => y.score - x.score);
}

/**
 * The fixes that bring an edit to a style, for review.applyFix: the look, the soundtrack,
 * the pause cuts and punch-ins on sentence breaks. `words`: what is said, in edit time
 * (review.spokenWords), `pauses`: the review's cuttable pauses at this style's threshold.
 */
export function styleFixes(style, { words = [], pauses = [], totalSec = 0, hasCaptions = false } = {}) {
  const r = style.recipe;
  const fixes = [{ kind: 'look', patch: styleLook(style), label: `${style.name} look` }];
  if (pauses.length) fixes.push({ kind: 'cut-pauses', items: pauses, label: 'Cut the pauses' });
  for (const at of punchTimes(words, totalSec, r.punchSec || r.maxShotSec)) fixes.push({ kind: 'split-punch', atSec: at, zoom: r.zoom });
  if (r.captions && !hasCaptions && words.length) fixes.push({ kind: 'auto-captions' });
  return fixes;
}

/**
 * Where to punch in so the picture changes about every `every` seconds and never stays longer
 * than `max`: on a gap between words (a sentence end if there is one nearby), never in the
 * middle of a word.
 */
export function punchTimes(words, totalSec, every, max = every * 1.3) {
  if (!every || totalSec <= max) return [];
  const gaps = [];
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1];
    const b = words[i];
    if (b.s - a.e >= 0.04) gaps.push({ at: Math.round(((a.e + b.s) / 2) * 100) / 100, end: /[.!?]$/.test(a.w) });
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  const out = [];
  let last = 0;
  while (totalSec - last > max) {
    const want = Math.min(last + every, totalSec - 0.5);
    const lo = last + Math.min(every * 0.6, max * 0.5);
    const hi = Math.min(last + max, totalSec - 0.4);
    const near = gaps.filter((g) => g.at > lo && g.at <= hi);
    if (near.length) {
      const cost = (g) => Math.abs(g.at - want) - (g.end ? every * 0.25 : 0);
      near.sort((x, y) => cost(x) - cost(y));
      out.push(near[0].at);
      last = near[0].at;
    } else {
      // Nothing said here: any moment will do. Mid-word: wait for the word to end.
      const inWord = words.find((w) => w.s < want && w.e > want);
      const at = r2(inWord ? inWord.e + 0.02 : want);
      if (at <= last || at >= totalSec - 0.2) break;
      out.push(at);
      last = at;
    }
  }
  return out;
}
