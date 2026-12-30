// The editing style library: 15 popular short-video styles, each written as a recipe the app
// can really carry out (how long a picture may stay, which pauses go, how often it punches in,
// the captions, the picture finish, the music) and, said plainly, what the app can't do for that
// style, so you know what to film or add yourself.
//
// A style sets look.editStyle on the video (or in your Editing DNA, for all new videos). The
// editor's notes then judge the edit by the style's own pace, and "Apply the style" makes the
// changes in one step you can undo. In the Reference Lab, a measured reference is matched to the
// closest styles.

// What Quick Post edits in when your Editing DNA has no style of its own.
export const DEFAULT_STYLE = 'creator-explainer';

export const STYLE_GROUPS = [
  ['ref', 'From your videos'],
  ['story', 'Storytelling & pacing'],
  ['graphics', 'Graphics & motion'],
  ['effects', 'Look, transitions & effects'],
  ['studio', 'Designer edits'],
];
// Styles you copied from a reference (Editing DNA prefs.myStyles), shown in their own tab.
export const MINE = ['mine', 'My styles'];

// recipe:
//   maxShotSec  the longest the same picture may stay (punch-ins are added past it)
//   punchSec    punch in about this often on a sentence break (null: no regular punch-ins)
//   pauseSec    cut pauses longer than this (null: keep your pauses, they're part of the style)
//   look        caption style, key words, punch text, caption size, picture finish
//   mood, sfx   the soundtrack
//   captions    true: every word captioned
//   graphics    false: no icons or big words (the style keeps the picture clean)
// measure: what a reference in this style typically measures (average shot length, seconds;
//   share of the video with sound activity), used to match a reference to styles.
// yours: the parts of the style the app can't do, and what to do instead.
export const EDIT_STYLES = [
  {
    // Measured from the two reference videos you sent (talking-head explainers): speech from
    // the first frame, 93% of the time talking, no pause longer than about half a second, the
    // picture changing every 3-5 s (wide and close in turn), one word at a time on a white box,
    // a two-line headline at the top for the opening seconds, big key words, sound on the cuts.
    id: 'creator-explainer', group: 'ref', name: 'Talking-head explainer (like your 2 videos)',
    what: 'Starts on your first word, cuts every breath, wide and close in turn, a hard punch-in on each key word, one word at a time on a white box, a two-line headline as the hook, big words on the strongest lines, icons that pop in on key words, a chapter card for each point.',
    recipe: { maxShotSec: 4, punchSec: 3, pauseSec: 0.25, captions: true, mood: 'upbeat', sfx: true, zoom: 1.2, push: 0.05, hook: 'headline', hookSec: 4,
      look: { captionStyle: 'word', keyWords: true, punchText: false, captionSize: 1, titleLook: 'headline', emojis: false, picture: { brightness: 0.01, contrast: 1.08, saturation: 1.08, warmth: 0.05 } } },
    measure: { shotSec: [2.5, 5], active: [0.85, 1] },
    yours: ['Talk straight to the camera, close enough that the close shot is your face: the app switches wide and close on your sentence breaks.', 'The split screen (a graphic on top, you below) and the chapter bar of the reference: put screenshots or clips on the B-roll track where you explain them; the app cuts to them full screen.'],
  },
  {
    id: 'cinematic-motivation', group: 'story', name: 'Cinematic motivation (podcast + film cutaways)',
    what: 'You talking, cut fast with cinematic cutaways; small words stacked over one big word that fades in, the key word in red; a dark film fade at the bottom; slow cinematic music.',
    recipe: { maxShotSec: 3, punchSec: null, pauseSec: 0.3, captions: true, mood: 'cinematic', sfx: false,
      look: { captionStyle: 'stack', accent: '#E5202E', keyWords: true, punchText: false, captionSize: 1, emojis: false, picture: { brightness: -0.04, contrast: 1.16, saturation: 0.85, warmth: 0.08 } } },
    measure: { shotSec: [0.8, 2.6], active: [0.85, 1], cutaways: true, byLook: true },
    yours: ['The cutaways are yours to bring: put cinematic clips (sunsets, silhouettes, training, walking alone) in the Footage library. The app puts them on the words they match, full screen, and the words move to the top while they show.', 'Film like a podcast: a mic in frame, a dark background, looking just off the camera.'],
  },
  {
    id: 'mini-doc', group: 'story', name: 'Documentary / mini-doc',
    what: 'Voice-over narration over B-roll and photos, slow zooms, quiet suspense under the story.',
    recipe: { graphics: false, maxShotSec: 6, punchSec: null, pauseSec: 0.9, captions: true, mood: 'cinematic', sfx: false, zoom: 1.06,
      look: { captionStyle: 'clean', keyWords: true, punchText: false, captionSize: 0.9, picture: { brightness: -0.02, contrast: 1.1, saturation: 0.85, warmth: 0.15 } } },
    measure: { shotSec: [3, 7], active: [0.75, 1], cutaways: true },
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
    recipe: { graphics: false, maxShotSec: 5, punchSec: null, pauseSec: null, captions: false, mood: 'gentle', sfx: false, musicVolume: 0.15,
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
    recipe: { graphics: false, maxShotSec: 4, punchSec: null, pauseSec: 0.6, captions: true, mood: 'chill', sfx: false,
      look: { captionStyle: 'clean', keyWords: false, punchText: false, captionSize: 0.85, picture: { brightness: 0.04, contrast: 0.86, saturation: 0.72, warmth: 0.6 } } },
    measure: { shotSec: [1.5, 5], active: [0.2, 0.9] },
    yours: ['The faded warm finish is the app’s; grain, light leaks, a date stamp and halation aren’t in it yet.'],
  },
  {
    id: 'amv', group: 'effects', name: 'Anime / fandom edit (AMV)',
    what: 'Beat-synced hits, glow and colour splits, slow motion and aggressive transitions.',
    recipe: { graphics: false, maxShotSec: 1.8, punchSec: 1.5, pauseSec: 0.25, captions: false, mood: 'tension', sfx: true, zoom: 1.18,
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
  // Designer edits: five looks from motion-design studios, read frame by frame from the
  // references you sent, each with its own type, colour, frame and full-screen pages.
  {
    id: 'studio-kinetic', group: 'studio', name: 'Studio kinetic (gym promo)',
    what: 'Small words around one big lowercase word that turns from grey to white; full-screen pages between the talking: a dark page with fine lines, a light page with your topic huge down the side and a window onto you.',
    recipe: { maxShotSec: 2.6, punchSec: 2.2, pauseSec: 0.3, captions: true, mood: 'upbeat', sfx: false, zoom: 1.12, graphics: false, chapters: false, scenes: true,
      look: { captionStyle: 'kinetic', accent: '#FFFFFF', keyWords: true, punchText: false, captionSize: 1, emojis: false, picture: { brightness: -0.03, contrast: 1.14, saturation: 0.9, warmth: 0.04 } } },
    measure: { shotSec: [1.2, 2.6], active: [0.85, 1], cutaways: true, byLook: true, design: { accent: null, pages: true } },
    yours: ['Film in your gym or training space against a dark wall: the pages show you in a window, so a clean frame looks best.', 'Say what you teach out loud (“bench press”, “three things”, “first…”): the pages come from your words.'],
  },
  {
    id: 'studio-glow', group: 'studio', name: 'Podcast glow (warm, orange)',
    what: 'A small line over one big Title Case word that glows in your colour (warm orange); cream paper pages with two growing bars when you compare, and your picture framed on paper.',
    recipe: { maxShotSec: 3.6, punchSec: 3.5, pauseSec: 0.35, captions: true, mood: 'chill', sfx: false, zoom: 1.08, graphics: false, chapters: false, scenes: true,
      look: { captionStyle: 'glow', accent: '#F4A07A', keyWords: true, punchText: false, captionSize: 1, emojis: false, picture: { brightness: -0.02, contrast: 1.08, saturation: 0.95, warmth: 0.22 } } },
    measure: { shotSec: [1.8, 3.6], active: [0.85, 1], cutaways: true, byLook: true, design: { accent: 'orange', pages: true } },
    yours: ['Sit like a podcast: a mic in frame, warm light, looking just off the camera.', 'Numbers and “most people…” lines become bar pages: say the number (“90% quit by week two”).'],
  },
  {
    id: 'studio-serif', group: 'studio', name: 'Red serif (bold questions)',
    what: 'Small bold white words over one big italic serif word in red; a full red page for your questions (“how do I stay consistent?”) and white grid pages with red question marks.',
    recipe: { maxShotSec: 3, punchSec: 3, pauseSec: 0.3, captions: true, mood: 'tension', sfx: false, zoom: 1.1, graphics: false, chapters: false, scenes: true,
      look: { captionStyle: 'serif', accent: '#D0142C', keyWords: true, punchText: false, captionSize: 1, emojis: false, picture: { brightness: -0.05, contrast: 1.16, saturation: 0.9, warmth: 0.14 } } },
    measure: { shotSec: [1.5, 3], active: [0.85, 1], cutaways: true, byLook: true, design: { accent: 'red', pages: true } },
    yours: ['A dark, warm room suits it: the red serif word needs a dark background to stand out.', 'Ask the question your viewer has (“paano ba maging consistent?”): questions become the red page.'],
  },
  {
    id: 'studio-editorial', group: 'studio', name: 'Bold editorial (green, rounded card)',
    what: 'Your video in a rounded card on black; heavy italic words stacked one per line with small serif words between them, the key word in green; split numbered blocks when you count, black statement pages.',
    recipe: { maxShotSec: 3.2, punchSec: null, pauseSec: 0.3, captions: true, mood: 'cinematic', sfx: true, zoom: 1, graphics: false, chapters: false, scenes: true,
      look: { captionStyle: 'editorial', accent: '#22C55E', keyWords: true, punchText: false, captionSize: 1, emojis: false, picture: { brightness: 0, contrast: 1.08, saturation: 1, warmth: 0.12 } } },
    measure: { shotSec: [1.5, 3.2], active: [0.85, 1], cutaways: true, byLook: true, design: { accent: 'green', pages: true, card: true } },
    yours: ['Count your points out loud (“first… second…”): each one gets a numbered block.', 'Short, strong lines (“Discipline is a decision.”) become the black statement pages.'],
  },
  {
    id: 'studio-cosmic', group: 'studio', name: 'Cosmic subtitle (blue glow)',
    what: 'Clean subtitles, each word grey until said, the key word in a glowing italic serif; a blue halo on the picture; lines you show big go huge at the top with an orbit ring; a glass checklist card for your routine.',
    recipe: { maxShotSec: 2.6, punchSec: 2.5, pauseSec: 0.3, captions: true, mood: 'cinematic', sfx: false, zoom: 1.06, graphics: false, chapters: false, scenes: true,
      look: { captionStyle: 'cosmic', accent: '#8FB6FF', keyWords: true, punchText: true, captionSize: 1, emojis: false, picture: { brightness: -0.02, contrast: 1.1, saturation: 0.95, warmth: -0.12 } } },
    measure: { shotSec: [1.3, 2.6], active: [0.85, 1], byLook: true, design: { accent: 'blue', pages: false } },
    yours: ['Blue or cool light behind you suits the halo.', 'List your routine (“5:30 wake up, train 60 minutes, journal”): it becomes the glass checklist card.'],
  },
];

export const styleById = (id, mine = []) => EDIT_STYLES.find((s) => s.id === id) || (mine || []).find((s) => s.id === id) || null;
export const groupLabel = (id) => (id === MINE[0] ? MINE[1] : STYLE_GROUPS.find(([g]) => g === id)?.[1] || '');

/**
 * The style of a video's look: one of the library's, or one of yours, which travels with the
 * video (look.customStyle), so the notes and renders never depend on your DNA still having it.
 */
export function styleOf(look) {
  if (!look?.editStyle) return null;
  if (look.customStyle?.id === look.editStyle) return look.customStyle;
  return styleById(look.editStyle);
}

const CAPTION_NAMES = { word: 'one-word', bold: 'bold word-by-word', boxed: 'boxed', clean: 'clean', fitness: 'Fitness', advice: 'Life advice', motivation: 'Motivation', brand: 'My brand', stack: 'stacked (small words over a big one)', kinetic: 'studio kinetic', glow: 'glowing key word', serif: 'red serif', editorial: 'bold editorial', cosmic: 'cosmic subtitle' };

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
  style = withDesigner(style);
  const { picture, ...rest } = style.recipe.look;
  const out = { titleLook: null, ...rest, picture: { ...picture }, editStyle: style.id };
  // Your own style carries itself (and its colour, face and handle are the point of it).
  if (style.mine) {
    out.customStyle = structuredClone(style);
    return out;
  }
  out.customStyle = null;
  // (Not when the face came from the style the video was in before: then it's that style's.)
  // A designer style's captions are the style itself: they don't give way to your brand face.
  const fromStyle = styleOf(current)?.recipe.look.captionStyle === current?.captionStyle;
  if (BRAND_FACES.has(current?.captionStyle) && !fromStyle && style.group !== 'studio') out.captionStyle = current.captionStyle;
  return out;
}

/**
 * Ranks the styles for a measured reference video (analysis from the Reference Lab):
 * how close its average shot length and its sound activity are to each style's, and, with
 * `look` (what the app read in its frames and sound, ref-read.js), how its captions, zooms,
 * sound effects and feel compare to what each style does.
 * Returns [{ style, score (0–100), why, by: 'pace' | 'look' }], best first.
 */
export function matchStyles(a, look = null) {
  if (!a || !(a.avgShotSec > 0)) return [];
  const shot = a.medianShotSec > 0 ? (a.avgShotSec + a.medianShotSec) / 2 : a.avgShotSec;
  const active = Number.isFinite(a.activeRatio) ? a.activeRatio : null;
  const dist = ([lo, hi], v, scale) => (v < lo ? (lo - v) / scale : v > hi ? (v - hi) / scale : 0);
  const talk = active === null ? '' : active > 0.8 ? ', with talking almost all the way through' : active < 0.5 ? ', with long quiet stretches' : '';
  const seen = look ? lookWords(look) : '';
  const why = `A new shot every ${shot.toFixed(1)} s on average${talk}.${seen ? ` ${seen}` : ''}`;
  return EDIT_STYLES.map((style) => {
    const m = style.measure;
    // Shot length on a log scale: 1 s vs 2 s is as different as 3 s vs 6 s.
    const ds = dist([Math.log(m.shotSec[0]), Math.log(m.shotSec[1])], Math.log(Math.max(0.1, shot)), 0.5);
    const da = active === null ? 0 : dist(m.active, active, 0.25);
    // Inside the range, closer to its middle is a better match (ranges overlap).
    const mid = (Math.log(m.shotSec[0]) + Math.log(m.shotSec[1])) / 2;
    const dc = Math.log(Math.max(0.1, shot)) - mid;
    // A style told apart by its look (stacked words, cutaways) is only picked when the look shows it.
    const dl = look ? lookDistance(style, look) : m.byLook ? 0.3 : 0;
    const score = Math.round(100 * Math.exp(-(ds * ds + da * da + 0.5 * dc * dc + dl)));
    return { style, score, why, by: look ? 'look' : 'pace' };
  }).sort((x, y) => y.score - x.score);
}

// Caption faces that look alike: one or two words big; bold word-by-word; calm; on a box.
const FACE_GROUP = { word: 'few', motivation: 'few', bold: 'bold', fitness: 'bold', brand: 'bold', clean: 'calm', advice: 'calm', boxed: 'box', stack: 'stack', kinetic: 'stack', glow: 'stack', serif: 'bold', editorial: 'bold', cosmic: 'bold' };
const FEEL_MOODS = { calm: ['gentle', 'chill', 'cinematic'], warm: ['bright', 'gentle', 'cinematic', 'chill'], intense: ['tension', 'cinematic'], hype: ['upbeat', 'playful', 'tension'] };

/** How far a style is from what a reference shows (0 = does the same), for matchStyles. */
export function lookDistance(style, look) {
  const r = style.recipe;
  const c = look.captions || {};
  let d = 0;
  if (!!c.onScreen !== !!r.captions) d += 0.6;
  else if (c.onScreen) {
    if (FACE_GROUP[c.style] !== FACE_GROUP[r.look.captionStyle]) d += 0.25;
    if (!!c.keyWords !== !!r.look.keyWords) d += 0.1;
  }
  const zooms = look.camera?.zoomIns || 'none';
  if (r.punchSec && zooms === 'none') d += 0.2;
  if (!r.punchSec && zooms === 'often') d += 0.2;
  if (look.sound && !!look.sound.soundEffects !== !!r.sfx) d += 0.12;
  if (look.emotion && FEEL_MOODS[look.emotion] && !FEEL_MOODS[look.emotion].includes(r.mood)) d += 0.12;
  // Cutaways (B-roll between the talking) are part of a few styles.
  if (look.cutaways && Number.isFinite(look.cutaways.share)) {
    const has = look.cutaways.share >= 0.2;
    if (has !== !!style.measure.cutaways) d += has ? 0.2 : 0.1;
  }
  // Its design (ref-read designOf): the colour of its letters, full-screen pages, a card frame.
  const des = look.design;
  if (des) {
    const want = style.measure.design;
    const pages = des.pages >= 0.12;
    const card = des.card >= 0.25;
    if (want) {
      if ((des.accent || null) !== (want.accent ?? null)) d += 0.3;
      if (pages !== !!want.pages) d += pages ? 0.25 : 0.15;
      if (card !== !!want.card) d += card ? 0.35 : 0.2;
    } else {
      // A style without pages or a card; with a colour, only when it is the reference's.
      if (pages) d += 0.25;
      if (card) d += 0.35;
      if (des.accent && des.accentShare >= 0.05 && hueOf(r.look.accent) !== des.accent) d += 0.1;
    }
  }
  return d;
}

const HUE_NAMES = [['red', 345, 15], ['orange', 15, 42], ['yellow', 42, 70], ['green', 85, 165], ['blue', 190, 255], ['purple', 255, 300], ['pink', 300, 345]];
function hueOf(hex) {
  if (!HEX.test(hex || '')) return 'yellow'; // the app's own default colour
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx - mn < 30) return null;
  const d = mx - mn;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return (HUE_NAMES.find(([, a, z]) => (a > z ? h >= a || h < z : h >= a && h < z)) || [null])[0];
}

function lookWords(look) {
  const c = look.captions || {};
  const parts = [
    c.onScreen ? `${CAPTION_NAMES[c.style] || c.style} captions${c.keyWords ? ' with key words in colour' : ''}` : 'no captions',
    look.camera?.zoomIns && look.camera.zoomIns !== 'none' ? `${look.camera.zoomIns === 'often' ? 'frequent' : 'some'} zoom-ins` : 'no zoom-ins',
    look.sound ? (look.sound.soundEffects ? 'sound effects' : 'no sound effects') : '',
    look.cutaways?.share >= 0.2 ? 'cutaways between the talking' : '',
    look.design?.accent ? `${look.design.accent} letters and shapes` : '',
    look.design?.pages >= 0.12 ? 'full-screen pages' : '',
    look.design?.card >= 0.25 ? 'the picture in a rounded card' : '',
    look.emotion ? `${look.emotion === 'intense' ? 'an' : 'a'} ${{ calm: 'calm', warm: 'warm', intense: 'intense', hype: 'high-energy' }[look.emotion] || look.emotion} feel` : '',
  ].filter(Boolean);
  return `In its frames and sound: ${parts.join(', ')}.`;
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

// ---- Your own styles, copied from a reference --------------------------------------------

const clampN = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const r2 = (x) => Math.round(x * 100) / 100;
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The colour of a reference from pixels of its frames (RGBA, any size; several frames
 * concatenated is fine): { luma 0..1, sat 0..1, warm -1..1, accent '#RRGGBB'|null }.
 * accent: the most common strong colour (text, graphics, a brand colour), if there is one.
 */
export function colourFromPixels(data) {
  let n = 0;
  let luma = 0;
  let sat = 0;
  let warm = 0;
  const hues = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const R = data[i] / 255;
    const G = data[i + 1] / 255;
    const B = data[i + 2] / 255;
    const mx = Math.max(R, G, B);
    const mn = Math.min(R, G, B);
    luma += 0.2126 * R + 0.7152 * G + 0.0722 * B;
    sat += mx > 0 ? (mx - mn) / mx : 0;
    warm += R - B;
    n++;
    // Strong colours only: bright and saturated.
    if (mx > 0.55 && (mx - mn) / mx > 0.6) {
      const d = mx - mn;
      let hue = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
      hue = Math.round(((hue * 60 + 360) % 360) / 20) % 18;
      const e = hues.get(hue) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++;
      e.r += data[i];
      e.g += data[i + 1];
      e.b += data[i + 2];
      hues.set(hue, e);
    }
  }
  if (!n) return { luma: 0.5, sat: 0.3, warm: 0, accent: null };
  const best = [...hues.values()].sort((a, b) => b.n - a.n)[0];
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  const accent = best && best.n / n > 0.01 ? `#${hex(best.r / best.n)}${hex(best.g / best.n)}${hex(best.b / best.n)}`.toUpperCase() : null;
  return { luma: luma / n, sat: sat / n, warm: warm / n, accent };
}

/** A gentle picture finish that leans the way the reference looks (never a heavy grade). */
export function gradeFrom(colour) {
  if (!colour) return { brightness: 0, contrast: 1.05, saturation: 1.05, warmth: 0 };
  return {
    brightness: r2(clampN((colour.luma - 0.45) * 0.2, -0.05, 0.05)),
    contrast: r2(clampN(1.05 + (colour.sat > 0.5 ? 0.05 : 0) + (colour.luma < 0.35 ? 0.06 : 0), 0.95, 1.2)),
    saturation: r2(clampN(0.75 + colour.sat * 0.9, 0.7, 1.3)),
    warmth: r2(clampN(colour.warm * 2.5, -0.3, 0.35)),
  };
}

/**
 * Your own editing style from a measured reference (Reference Lab analysis): its pace, how
 * much it keeps its pauses, its captions and sound, its colour, plus what you choose (name,
 * your colour, caption face, handle). Returns a style like the library's, with mine: true.
 * opts: { id, name, accent, captionStyle, handle, colour (colourFromPixels), from (title) }.
 */
export function styleFromReference(a, opts = {}) {
  if (!a || !(a.avgShotSec > 0)) throw new Error('Measure the reference first: the style is copied from its measurements.');
  const shot = a.medianShotSec > 0 ? (a.avgShotSec + a.medianShotSec) / 2 : a.avgShotSec;
  const talk = Number.isFinite(a.activeRatio) ? a.activeRatio : 0.85;
  const fast = shot < 2.2;
  const quick = shot < 3.5;
  const recipe = {
    // The same picture may stay a little longer than the reference's average shot.
    maxShotSec: r2(clampN(shot * 1.3, 1.2, 8)),
    punchSec: quick ? r2(clampN(shot, 1.2, 4)) : null,
    // Talking all the way through: the reference cut its pauses. Long quiet stretches: kept.
    pauseSec: talk >= 0.85 ? (fast ? 0.3 : 0.4) : talk >= 0.6 ? 0.6 : null,
    captions: talk >= 0.5,
    mood: talk < 0.5 ? 'gentle' : fast ? 'upbeat' : shot > 4 ? 'cinematic' : 'chill',
    sfx: fast,
    zoom: fast ? 1.14 : 1.08,
    look: {
      captionStyle: opts.captionStyle || (fast ? 'bold' : talk < 0.5 ? 'clean' : 'boxed'),
      keyWords: true,
      punchText: fast,
      captionSize: fast ? 1.1 : 1,
      picture: gradeFrom(opts.colour),
    },
  };
  if (talk < 0.5) recipe.musicVolume = 0.15;
  const accent = HEX.test(opts.accent || '') ? opts.accent.toUpperCase() : opts.colour?.accent || null;
  if (accent) recipe.look.accent = accent;
  const handle = String(opts.handle || '').trim().replace(/^@?/, '');
  if (handle) recipe.look.handle = handle;
  const name = String(opts.name || '').trim().slice(0, 40) || `Like ${String(opts.from || 'my reference').slice(0, 30)}`;
  const from = opts.from ? `“${String(opts.from).slice(0, 60)}”` : 'a reference';
  const what = `Copied from ${from}: a new picture about every ${shot.toFixed(1)} s, ${recipe.pauseSec === null ? 'pauses kept' : 'pauses cut'}${recipe.captions ? ', captions on' : ', little text'}.`;
  return {
    id: opts.id || `mine-${Date.now().toString(36)}`,
    group: MINE[0],
    mine: true,
    name,
    what,
    recipe,
    measure: { shotSec: [r2(shot * 0.75), r2(shot * 1.3)], active: [clampN(talk - 0.15, 0, 1), clampN(talk + 0.15, 0, 1)] },
    yours: [
      'Film the way the reference does: the app copies its pace, pauses, captions, colour and sound, not its camera work or its graphics.',
      ...(a.firstCutSec !== null && a.firstCutSec !== undefined && a.firstCutSec < 1.5 ? [`The reference changes the picture by ${a.firstCutSec.toFixed(1)} s: open on your strongest line.`] : []),
    ],
    createdAt: Date.now(),
  };
}

// ---- A copied reference that is a designer look ------------------------------------------------

/**
 * The designer style (Designer edits) a reference is, from what the app read in it, or null:
 * the best match is one of them and close (50% or more), and the reading has its design.
 */
export function designerFor(a, look) {
  if (!look?.design || !(a?.avgShotSec > 0)) return null;
  const top = matchStyles(a, look)[0];
  return top && top.style.group === 'studio' && top.score >= 50 ? top.style : null;
}

/**
 * A copied style on a designer look: its captions, pages, frame, colour and clean picture
 * (no icons, big words, cards or title box: the references have none), with the reference's
 * own pace, pauses, music and transitions, and your @handle.
 */
export function onDesigner(style, designer) {
  if (!designer || !style) return style;
  const s = structuredClone(style);
  const r = s.recipe;
  const d = structuredClone(designer.recipe);
  const handle = r.look?.handle;
  s.recipe = {
    ...d,
    maxShotSec: r.maxShotSec || d.maxShotSec,
    punchSec: d.punchSec === null ? null : r.punchSec || d.punchSec,
    pauseSec: r.pauseSec === undefined ? d.pauseSec : r.pauseSec,
    mood: r.mood || d.mood,
    ...(r.music === false ? { music: false } : {}),
    ...(r.musicVolume ? { musicVolume: r.musicVolume } : {}),
    sfx: !!r.sfx,
    transitions: r.transitions || null,
    ...(r.emotion ? { emotion: r.emotion } : {}),
    bigWords: false,
    icons: false,
    chapters: false,
    animations: [],
    look: { ...d.look, titleLook: null, progressBar: false, ...(handle ? { handle } : {}) },
  };
  s.designer = designer.id;
  const name = designer.name.replace(/\s*\(.*\)$/, '');
  s.what = `In the ${name} look, copied from the reference: ${designer.what}`;
  const cannot = (s.yours || []).filter((y) => /^Not in the app yet/.test(y));
  s.yours = [...cannot, ...designer.yours];
  return s;
}

/** A style of yours copied before the designer looks existed, put on its designer look now. */
export function withDesigner(style) {
  if (!style?.mine || style.designer || !style.spec?.design || !style.measure?.shotSec) return style;
  const [lo] = style.measure.shotSec;
  const act = style.measure.active ? (style.measure.active[0] + style.measure.active[1]) / 2 : null;
  return onDesigner(style, designerFor({ avgShotSec: lo / 0.75, activeRatio: act }, style.spec));
}
