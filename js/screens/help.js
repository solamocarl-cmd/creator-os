// The "?" help sheet: what the current screen is for, how to use it, and shortcuts.

import { h, dialog } from '../ui.js';
import { setMeta } from '../store.js';

const HELP = {
  make: {
    title: 'Make a video',
    what: 'The simple way: your video in, an edited one out. Most videos need nothing else.',
    steps: [
      'Drop your video on the box (or tap it to choose one, or Record one now). The app starts listening to it straight away.',
      'Pick a look. Each one is a whole edit: how fast it cuts, the captions, the zooms on your face, the colour and the music. The three at the top are suggested for this video; See all looks shows the rest.',
      'Copy a video you like: drop a TikTok or Reel you saved. Free, on this device, the app reads where its captions are and their colours and highlight, its headline, graphics, zoom-ins, flash or dip transitions, colour, music (and its tempo), sound effects and feel, and edits yours the same way. It stays under your looks for next time.',
      'Make the copy yours (under Copy a video): Keep my brand puts your caption look, colour and @handle on it (from My style). Write what to change in your own words, in English or Tagalog: “captions bigger, no music, warmer, more graphics”, “walang music, mas malaki”, “faster”, “flash transitions”, “yellow”.',
      'Templates (in Pick a look, or the Templates tab): a format for fitness, motivation or life advice, like Myth vs fact or Things I wish I knew. With one picked, Record one now puts its script on the teleprompter.',
      'Pick a length (Auto follows the look) and press Edit my video. You watch the edit before the video file is made.',
      'Not quite right? Try another look: it is quicker the second time, because your video is already listened to. Fine-tune opens the full editor.',
      'Looks good makes the video. Download or share it, and copy the caption the app wrote.',
      'No Claude key is needed, and nothing is paid: without one, the app’s own designer puts cards, big words, icons and animations on what you say, as much as the video you copied has, and its transitions on your cuts. With a key (Settings, paid), the AI team works on every video: the word checker fixes misheard words before they go on screen, the story editor picks the hook and cuts, the graphics designer puts the headline, cards, big words and animations on what you say, and the reviewer watches the edit, fixes text on screen and scores it. With a key, Copy a video you like also has the reference watcher look at the video: its captions, colour, graphics and music. Nothing goes on screen that you didn’t say.',
      'What each specialist did is listed when the edit is done. If one can’t run (no connection), the app’s own rules do that part, and it says so.',
    ],
  },
  templates: {
    title: 'Templates',
    what: 'Formats that work for fitness tips, motivation and life advice, each a whole edit with its own motion graphics.',
    steps: [
      'Each preview plays the template: the headline, the cards, big words, icons and animations. Tap it to watch it bigger, pause and scrub, and read what to say.',
      'Play the previews on: pick one of your videos to see the templates over it instead of the stand-in.',
      'Use with my video opens Make with the template picked. Record with the script opens the camera with the script on the teleprompter.',
      'Say the words the template listens for (“Myth…”, “Fact…”, “Don’t…”, “Instead…”, or “first”, “second”): each gets its card and its animation.',
      'Put it on a video I made gives a video you already edited the template’s look, cards and animations. The edit before it is kept as a version.',
      'Templates use your brand colour (My style). Without one, each shows in its own colour.',
    ],
  },
  more: {
    title: 'More tools',
    what: 'Everything beyond the simple path: your projects, footage, style, the studio, the render queue and settings.',
    steps: ['Tap a tool to open it. Make (the first tab) is always one tap away.'],
  },
  today: {
    title: 'Today',
    what: 'Your posting companion: how the week is going, videos ready to post, and the quickest thing to post when you have no time.',
    steps: [
      'Press “Make a post now”: record or pick a video, and one tap edits, captions and renders it.',
      'Ready posts wait on the shelf. Share sends the video to TikTok, Instagram or YouTube on a phone and copies the caption to paste.',
      'Mark what you posted, so the weekly goal and streak stay right.',
      '“No time today?” lists the quickest options first: share something ready, turn an unused recording into a post, or record today\'s prompt.',
      'Save ideas (with a script for the teleprompter), set your goal and posting days, and add reminders to your phone\'s calendar.',
      'Four steps at the top (Record, The app edits it, Watch it, Post it) show where you are; the big button always does the next one. Edits to watch lists edits waiting for your look.',
      'After you post, open “How did it do?” under Posted and type the views, average watch time and likes from the app (1.2k is fine). After 4 posts, What works for you says which series, hooks, lengths and posting times get you the most views.',
    ],
  },
  quick: {
    title: 'Quick Post',
    what: 'One recording in, one finished post out (or several from a long recording).',
    steps: [
      'Record now (your script scrolls on the teleprompter), choose a video, or pick a recording you have.',
      'Pick a format and a length. “Just tidy it” only cuts pauses, stumbles and retakes.',
      'Press Make my video. It transcribes, measures, edits, adds captions, renders and writes the caption. Claude directs it when you have a key.',
      'You can leave the screen while it works; the result goes on your Today shelf. Fine-tune opens the full editor.',
      'Watch it first (on by default): the app stops before rendering and plays your edit. Looks good makes the video; Fine-tune opens the editor. The edit waits on Today until you come back.',
      'Series: pick Fitness tip, Motivation or Life advice (or save your own) and every episode gets the same length, style, music and closing line, numbered “Episode 3 of …”. Style picks one of the editing styles for this post.',
      'While it works you see the crew (Transcriber, Analyst, Cutter, Captions & sound, Renderer, Writer) and a log of what the editor did. Edit done shows the recording’s length and the post’s, and every cut, caption and sound effect.',
    ],
  },
  studio: {
    title: 'The Studio',
    what: 'Your home screen. The crew shows what Creator OS is working on: a bot walks to its desk when a job starts, and its computer wakes up.',
    steps: [
      'Follow "Make your first video" at the top: it ticks off each step and has a button for the next one.',
      'Drag a file onto any computer and that bot handles it. Lens measures references, Quill transcribes, Scout adds footage.',
      'On a phone, tap a bot and choose Give a file.',
      'Click a bot to meet it, a computer to open its page, or the café, arcade, dance pad, ping-pong table or TV to send someone over.',
      'The room has a few things to play with: pet Byte the cat, switch the lamp, and win a trophy for each video you render.',
    ],
  },
  projects: {
    title: 'Projects',
    what: 'One project per video you make. Each keeps its blueprint, timeline and saved versions.',
    steps: ['Press New project to start one, or make one from the Reference Lab when you create a blueprint.', 'Open a project to review its blueprint, edit the timeline and check it.'],
  },
  project: {
    title: 'A project',
    what: 'Overview, Blueprint, Timeline and QA for one video.',
    steps: [
      'Blueprint: each suggested shot says why. Approve, edit or reject it, or Approve all pending, then Send to timeline.',
      'Timeline: click a clip to change it on the right. Space plays and pauses. Save version keeps a copy you can go back to.',
      'Look & sound (under the preview): pick how captions look (bold word by word, boxed, clean, Cinematic stack (small words over one big word that greys in to white, the key word in your colour, up top while B-roll shows), or your brand: Fitness, Life advice or Motivation, and My brand picks the one that fits each video from what you say, with music to match), a ready colour or your own, your @handle on the video, emoji pops and a progress bar. Use this look for all my new videos makes it your brand. Key words get a highlighter and key lines slam in as big punch text; select a caption to choose its key words or show it big.',
      'Animations (in Look & sound): tap one (a Follow tap, a heart, an arrow, confetti…) to add it at the playhead, then drag it on the preview to move it. They take your accent colour. Place them for me puts them on the words that ask for them.',
      'Make soundtrack: music in the mood of your video (or your own track) with sound effects on the title, the cuts and the call to action, turned down while you talk. It follows the cut: change the edit and it is made again to fit, with the same music.',
      'Remove clip on a shot takes its captions and cutaways with it and moves the rest up, so there is no gap.',
      'QA: lists problems to fix before rendering, like gaps or missing files.',
      'Undo and Redo (Ctrl+Z, Ctrl+Shift+Z) take back any change on the timeline, the look included.',
      'Editor’s notes (under the timeline): a score for the hook, pacing, captions, sound, ending and finish, with a one-tap fix on most notes. Fix everything does them all in one step. With your Anthropic key, Ask the editor takes requests in your own words, and Deeper review with Claude looks at frames of the edit.',
      'Editing style (top of the editor’s notes): pick one of the 16 styles; its captions and colour come at once, the notes judge the edit by its pace, and Apply the style cuts and punches in to match.',
      'Finishing touches: a ready picture finish or Brightness, Contrast, Colour and Warmth; caption size and height. Select a clip for frame-by-frame trim buttons.',
      'Safe zones (under the preview): pick TikTok, Reels or Shorts and Show guides to see where the app’s buttons and description go. The line next to it says if a caption, card or animation sits under them; one tap moves the captions clear.',
      'Revisions: press I and O (or Mark in, Mark out) to mark a part, write what to change (“cut this”, “zoom in”, “captions bigger”, “warmer”, “title: …”, in English or Tagalog), Add, and collect them all. Apply all revisions does them in one step. With your key, Claude does the ones the app can’t.',
      'Mixer (under the tracks): Voice, B-roll sound and Music & effects levels up to 200%; M mutes a group, S plays only that group; music fades in and out. Select an audio clip to fade it on its own. The waveform turns red where the sound would distort. Drop videos or music from your computer onto a track to add them right there.',
      'Export video (under the player) makes the MP4 here and downloads it. Exporting the same edit again is instant.',
      'Delete left and Delete right (Q and W) cut away the part of the clip before or after the playhead; on the main track the edit closes up.',
      'Select a caption, then Style this caption: its own style, font, colours, outline, size and place. Use this spot (or this style) for every caption to make it everyone’s.',
      'Voice note (in Revisions, or press V): say what to change instead of typing it, in English or Filipino.',
      'Quick Post edits in your style: the one in your Editing DNA, or else “Talking-head explainer”, measured from your reference videos (first word first, every breath cut, wide and close in turn, one word on a white box, a headline at the top).',
      'One word (a caption face in Look & sound): one word at a time on a white box, the key words in your colour.',
      'Headline (above Revisions): three headlines from what you said, best first. Tap one to put it on the video, or type your own; with your key, Ask Claude writes three more.',
      'Close shots aim at your face, and Slow push-in (on a selected shot) moves in gently while you talk.',
      'Clean up my voice (in the Mixer): takes out rumble and hiss, makes the voice clearer and evens it out. On by default; untick it to hear the raw recording.',
      'Split screen (on a selected B-roll clip, vertical videos): the B-roll on top and you below, with a line in your colour between.',
    ],
  },
  reference: {
    title: 'Reference Lab',
    what: 'Learn the pacing of a video you like, then make a plan (a blueprint) for your own recording that follows it.',
    steps: [
      'Choose or upload a reference video, or paste a TikTok, Instagram or Facebook link and tap the cuts while it plays.',
      'Choose or upload your recording, then press Measure both.',
      'Say what the video is for (teach, story, promote…) and what viewers should do at the end. The edit opens on the best line for that goal, keeps whole sentences, and cuts greetings, asides and the weakest lines to fit your length.',
      'Pick a creative direction (match, punchier or calmer) and press Create blueprint.',
      'No reference? That works too: the blueprint follows your Editing DNA.',
      'What the app sees in it (under a measured video file, free): a checklist of what it found and what it didn’t (captions with their place and colours, a headline, graphics, zoom-ins, transitions, colour, music and its tempo, sound effects, feel), and frames of the video with pink boxes where it found the captions and blue where it found the headline. It also tells stacked captions (small words over a big one) and counts cutaways (shots away from the speaker). That is what gets copied. Read it again if the video changed.',
      'Editing style library (at the bottom): 16 styles (Cinematic motivation is the one for a podcast with film cutaways), each with what the app does for it and what is yours to do. Make it my style starts every new video in it. A measured reference shows the styles it is closest to, by its pace and, once it is read, by its look.',
      'Copy this edit as my style (under a measured reference): its pace and pauses, and what the app saw (captions, headline, zooms, transitions, colour, music, sound effects), become a style of your own, with your name, colour, caption face and handle if you set them. It is under My styles in the library and in the editor.',
    ],
  },
  footage: {
    title: 'Footage library',
    what: 'Everything you have added: recordings, B-roll, references and music. Files stay in this browser.',
    steps: [
      'Drop files on the box (or anywhere in the app) and say what they are.',
      'Transcribe a recording so cuts land between words and captions write themselves.',
      'Index B-roll for search, so it can be matched to what you say.',
      'Search finds titles, tags, words that were said, and things that are shown.',
      'Sound but a black picture? Phone videos in HEVC convert to H.264 on their own (on import, and older ones in the background); the preview shows the progress and the picture appears when it’s done.',
    ],
    keys: [['/', 'Search']],
  },
  dna: {
    title: 'Editing DNA',
    what: 'Your editing style as settings: pacing, hook length, B-roll, captions, music. Every blueprint follows them.',
    steps: ['Change a setting and save: you get a new version, and you can restore any older one.', 'Claude and your review decisions can suggest changes, but nothing changes unless you accept.'],
  },
  render: {
    title: 'Render',
    what: 'Turn a project into an MP4.',
    steps: [
      'Render MP4 here (or Export video in the editor) makes the video in this browser and downloads it, with a report. The Exported card then shows it, with Share, Download again and Back to editing. The same edit again is instant.',
      'For very long videos or AAC audio everywhere, export a package and run the render worker on a computer.',
      'Download backup saves your projects and settings (not the video files).',
    ],
  },
  settings: {
    title: 'Settings',
    what: 'Claude (with your own API key), on-device transcription, cloud sync to your own Supabase, and display options.',
    steps: ['Everything here is optional. The app works without a key or sync.', 'Display: turn animations on or off.'],
  },
};

const KEYS = [['?', 'Open this help'], ['Esc', 'Close a dialog or card'], ['C', 'Tap a cut (in the tap screen)']];

export function openHelp(route) {
  const info = HELP[route] || HELP.today;
  const keys = [...(info.keys || []), ...KEYS];
  return dialog({
    title: `Help: ${info.title}`,
    body: h('div', { class: 'help' },
      h('p', null, info.what),
      h('ol', { class: 'help-steps' }, info.steps.map((s) => h('li', null, s))),
      h('h3', { class: 'help-sub' }, 'Shortcuts'),
      h('dl', { class: 'help-keys' }, keys.flatMap(([k, d]) => [h('dt', null, h('kbd', null, k)), h('dd', null, d)])),
      h('p', { class: 'muted small' }, 'Tip: drop video or audio files anywhere in the app to add them.')),
    buttons: [
      { label: 'Show the Studio guide again', value: 'guide' },
      { label: 'Close', value: null, kind: 'primary' },
    ],
  }).then(async (v) => {
    if (v === 'guide') {
      await setMeta('guideHidden', false);
      location.hash = 'studio';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  });
}
