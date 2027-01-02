# Creator OS 5.7.0

A local-first video production studio for creators, and a companion for busy weeks:
- **Post even on a day with no time.** Record (with a teleprompter) or pick a video, press one button, and get a finished, captioned vertical video plus a written post caption, ready to share. Make several posts from one long recording on a good day; they wait on a shelf for the busy days.
- Keep a weekly posting goal and streak, an idea bank, and calendar reminders on your posting days.
- Learn pacing from a reference video, or just **paste a TikTok, Instagram or Facebook link**, and have Claude explain how it's edited.
- Transcribe and search your footage on your own device.
- Save your editing preferences as versioned **Editing DNA**.
- Review an editable shot-by-shot **blueprint**, cut like a professional editor toward **what the video is for** (teach, tell a story, sell, share an opinion, news, entertain, or just tidy), by rules or by Claude.
- **Cuts that keep only what matters**: whole sentences toward the goal, and inside the lines that stay, the stutters, phrases said twice, false starts and filler ("you know", "I mean") go. A point made twice is made once.
- Finish on a frame-accurate **timeline** with **animated captions** (the word being said lights up, the **key words** get a highlighter in your accent colour, and key lines slam in as **big punch text**), a title card that pops in, an end card that slides up, and emoji pops.
- **Make the captions your brand**, for **fitness, life advice and motivational** videos: one brand (the same bold font, **your own colour**, your **@handle** on every frame) with three looks, **Fitness** (slanted capitals, key words on a bar), **Life advice** (calm, key words underlined) and **Motivation** (big words that build as you speak). **My brand** picks the right one for each video from what you say, with music to match, and one button starts every new video with it.
- Drop **animations made with Remotion** on the video: a Follow button that gets tapped, a heart that pops, a hand-drawn arrow or circle, confetti, a tick or a cross, Link in bio, a 3-2-1 countdown, WOW!, a NEW badge, a comment bubble, a ringing bell, all in your accent colour. Or let what you say place them.
- Add a **soundtrack in the mood of the video**: music the app composes for each edit, or your own track, with **sound effects** on the title, the cut out of the hook, cutaways and the call to action, all turned down while you talk.
- Render a full-quality MP4 **in the browser**, including on a phone, or with the **FFmpeg render worker**.

Your library lives in your browser. Video only leaves the device when you turn on sync to **your own** Supabase project. Text measurements and sample frames only go to Anthropic when you add **your own** API key and ask Claude.

## New in 5.7: the limits, fixed

- **Sharper copies of a link.** The recorder shows the player as tall as your window allows, with
  **⛶ Full screen** for the sharpest copy, and says how many pixels it gets (the copy is read at
  that size: it was 340×604, now about 460×820 in a normal window).
- **Instagram and Facebook recordings stop by themselves.** Press play in the player; when the
  video ends (the picture stands still with no sound) the recording stops and is copied. A player
  that starts the video again at once still needs Stop.
- **Phones copy a link whole too.** Recording a player needs Chrome or Edge on a computer; on a
  phone the same box says how to save the video from TikTok, Instagram or Facebook, and
  **Choose the saved video** copies it whole, the same as a recording.
- **Words already in your video are covered.** A recording that already has captions burned in
  (from an earlier edit) is noticed when you add it, and the edit puts a dark band over the old
  words with the new captions on it, so the two never show over each other. The review says so,
  with **Show the old words again** to take the band off. A title burned in at the top is
  covered while the new title card is up. The clean recording is still best.
- **Serif caption letters are copied.** The reader looks at the captions in sharp frames and
  tells serif letters (thin across strokes, like Georgia or Playfair) from sans ones; a reference
  with serif captions gets the serif caption font.
- **Small, thin captions are read more reliably.** The reader's frames are taken at twice the
  size and shrunk exactly, so thin words on a light background aren't blurred away (a designer
  reference with small captions was being read as having none).

## New in 5.6: the best clip, previews, links copied whole, and Designer looks checked

- **The blueprint picks the best B-roll clip itself.** B-roll nobody has indexed yet is indexed
  when the blueprint is made, so every cutaway can be the clip that shows what you say there,
  starting at its best moment. Each cutaway card says what it matches ("Best match for “Cardio
  burns the most fat.” (26)") and lists the other clips that fit, best first, with their scores;
  choosing another starts it at its own best moment. The same clip twice in a row looks like a
  mistake, so the second cutaway takes the next best clip, but only when it fits nearly as well,
  and the card says so.
- **Preview before it goes to the timeline.** Every shot and cutaway has a Preview button that
  plays just its piece of the clip. The soundtrack card has a music choice (the best fit for your
  video, any of the seven moods, your own tracks, or none) and **Play the music**: you hear the
  same piece the timeline gets (same mood, made for this video's length), without your voice and
  sound effects. What you listened to is what goes to the timeline.
- **Copy a video from its link, whole.** Paste a TikTok, Instagram or Facebook link (Make →
  Copy a video you like, or the Reference Lab) and press **Record it**: the video plays in the
  platform's own player and the app records just the player, with its sound, in this tab. The
  recording stays on this device and is read like a video you drop in: its format, cuts, zooms,
  transitions, captions and subtitles, graphics and pages, colour, music and sound effects. With
  TikTok it starts and stops by itself. Needs Chrome or Edge on a computer; on a phone, save the
  video and drop the file, or tap the cuts for the pace only (5.7 makes both easier). Checked end to end: the style
  copied from a link is the style copied from the same video as a file (the same look,
  captions, colour, cuts, pace, music and sound effects). If only the sound reaches the
  recording, or no sound does (a muted tab), it says so instead of copying half a video.
- **Every Designer edit look checked on real recordings** (Studio kinetic, Podcast glow, Red
  serif, Bold editorial, Cosmic, on a Taglish talk and a fitness talk). Fixed on the way:
  - the words said under the end card had no captions; the end card now moves to the top while
    you're still talking,
  - a page could hide a word it didn't show; a page now shows every word said while it's up
    (the next clause joins it, or the page ends before it), and captions stay under pages,
  - pages were placed from the word times before the look's pause cuts, so one could run over
    the next line; they are placed from the final cut,
  - a long line on the kinetic and serif list pages ran off the page ("…the most fat. f"), the
    editorial list didn't wrap, and the cosmic checklist cut lines off with "…"; every list page
    now wraps (smaller only when it has to) and shows the whole line,
  - the cosmic checklist card said "Daily habits" over any topic; it now says Checklist, or Key
    point on a comparison.
  The check: every word said is on screen while it's said, once and in order; no letter is cut
  off at an edge or outside the safe area, and no page's words run off the page; no text is
  drawn over other text; pages are never back to back; the render finishes and checks out.
- **The music's tempo is read the same every time.** The same song could read 80 or 140 beats a
  minute (so calm music or tense music) depending on where the file started to the millisecond;
  a file and a recording of it then copied different music. The tempo is now read at sub-steps
  and added up, and gives one answer; checked against librosa on the test songs.

## New in 5.5: every caption word on the beat of your voice

Whisper writes the right words but its word times are rough: it times a word from where it was
"looking" while writing it, so captions lit up late, and a word could stretch over a pause. Now
every word is lined up with your voice, letter by letter, by a second on-device model (Meta's MMS
forced aligner, which hears letters every 20 ms in English, Tagalog and 1,100 other languages).

Measured in the browser on your test recording, against the same aligner at full size:

| | Whisper's own times | Lined up with your voice |
| --- | --- | --- |
| How far a word's start is off (median) | 142 ms (up to 1.5 s) | 8 ms |
| Word starts within 50 ms | 10% | 90% |
| Word starts within 100 ms | 39% | 95% |

On seven clips of English, Tagalog and Taglish (622 words), word starts went from 115 ms off
(median) to 10 ms, with 91% within 50 ms.

- **Captions light up when you say the word**, not a beat later, in every caption style, the
  preview and the MP4 (each word within half a frame of its start).
- **Captions are exactly the words in the transcript**, in order, none dropped or doubled (checked
  through cut edits: every word left in the edit is in a caption once).
- **Cuts at pauses fit the voice.** At a pause, a word's end is where your voice really stops (a
  held “s” is kept), and the next starts where it comes back, so a cut doesn't clip a word.
- **Words the word checker fixes are timed too**, from the sound, not spread over the old
  words' times.
- **Videos transcribed before are lined up** the next time you make them: quick (about half the
  length of the video), and your words, fixed ones included, stay exactly as they were.
- It's a one-time download of about 320 MB (Settings → On-device AI → Download for offline
  includes it). If it can't load, the words keep Whisper's times and the app says so.

What it can't do: line up a word that isn't what you said. If Whisper misheard a word, the wrong
word is timed to the sound of the right one. Numbers written as digits (“2000”) have no letters to
line up, so they're placed between the words around them. Check the words before you post.

## New in 5.4: transcription you can trust in English, Tagalog and Taglish

Measured on Google's FLEURS Filipino recordings, English said with a Filipino accent, and clips
that switch between the two, in the browser, still free and on the device:

| | Words wrong before (small model) | Now (large model, in the browser) |
| --- | --- | --- |
| Tagalog | about 1 in 3 | about 1 in 9 (10.9%; much of the rest is spelling variants: *kanya / kaniya*) |
| English with a Filipino accent | 11% (“So wala you win”, “I hear this code”) | 6% (“So whether you win”, “I hear this quote”) |
| English and Tagalog mixed in one clip | its last sentence could be lost | all of it kept, 26% wrong on a hard test clip (a Swedish name, and “thus the hard work matters” heard as “does the heart matter”) |

- **A bigger, better speech model is the default on a computer**: Whisper large turbo (about
  1.1 GB, downloaded once, then offline). If you had the old default (small), you're moved up
  once. Phones and tablets keep the small one (about 250 MB); a computer that runs out of memory
  uses small instead and says so. Either can be chosen in Settings → On-device AI.
- **It is slower, and that's the price of getting the words right.** On a 4-core computer the
  large model took about 70 s for a 25 s clip (about 3 s per second of video, so roughly half an
  hour for a 10-minute video; faster with more cores). The small one took 18 s, but wrote “So wala
  you win” and “I hear this code” for “So whether you win” and “I hear this quote”.
- **Taglish comes out as you say it.** Whisper writes one language per window: told "English" it
  translates your Tagalog into English, told "Tagalog" it keeps your English words in English. So
  whenever Tagalog is heard at all (checked at the start, middle and end of a long video), it
  writes in Tagalog mode, and only clearly all-English speech in English mode. Choosing "Tagalog /
  Taglish" in Settings no longer turns plain English into Tagalog spelling.
- **No more lost sentences.** Whisper hears 30 s at a time; each window now starts where the last
  whole word ended, so nothing falls between two windows (a whole sentence could go missing before).
  And when Whisper stops early at the end while you're still talking, it listens again from the
  last word it wrote.
- **Videos transcribed before are heard again** the next time you make them (unless the word
  checker already fixed them).

It isn't perfect, and no transcription is: names, numbers and mumbled words still come out wrong
sometimes. Check the captions before you post (tap a caption on the timeline to fix it).

### Long videos import

A 5 to 20 minute phone video (HEVC, the kind that plays sound over a black picture) used to
convert slowly, then stop and vanish: the converter held the whole converted video in the
browser's memory, then copied it, and a long one ran out. Now:

- **Over two minutes, it converts a minute at a time** and puts the pieces back together as it
  goes, so the converter never holds more than a minute. Every frame keeps its exact time and the
  sound is the original's (tested: a 3-minute HEVC video, 5,400 of 5,400 frames, each within
  0.00 ms of its time, all 8,439 sound packets; a 10-minute one imports start to finish).
- **The converted file is smaller**: capped at 12 Mbps (plenty for 1080p), so a 20-minute video
  stays under about 2 GB to store.
- **It never just disappears.** If the converter goes silent for two minutes it is stopped, and
  the Make screen says what went wrong and what to do (close other tabs, or export as H.264). Not
  enough room says so too, including the case of a private or incognito window, where the browser
  keeps very little.
- The percentage counts the whole video, not each piece.

It takes time: here a minute of 1080×1920 HEVC took about 95 s to convert (faster with more cores,
in Chrome or Edge). Keep the tab open while it works.

### Also fixed

- **Templates keep their ending.** With every point heard (the better speech model hears “myth” and
  “fact” each time), the last point's animation ran into the end and pushed the Follow out. The
  ending's place is now kept for it.

### A preview for every editing style

Each card in the **Editing style library** (Reference Lab) now plays a short sample in that
style: its captions and key words, its title, its full-screen pages, its frame and colour, and its
pace (the picture cuts and punches in as often as the style does). Styles that keep text to a
minimum show only the line that matters. **Play the previews on** one of your own videos to see
the style on you. Only the previews on screen play; tap one to pause it.

## New in 5.3.1: copying a designer reference copies its look

- **Copy a video you like** (Make) and **Copy this style** (Reference Lab): when the reference is
  one of the Designer edits looks (it matches one at 50% or more), your copy is that look whole:
  its captions, pages, frame and colour, with the reference's own pace and your @handle. Before,
  a copy was rebuilt from parts and came out with generic captions, icons, big punch words and a
  title box the reference doesn't have. Copies you saved before are put on their look when used.
- **A clean look stays clean**: the free graphics designer no longer adds icons, big words or
  cards on top of a style that has none, and a designer look has no title box.
- **Your brand doesn't override a designer look**: only your @handle comes along (your caption
  face and colour stay for the other styles).
- **The Reference Lab reads old references again**, so ones read before 5.3 get their design.
- **Pages on real speech**: pages now work with the words as the app hears them (they could
  stop the edit before), show a phrase that stands on its own ("you win, you're not that good"),
  light up the word the line lands on, and fit the screen. Red serif statement pages are the red
  page; the question marks are only for questions.
- **Captions**: every group has its big word (a key word or not), and the words that lead into
  a key word stay with it ("you're not that **bad**").

## New in 5.3: Designer edits

Five new library styles in a new group, **Designer edits**, each copied from a style of edit you
sent and set up for fitness, life advice and motivation. Each has a Make card too.

- **Studio kinetic** (Make: Gym promo): one huge clean word as you say it, the lead-in words small
  above it ("one of the hardest" over **workouts**), the next words tucked in under it, and a dark
  vignette. Pages: a light page with your clip in a frame and the move written huge down the side.
- **Podcast glow** (Make: Podcast glow): small white words over one big glowing peach word. Pages:
  light paper with a headline and two bars ("most people quit in week two").
- **Red serif** (Make: Red serif): bold sans words with the key word in big red italic serif.
  Pages: deep red with a question set in sans and italic serif ("paano ka magiging consistent?").
- **Bold editorial** (Make: Bold editorial): your video in a rounded card on black, big italic
  words with small serif words tucked in, the key word in green. Pages: numbered light and green
  halves ("1. warm up properly", "2. train with intent").
- **Cosmic subtitle** (Make: Cosmic): a blue night tint, a halo around you, a one-line subtitle with the key
  word in light-blue italic serif, and the big point word on top with an orbit. Pages: a glass
  habit card ("Daily habits").
- **Pages on their own.** The page designer reads what you say: a list ("first", "una",
  "pangalawa"), a question ("how", "paano", "bakit"), a number or "most", or a strong line, and
  puts a full-screen page on it for a few seconds, never too many and never back to back. Pages
  are on the Graphics lane, so you can move, trim or delete them.
- **The reader sees the design**: the reference's accent colour, how much of it is full-screen
  pages and whether the video sits in a card. It shows as a ninth row in What the app sees in it,
  and it counts when matching (each of the five references matches its style).
- Fonts are bundled and work offline (Inter, Poppins, Playfair Display, Instrument Serif; all OFL).
- Not copied (say so in the Lab too): 3D objects and icons, cutting a person out of the picture,
  phone and laptop mockups, AI backgrounds, the exact photos on the pages, and the creators' own
  names and logos. Put your own photo or clip on a page instead.

## New in 5.2: Cinematic stack

- **Cinematic stack captions** (Look & sound → caption style): a few small words over one big
  word, the word that ends the thought ("and I'm" over **obsessed**, "and they" over **give up**).
  The big word comes up grey and turns white as you say it, or your colour when it is a key word
  (red, like the cinematic motivation edits, or your brand colour). A dark film fade sits at the
  bottom under the words, and while B-roll is on screen the words move to the top. Grouped by
  meaning in English, Tagalog and Taglish; the same in the preview, the browser render and the
  FFmpeg worker.
- **The reader knows stacked captions and cutaways.** In a reference, small words touching one
  big word are read as Cinematic stack (and sized by the big word), and shots that look nothing
  like the main shot are counted as cutaways (B-roll, film clips). Both show in What the app sees
  in it, and both count when matching a style.
- **Cinematic motivation (podcast + film cutaways)**, a new library style and a Make card
  (Cinematic): fast cuts, stacked captions with the key word in red, moody film colour, cinematic
  music. A podcast-style reference with film cutaways now matches it instead of Whip pans. The
  cutaway clips are yours to bring: put them in the Footage library and the app puts them on the
  words they match.

## New in 5.1: see what was copied

- **What the app sees in it**, in the Reference Lab, for a video file: a checklist of the seven
  things it copies (captions, headline, graphics, zoom-ins, transitions, music, sound effects),
  each marked found or not found with what it saw (place, colours with swatches, size next to the
  app's, how often, tempo), plus colour and feel. Under it, frames of the reference with a **pink
  box where it found the captions** and a **blue box on the headline**, so you can check it
  against the video yourself. Free, on the device; the reading is kept, so it's done once. Copy a
  video you like (Make) saves the same reading.
- **The closest styles are matched by look, not only pace.** A slow talking video with bold
  captions, zoom-ins and sound effects no longer comes out as "Documentary 100%": the match also
  compares its captions, zooms, sound effects and feel with what each style does, and says so.
- **Copy this edit as my style** copies the look too (captions, headline, zooms, transitions,
  colour, music, sound effects), not only the pace; your colour, caption face and handle win when
  you set them.

## New in 5.0.1

- A pasted link with no cuts tapped no longer shows "1 shot" and 0% style matches. The Reference
  Lab says plainly that nothing is copied from it yet, how to tap the cuts, and that to copy the
  whole look (captions, graphics, zooms, transitions, music) you save the video and drop the file
  on *Copy a video you like*.

## New in 5.0: copy any video for free

Copy a video you like no longer needs a Claude key or any money. The app reads the reference **on
your device** and writes the same notes the paid reference watcher does, so your video comes out
looking like that one:

- **Captions**: where they sit (the exact height), how big they are next to the app's own, the
  letter colour, the colour of the highlighted key words, a thick outline or a box behind them,
  about how many words show at once, and a one-word style.
- **Graphics**: a headline over the opening, big words, pop-up stickers, chapter cards and a
  progress bar, and how much of it there is (none, some, lots).
- **Camera and cuts**: punch-in zooms at the cuts and how close, slow push-ins, and **flash and
  dip-to-black transitions**.
- **Colour**: the grade, as one of the app's picture presets.
- **Sound**: whether there's a music bed, its tempo and brightness (the mood), and sound effects on
  the cuts.
- **Feel**: calm, warm, intense or high-energy, from the pace and the sound.
- **Format**: if the reference was transcribed and follows a template ("myth… fact…"), the
  template comes with it.

Then **make it yours**: *Keep my brand* puts your caption look, colour and @handle on the copy, and a
box takes what to change in your own words, in English or Tagalog ("captions bigger, walang music,
warmer, more graphics, faster, flash transitions, yellow").

Without a key, the video you make in that style also gets the **app's own graphics designer**:
cards on "myth / fact / don't / instead / number one" (and the Tagalog words), big words on a
number, icons on topic words (water, sleep, workout, money…), a cross on "stop / huwag" and a tick
on "do this / gawin", all from what you said and as much as the reference has. The same checks as
the AI team's designer place them: nothing goes on screen that you didn't say.

**Transitions** are new on the Animations track: a white flash or a dip to black, centred on a
cut, in the preview, the browser render and the FFmpeg worker. Click one to change or delete it.

Also: a flash on a cut is now counted as a cut (it used to hide the change of shot).

What it can't copy yet is said: whip pans, dissolves, and the reference's exact stickers and font
(it reads text's place, size, weight and colours, not the words or the typeface).

## New in 4.9: the AI team

Before 4.9 the seven Studio bots were a picture of the app's own rules; Claude was asked once, to
direct. Now, with your Claude key, five of them are **specialists, each its own Claude request with
its own instructions and one job**, and every one of them is checked against what you actually say:

- **Word checker** reads the transcript before anything goes on screen and fixes words the
  speech-to-text misheard (sound-alikes, names, fitness terms, Tagalog and Taglish), in the words
  you used: it never translates or rewrites. The fix is kept on the recording, with the words as
  heard, so captions, headlines and cards all use it.
- **Reference watcher** (in *Copy a video you like*) looks at frames of the video you want yours to
  look like, with its measurements, and writes down its captions (style, font, size, place,
  colours, key words), headline, graphics, zooms, colour and music. That goes into the copied
  style, so your video comes out looking like *that* video, not like every other. What the app
  can't do yet (for example whip transitions) is said, not faked.
- **Story editor** picks the hook and cuts, knowing your niche, the reference style and the
  template.
- **Graphics designer** designs the cut line by line: the headline, which words to highlight, and
  where a chapter card, big words, an icon or an animation goes. Words on screen must be words you
  said, in order; a headline must be grounded in what you said. Ideas that fail are left out and
  counted.
- **Reviewer** watches frames of the finished edit, scores it, fixes text on screen (misheard
  captions, a card that says more than you did) and removes clutter. It can't write a claim you
  didn't make, and it never touches your call to action.
- **What your videos are about** (Settings → Claude) goes to every specialist.
- The Studio says which bots are Claude and which are the app's own code; Make says whether the
  team is on; the edit log says what each specialist did.
- Captions move below a chapter card while it shows, so they don't cover it.
- A video makes about six Claude requests (the four specialists, headlines and the post caption;
  the reference watcher once more when you copy a video), billed to your
  Anthropic account. Without a key, or when a request fails, the app's own rules do that part.

## New in 4.8: templates for fitness, motivation and life advice

- **A Templates tab** with 11 formats that keep coming back on TikTok, Reels and Shorts in your
  niche: *Workout in 4 moves*, *Myth vs fact*, *3 mistakes killing your progress*, *Do this, not
  that* and *Day 1 vs now* (fitness); *Hard truth*, *If you need to hear this today* and *3 rules I
  live by* (motivation); *Things I wish I knew at 20*, *Answering your question* and *POV* (life
  advice). The formats are the idea; the designs are the app's own.
- **Every template has motion graphics**: a headline hook, chapter cards with their own label
  and chip (MYTH, FACT, MOVE, RULE, LESSON…), big words, icons, animated captions, and animations
  (a 3-2-1, a cross on a myth and a tick on a fact, a comment bubble, sparkles, confetti, Follow,
  a heart, a bell).
- **A preview for each**, playing those motion graphics on a stand-in of you talking, or over one
  of your own videos. Tap one to watch it bigger, pause and scrub, and read what to say.
- **Use one**: *Use with my video* opens Make with it picked; *Record with the script* puts its
  script on the teleprompter; *Put it on a video I made* restyles one you already edited (the
  edit before is kept as a version).
- **It listens to you**: say "Myth…" and "Fact…", "Don't…" and "Instead…", "Before…" and "Now…",
  or count your points off, and each one gets its card and its animation in the edit.

## New in 4.7: fix the edit yourself, fast

- **Export video in the editor.** Under the player: the MP4 is made right there, in this browser, and
  downloaded, then shown with Share and Download again. Exporting the same edit again is instant
  (the last export is kept, one per project), and when only pictures, captions or graphics changed
  the sound isn't mixed again.
- **A real mixer.** Voice, B-roll sound and Music & effects up to 200%, **M** to mute a group and
  **S** to hear only it, music fades in and out (0.5 to 3 s), and fades on any audio clip. The
  waveform on the tracks follows the levels and turns red where the sound is loud enough to
  distort. The preview, the browser export and the FFmpeg worker all play the same mix.
- **Delete left / Delete right** of the playhead (**Q** / **W**), like CapCut: on the main track the
  rest of the edit closes up, with its captions and sounds.
- **Style one caption.** Select a caption: its own style, font, text and highlight colour, outline
  and size, and arrows to move it. **Use this spot for every caption** makes its place everyone's;
  **Use this style for every caption** copies its look. Every caption can also move left or right
  in Finishing touches.
- **Voice notes.** In Revisions, tap **Voice note** (or press **V**) and say what to change, in
  English or Filipino. It's written into the note at the playhead; check it and Add.

## New in 4.6: motion graphics like the creators you follow

- **Icons that pop in.** When you say a word with a picture (idea, protein, workout, sleep, water,
  money, goal, mindset, discipline, mistake, progress…, in English and Tagalog), a glass tile with a
  3D icon pops in over your chest with the word under it, glowing in your accent colour, then
  floats away. 26 icons, picked for fitness, life, motivation and advice talk.
- **Big words.** The strongest phrases land in two big lines over the chest: the lead-in in white,
  the strong word big in your colour ("PROTECT YOUR / SLEEP"). Each word rises out of a blur as you
  say it; the coloured line lands with a little bounce.
- **Captions step aside** while an icon or big words are up (the graphic says the words), and come
  back right after. Delete one and its captions are there again.
- **Spaced out, never busy.** About one icon every 6 seconds and big words every 9 at most, never two
  at once, clear of the title and the chapter cards. Phrases start at a natural break and keep a
  number with its unit ("walong oras", "30 grams").
- **Yours to change.** Icons and big words get their own Graphics lane over the captions. Tap one to
  pick another icon or retype the words (a | starts the coloured line); **+ Icon** and
  **+ Big words** add one at the playhead from the word you say there. Turn either off in Editing
  DNA. Documentary, silent vlog, retro film and anime styles leave them out.
- The same in the preview, the in-browser export and the FFmpeg worker.

## New in 4.5: edit on the tracks like a phone editor, and the reference look

- **Tracks you edit by hand.** The playhead stays in the middle and the tracks slide under it:
  swipe to move through the video, pinch (or Ctrl + scroll, the slider, + / −, Fit) to zoom. Shots
  show their pictures and their sound; music shows its sound.
- **Tap, trim, drag.** Tap a clip to pick it: drag its white handles to trim it (the shots after
  it move up, and the captions of a trimmed part go with it), drag it to move it, drag a shot to
  put it elsewhere in the order (its captions come along). Edges snap to the playhead and other
  clips, with a guide line.
- **Split, Delete, Duplicate** buttons, and keys: S or Ctrl+B splits, Delete deletes, Ctrl+D
  duplicates, arrows step a frame (Shift: a second).
- **Captions like the reference.** One word at a time, as you said it (no capitals the
  transcriber added, the comma kept), black on a small white box at chest height, popping in.
  Key words get your accent colour. Never a second word stacked above.
- **A hard punch-in on each key word.** The picture jumps closer exactly as a number or a strong
  word is said, then back out on the next cut.
- **Chapter cards.** When you count your points off ("first…", "second…", "number three",
  "una…", "pangalawa…"), each gets an "IN THIS VIDEO · 01 / 03" card: the point in two lines on
  a dark top half, you in the bottom half, dissolving in. Edit the text or the bar's label in the
  inspector; the cards number themselves.
- **The hook is whole words.** The title card never ends in "…" or on a word like "because".

## New in 4.4.2: the edit understands what you said

- **It reads Taglish.** Tagalog and Taglish videos are read as well as English ones: greetings
  ("welcome back sa channel ko"), announcements ("ngayon, pag-uusapan natin…"), restarts ("wait,
  ulitin ko"), sign-offs ("yun lang muna", "salamat sa panonood") and calls to action ("i-follow niyo
  ako", "comment ka…") are found and left out or kept at the end.
- **More filler and repeat words cut.** Inside the lines that stay it cuts "ano,", "parang,", "alam mo
  yun", "diba", "kumbaga", "gaya ng sabi ko", stutters like "isa, isang" and "is is", and a phrase said
  twice ("yung una, yung unang…"). "Alam mo ba…" and "what it is is…" are left alone.
- **Repeats and recaps.** A line that says again what was already said ("ulitin ko…", "like I said…",
  "again…") is cut and the first time stays, even when the recap sums up points from several lines.
  A sign-off that only sums up ("so yeah, those are the three mistakes") is cut too.
- **The lines that carry the message stay.** Each line is scored for its strong words (numbers,
  "biggest", "secret", "mistake", "kalaban", "pinaka…", the topic of the video), so a short punchline
  like "Consistency over intensity." survives when the post is trimmed to length, and the strongest
  line opens the video.
- **Motivation and life advice have their own goal.** The Motivation and Life advice looks and series
  use a new **Motivation or advice** format that knows motivation and advice lines, in English and
  Tagalog.
- **Captions light the right words.** Tagalog function words (ang, yung, mo, ka, ng, pero, kasi…) are
  never highlighted; Tagalog strong words and numbers (isa, tatlo, sampu, sikreto, mali, taba,
  pumayat…) and a number with its unit ("one gram", "seven hours") are.
- **It tells you what it understood.** After an edit, the summary says what the video is about, the
  goal it was cut for and its main message, then what it left out (the greeting, a sign-off, an
  aside, a repeat…) and how many filler words, stutters and false starts it cut.

## New in 4.4.1: the tracks by the video

- In the editor's Timeline tab the tracks are right by the video, so cutting is quick. On a wide
  screen the video is on the left and the tracks (with the clip you picked) are beside it. On a phone
  the video stays in view, smaller, with the tracks right under it while you scroll; the track
  buttons are one row you swipe.
- Format and safe zones, editor's notes, the headline, revisions, look & sound, finishing touches and
  versions come after the tracks.

## New in 4.4: drop your video, pick a look, it edits itself

- **One simple path.** The app opens on **Make a video**: drop your video (or record one), pick a look,
  press **Edit my video**, watch the edit, then make the video. Everything else (Today, Projects,
  footage, style, the studio, settings) is under the **More** tab. The bottom bar has four tabs.
- **Looks.** Each look is a whole edit (how fast it cuts, captions, face zooms, colour and music): Talking
  head, Fitness tip, Motivation, Life advice, Fast cuts, Clean and minimal, Mini story, Retro film and Vlog,
  plus every editing style under See all looks. Three are suggested for your video, each shown on a frame
  of your own video.
- **Copy a video you like.** Drop a TikTok or Reel you saved: the app measures its pace, pauses, captions
  and colour, and keeps it as one of your looks.
- **Try another look** after the edit: it takes about a second, because your video is already transcribed and measured.
- **Better edits.** Captions now run under the headline from the first second, so the hook always has
  captions. The look you pick keeps its own caption style. The edit is named after its headline, not
  your opening hello. Tagalog and Taglish filler words ("ano", "tapos", "kasi") are cut, and Tagalog
  hook words count when the hook is chosen.
- **More accurate speech.** The default speech model is now the larger, more accurate one (about 250 MB
  the first time), which is much better with Tagalog and Taglish.
- **Claude is optional.** If Anthropic refuses your key, the app remembers that and keeps editing on its own,
  and Settings says what to fix. Headings use the regular font, which is easier to read.

## New in 4.3.2

- **Revisions with a key Anthropic refuses:** the revisions the app makes itself (cuts, caption size, picture) are still applied, and the ones that need Claude stay in the list with the reason, instead of nothing being applied.

## New in 4.3.1: faster everywhere

Measured on a so-so phone connection (150 ms a request, 200 KB/s) and a 4-core computer with no graphics chip:

- **Opens at once.** The app's files are read from what it saved on the device first: opening it again took 5.1 s on that connection and now takes 0.16 s, with nothing downloaded (offline too). A new version saves itself in the background and the app offers **Reload**.
- **First visit about 2.7× faster** (5.2 s → 1.9 s, 1.77 MB → 383 KB): each screen, the Claude library and the sync library load when they are first needed, and the other screens are fetched while the app sits idle, so moving between screens stays instant.
- **Quick Post starts listening as soon as you choose a video**, while you pick the format and length; listening and measuring run at the same time instead of one after the other; and measuring takes its pictures (for your face and the samples) in the same pass that checks every frame, instead of seeking through the video again: measuring went from about 12 s to under 4 s on an 11 s clip.
- **The picture finish** (brightness, contrast, colour, warmth) runs on the graphics chip when that is faster on the device (it times both once), with the same colours; the JavaScript way is about 20% faster too. It was most of a render's time.
- Tests: `tests/e2e/speed.cjs` (with `tests/e2e/slow-server.cjs`) times opening and switching screens against budgets and checks that a new version arrives; `grade.cjs` checks the faster finish gives the same pixels; `pipeline-speed.cjs` and `editor-speed.cjs` time each Quick Post step and the editor on any recording.

## New in 4.3: better videos, fewer steps, and what works for you

- **Close shots aim at your face.** The app finds you in the picture on the device (MediaPipe face detection, no upload), and every close shot and reframe centres on your face instead of the middle of the frame. **Slow push-in**: shots move in gently while you talk (on in the Talking-head explainer style, a switch on any shot).
- **Clean up my voice** (Mixer, on by default): takes out rumble and background hiss, cuts the boxy tone, adds clarity and evens the level, then the whole video is set to the loudness TikTok and Reels expect. The same in the preview, the browser render and the FFmpeg worker.
- **Headline choices**: three headlines from what you said, best first (whole phrases, never cut off mid-thought, greetings last), shown under Edit done and in the editor's **Headline** panel. Tap one to use it, type your own, or with your key ask Claude for three more.
- **Split screen** (on a B-roll clip in a vertical video): the B-roll on top, you below with your face centred, an accent line between.
- **Watch it before it renders**: Quick Post stops after the edit and plays it to you. **Looks good: make the video** renders it; **Fine-tune it first** opens the editor. Waiting edits show on Today under **Edits to watch**.
- **Four steps to a post** on Today (Record, The app edits it, Watch it, Post it): the big button always does the next step.
- **Series**: Fitness tip, Motivation and Life advice presets (length, style, music and closing line), or save your own; each post is numbered as the next episode. Pick an editing style per post too.
- **Results and what works for you**: after posting, type the views, watch time and likes (1.2k works). After 4 posts, Today says what gets you the most views, like “Your “Fitness tip” posts get 4× your usual views, and people watch 72% of them”, by series, kind of hook, style, length, day and time, with all the numbers in tables.
- **Tagalog and Taglish**: the speech model detects the language; captions and headlines handle Tagalog words.
- **Steadier and offline-safe**: buttons no longer shift on hover (one could shake under a resting pointer), and a test checks that every module the app loads is cached for offline use.

## New in 4.2: edits like your reference videos

- **Talking-head explainer**, a style measured from your two reference videos: it starts on your first word, cuts every breath (no pause over a quarter of a second stays), switches between a wide and a close (1.2×) shot on your sentence breaks every few seconds, shows one word at a time on a white box the size of theirs, and opens on a two-line headline at the top (white, then your colour) for 4 seconds.
- **Quick Post edits in a style now.** Before, it never used one. It uses the style in your Editing DNA, or this one when you haven't picked one. The live log says which, and the video, its captions and its music all follow it.
- The style library opens on it, under **From your videos**. In the editor, **Apply the style** does the same to any edit.

## New in 4.1: finishing like a pro editor

- **Safe zones** (under the preview): guides for **TikTok, Instagram Reels or YouTube Shorts** over the preview (the top bar, the button column, the description), and a check of every caption, card, animation and your handle against them, drawn the way the renders draw them. If something sits under the app's buttons, it says what and when, and one tap moves the captions clear (one Undo takes it back). Captions on vertical videos now stay clear of the button column by default, and a long caption takes another line instead of losing its last words.
- **One word captions**: a new caption face, one word at a time on a white box that pops in, the key words in your colour. The same in the preview, the browser render and the FFmpeg worker.
- **Revisions**: mark a part of the timeline (**I** and **O**, the Mark in / Mark out buttons, or the selected clip), say what to change, Add, and collect as many as you like. **Apply all revisions** does them in one step, one Undo. The app does the common ones itself, in English or Tagalog: cut this (*tanggalin*), cut the pauses here, zoom in, show this big, captions bigger, smaller, higher or lower (*palakihin*), one-word captions, music louder or quieter, warmer, cooler, moody, black and white, a title or end card in quotes, a #colour. Anything else goes to Claude with its time range, when you have your own key.
- **Mixer** (under the tracks): **Voice**, **B-roll sound** and **Music & effects** levels, each moving every clip of its group together, as one undoable step. The music level carries over when the soundtrack is made again for a new cut.
- **Drag and drop onto the timeline**: drop videos or music from your computer straight onto a track, at the moment you drop them (on the main track, a new shot at the end). They are imported to your library on the way.
- **Copy an edit as your own style** (Reference Lab, under a measured reference): the app turns how the reference is cut (its pace, its pauses, its captions, its sound, its colour read from its frames) into a style of your own, with your name, colour, caption face and handle. It shows in the library under **My styles** and in the editor's Editing style; the editor's notes judge your edits by it, and a video keeps its style even if you delete it later.
- **Quick Post, live**: the crew at work (Transcriber, Analyst, Cutter, Captions & sound, Renderer, Writer), each with what it is doing right now, counters for cuts, captions, sound effects and graphics, a log of what the editor did (“Removed 1 retake”, “Cut 7.3 s of pauses”, “Placed 3 sound effects”), a clock, and an **Edit done** card: the recording's length and the post's (“16.9 s → 9.6 s · 43% shorter”), and what was done. The facts stay with the post.
- **Exported** card after **Render MP4 here**: the video to watch, its length, size, file size, sound and render time, whether it passed its checks, and Share (on phones), Download again and Back to editing.

## New in 4.0: your primary editor, anytime, anywhere

- **Safe and ready** (Settings, and a card on Today when something needs you): your files protected from the browser clearing them, a **full backup with your videos** in one `.creatoros` file that restores on any phone or computer (API keys, sign-in sessions and sync state are never in it), **everything downloaded for offline use** (speech model, converter, animations), and how much room is left, with a warning before it runs out. The screen stays on and the app warns before you leave while a long job runs; if something goes wrong, a message says what happened instead of failing quietly.
- **Undo and Redo** on the timeline (buttons, Ctrl+Z / Ctrl+Shift+Z), up to 100 steps, the look included.
- **Editor's notes**: the app reviews the whole edit like a careful editor: the hook, the pacing, dead air, captions, sound, the ending and the finish. It scores each (and the edit, from “Needs work” to “Ready to post”), points every note at its moment, and most notes have a one-tap fix: start on the first word, cut the pauses (a breath kept around each word), punch in on a sentence break, captions from the transcript, a title card, an end card, lower the music, close gaps, give the picture a finish. **Fix everything** does them all in one step; one Undo takes it all back. Works on the device with no key.
- **Ask Claude** (with your own key): **Deeper review with Claude** sends frames of the edit, what is said (as heard in the edit), the timeline and the app's own review, and gets notes and suggested changes back. **Ask the editor** takes requests in your own words (“make the start punchier”, “captions bigger and higher”, “warmer picture”). Every change is listed for you to approve and is applied as one undoable step; changes the app can't check are dropped.
- **Finishing touches**: the picture (Natural, Pop, Warm, Cool, Moody, Black & white, or Brightness, Contrast, Colour and Warmth sliders; the same in the preview, the browser render and the FFmpeg worker), the captions' **size** and **height**, and **frame-by-frame trim** buttons (◀ ▶ on Start and End) in the clip panel.
- **Editing style library** (in the Reference Lab, and as **Editing style** above the editor's notes): 21 styles in four groups. *Storytelling & pacing*: Cinematic motivation (podcast + film cutaways), Documentary / mini-doc, Fast-paced retention (jump cuts), Silent vlog / day in the life, Green screen commentary, Before and after / reveal. *Graphics & motion*: Motion graphics explainer, Text behind the subject, Scrapbook / collage, 3D camera & parallax, Minimal UI / glass cards. *Look, transitions & effects*: Velocity & speed ramps, Whip pans & motion blur, Retro film, Anime / fandom edit, Split screen & grids. *Designer edits*: Studio kinetic, Podcast glow, Red serif, Bold editorial, Cosmic subtitle. Each is a recipe the app carries out: how long a picture may stay, which pauses go, how often it punches in (always on a break between words), the captions, the colour and the music. And each says plainly what the app can't do for it (cutting you out of the picture, a 3D camera, speed ramps, green-screen keying, grids, grain, glow, blur) and what to film or add instead. **Make it my style** starts every new video in it; **Use on a video** puts one video in it. Picking a style in the editor brings its captions and colour; the notes then judge the edit by its pace, and **Apply the style** cuts and punches in to match, as one undoable step. Your own brand captions (Fitness, Life advice, Motivation, My brand) stay. Measure a reference and the app says which styles it is closest to.

## What works in this build

| Area | What it does |
| --- | --- |
| **Today** (home) | Your week at a glance: posts this week against your goal (1–7), and how many weeks in a row you've met it. **Ready to post**: finished videos with their captions; **Share** opens the phone's share sheet (TikTok, Instagram, YouTube…) and copies the caption to paste, **I posted it** counts it. **No time today? Quickest first**: share something ready (1 min), turn a recording you never posted into a post, make shorts from a long recording, record a saved idea, or record today's prompt. **Ideas** with an optional script. **Your rhythm**: goal, posting days and time, usual hashtags, and **Add reminders to my calendar** (a repeating calendar event, so your phone reminds you even with the app closed). |
| **Quick Post** | One tap from a recording to a post. **Record now** opens the camera full screen with your script on a scrolling teleprompter, a 3-2-1 countdown, and Again / Use this take. Or choose a video, or pick one you have. Pick a format (Quick tip, Story, List, Promote, Just tidy it), a length (15–90 s) and, if you like, what viewers should do at the end (**End with**). It transcribes, measures, edits (hook, pauses, retakes, punch-ins; Claude directs when you have a key), adds word-timed captions, checks the edit, renders a 1080×1920 MP4 with AAC sound, and writes the post caption from what you said with your usual hashtags (Claude writes it when you have a key). **From one long recording, make 2–5 posts**: the strongest parts, each a run of whole sentences opening on a strong line, no retakes, no overlap. Steps that can't run (no speech model offline, no key) are skipped with a note and the post is still made. It keeps running if you leave the screen. **Fine-tune** opens the full editor. |
| **Studio** | An isometric pixel-art studio, like a little diorama, with seven original crew creatures (including **Quill**, who handles scripting and transcription). Idle crew hang out: coffee at the café bar, the arcade cabinets, the dance pad, ping-pong, or the TV beanbags, walking around the furniture. When a job starts, that bot walks to its desk. Each desk has a retro CRT monitor with its role on a sticky note: asleep with drifting Zs when there is no work, a progress bar while working, a smile when done, X eyes on failure. All of it comes from real job records. It's interactive: hover a bot to hear what it's doing, click it for its card, click the café, arcade, dance pad, ping-pong table, TV or floor to send a bot over, and hover a crew member in the list to spotlight them. Monitors hop awake when a job starts, and finished jobs get confetti. **Drag a file onto any computer** and that bot does its job with it: Lens measures a reference video (or a dropped TikTok, Instagram or Facebook link), Quill imports and transcribes a recording, Cue takes your recording to the Reference Lab for a blueprint, Scout and Splice add B-roll and music (Splice then opens your timeline), and Reel and Check take render reports from the worker. While you drag, every computer outlines itself and the one under the file glows. A bot that can't use a file says so and tells you who can. On touch screens, tap a bot and choose **Give a file**. The room has things to play with: each desk has its own gadget (camera, notepad, clapperboard, binoculars, headphones, film reel, clipboard), a wall clock shows the real time, string lights twinkle over the window, a desk lamp switches on and off, **Byte the cat** naps until you pet it, and the shelf collects a trophy for each video you render (click it to open Render). Animations follow your device's reduce-motion setting unless you choose otherwise (**Settings → Display**, or the studio's Pause/Play button). On phones the room scrolls sideways. |
| **Footage Library** | Imports video and audio into IndexedDB. **Exact frame rates are read from the MP4/MOV container** (packet timing), and variable frame rate is detected. Browser playback timing is only a fallback, and is labelled as an estimate. Also: **on-device transcription** (Whisper, word timestamps), and search by what is **said** and by what is **shown** (CLIP image search, after "Index for search"). **Phone videos that play sound over a black picture** (HEVC/H.265 “High Efficiency” recordings, in browsers that can't decode them) are converted to H.264 on import, on this device, with ffmpeg.wasm. Every frame keeps its time and the sound is copied, so the picture plays in the preview, the timeline and the render. Videos imported before this, or that show black later, **convert on their own in the background** (when the app opens, and first in line for whatever screen you're on). The timeline preview shows the progress where the picture will be, then swaps the picture in by itself, with no reload. Converting keeps the clip's id, so projects and transcripts stay attached, and redoes its measurements from the real picture. To convert only when you press **Convert so it plays**, switch it off in Settings → On-device AI. |
| **Reference Lab** | Measures cuts **on the exact frame**: every frame is decoded and compared with the one before (layout and colour), against a threshold that adapts to how busy the shot is. Camera motion and flashes are ignored; dissolves and fades are found and marked at their middle (or darkest frame). If WebCodecs can't decode a file, frames are sampled with seeks and each cut is narrowed to its exact frame. It also measures pauses, talking time and the loudest moment (decoded audio), with charts and timestamped evidence frames. **Explain with Claude** turns the measurements, up to 12 sample frames and the transcript into an explanation. Every claim cites its evidence ("frame 3", "measured average shot 1.5 s"). Claude's suggested Editing DNA changes are only saved, as a new version, if you accept them. **Paste a link instead of uploading:** a TikTok, Instagram or Facebook link plays in the platform's own embedded player. **Record it** (Chrome or Edge on a computer) and the app records just the player, with its sound, and reads the recording like an uploaded file. Or tap **CUT** at every cut (or press C) for its pace only. The taps become shots, average and median shot, cuts per minute and first cut, and blueprints follow them like a measured file. Nothing is downloaded. With TikTok, taps are timed by the player itself when it reports its time; otherwise a clock starts when you tap the video (or press Start), and you press **Video ended** at the end. Double taps are merged, ticks can be clicked away, and the screen works one-handed on a phone. |
| **Blueprints** | **Goal-driven, sentence-level editing** (`js/editplan.js`, `js/goals.js`). Set *What is this video for?* in the project Overview or the blueprint form, and who it's for and what viewers should do. With a transcript, every sentence is judged: retakes, stalls, greetings, topic announcements ("Today I want to talk about…"), asides and sign-offs go; the rest is scored for what it adds to the goal and the brief. The opening is the line that works best as a hook *for that goal* (a tutorial opens on the problem, a story on the moment of tension without giving the ending away, a promo on the result), only when it clearly beats how the recording already opens, and lines that lean on it ("And then…") move with it. When the edit is longer than the target, the weakest **whole sentences** go, never a cut mid-sentence. A spoken call to action plays last, with an end card. Each cut sits in the pause between words with a little air kept (0.12 s before, 0.2 s after) so no consonant is clipped, at the quietest moment when the level is measured. Inside kept lines, what a viewer won't miss goes too: stumbles ("So, um,"), lone "um"s, **stutters** ("the the"), **phrases said twice** ("I think I think"), **false starts** the speaker corrects ("we went to the, we drove to the store" keeps "we drove to the store"), and **filler phrases** ("you know", "I mean", a ", like,", "like I said"). Doubled words that mean something ("very very", "that that", "step by step") and real questions ("do you know…") stay, and what is left between two cuts always plays long enough not to flash. A **point made twice** (anywhere, not just a retake) is made once: the first telling stays, unless a later one says it more fully. Lines are scored by the **topic you keep coming back to** as well as the brief, so asides that drift off it go first when the edit runs long. Shots split at sentence ends, and the framing changes on every same-camera cut so no cut jumps. Cutaways stay off the hook and the call to action and only use footage that matches; unrelated clips are never used. An **Edit report** lists every line left out and why. Pauses are timed from words aligned to measured silences. B-roll is placed where **what you say matches what a clip shows** (CLIP), then by tags. **Let Claude direct** gets the goal, audience, call to action and target length too, picks the opening line, cuts sentences for the goal and the length (whole sentences only) and writes the title card. Every suggestion explains why and can be rejected or edited. | **Retakes are removed**: when you restart a line or say it twice, only the last take is kept, and filler-only lines ("Um.", "Okay so.") go too (Editing DNA → Remove retakes). Without a transcript, shots split at the quietest moment nearby and the hook starts and ends on pauses, from the measured audio level.
| **Captions** | "Captions from transcript": word-timed phrases of up to 4 words. They never cross a cut and never cover the title card or call to action. You can rebuild them on the timeline after editing. |
| **Look & sound** (next to the preview) | **Animated captions** in Bold, Boxed, Clean and your brand's three looks: **Bold** (pops in word by word, the word being said in your accent colour, outlined white text), **Boxed** (white on a dark box) or **Clean** (plain, no motion). The **title card** bounces in on an accent box near the top, the **end card** slides up with a pulse and 👉. **Key words** (the ones that carry the message: numbers with their unit like "20 dollars", the words of your brief, strong words like "never", "secret", "mistake", and the topic you keep coming back to, highlighted only the first couple of times) get a **highlighter** in the accent colour that sweeps in as you say them (Boxed and Clean colour them instead). **Punch text**: about one key line every 8 s is shown big: its words small, then the key word **slams in** in capitals and the accent colour as you say it, with a little shake and a whoosh. Lines Claude marks as key are chosen first. Select a caption to change which words are highlighted (tap them) or to show it big. Both can be turned off in Look & sound. **Your brand, three looks** (for fitness, life advice and motivational videos), all in the Anton font, your colour and your @handle: **Fitness**: bold slanted capitals with a hard shadow, the caption snaps in from the left like the start of a rep, the word being said turns your colour and the key words sit on a slanted bar of your colour ("THREE SETS", "500 CALORIES"). **Life advice**: calm and upright, rises gently into place, white words with a soft shadow, the key words in your colour with an underline that draws itself in as you say them ("protect your **peace**"). **Motivation**: big capitals that build up word by word as you say them (the line never jumps: words not said yet keep their place), the key words glowing in your colour, the line slowly pushing in like a film ("**DISCIPLINE** BEATS MOTIVATION"). Punch text, the title card and the end card use the same font (slanted only in Fitness), and the title moves down a little under your handle. **My brand** picks the look for each video from what you say (gym, reps, protein → Fitness; boundaries, habits, relationships, "here's what I learned" → Life advice; discipline, dreams, never give up → Motivation; a story leans to Motivation, an opinion to Life advice) and says which and why under the style; pick one of the three yourself to choose. **Music to match**: with automatic music, Fitness gets upbeat music, Life advice gentle and Motivation cinematic. Key words and emoji know these topics too (discipline, consistency, mindset, protein, boundaries, dreams; 🏋️ 🥗 🧠 🏆 💯 🚀 🙏 🕊️), and "12 reps" or "500 calories" stay together. Picking one of your brand's looks switches the default yellow to **Volt** (#C6FF00). **Your colour** picks any colour (your brand colour) besides the seven ready ones, and **Your name or @handle** puts a small tag in your colour at the top left of every frame. **Use this look for all my new videos** saves the style (My brand included), colour, handle and switches to your Editing DNA, so every new project (Quick Post too) starts with them; you can still change them per video. Captions never end on "a" or "the" or split "20 | dollars". **Emoji pops** on key words (🔥 💰 ☕ 🏙️ …) appear the moment you say them. An optional **progress bar** runs along the top. Seven ready colours or your own. The preview and the in-browser render draw it all from the same code (`js/look.js`). **Soundtrack** (`js/soundtrack.js`): the theme comes from the goal and what you say (a tutorial gets upbeat music, a story cinematic, a promo bright, an opinion tension, a funny clip playful, a tidy-up gentle; words like coffee, travel, gym or money steer it). Seven moods, each composed for the exact length of the edit from chords, bass, drums and melody (electric piano, pads, plucked strings, marimba), never the same twice across projects, with a bar of harmony at the start and a tail that rings out. Or pick **your own music** from the library. **Sound effects**: a pop when the title appears, a whoosh out of the opening line, a swish on cutaways, a chime on the call to action (and an impact near the end of a cinematic edit), spaced out and quieter while you talk. The music sits about 20–24 dB under your measured voice and **ducks** by 8 dB while you talk, back up in the pauses. **The music is arranged around your edit**: the beat is lined up so a bar starts exactly on the cut out of the opening line; before it, quiet harmony under the hook; a riser and a drum roll lead in; the full beat drops on the cut with a crash. Drum fills end each 4-bar phrase, a crash opens each 8-bar section, a short tune plays only where nobody is talking (before you start, in long pauses, after you finish), and it ends on the home chord on a beat about 1.4 s before the end, ringing out, instead of fading mid-bar. It's mixed like a produced track: the music pumps under the kick (sidechain), the keys and pads are widened while the drums stay centred, and a glue compressor, low cut and soft clip make it dense and even. It's made in a Web Worker in about a second, saved as one WAV in the library and placed on the Music & audio track, so it renders everywhere. **It follows the cut**: a moment after you trim, move, add or remove a shot it's made again for the new cut, with the same music, and it's always checked again before a render or an export, so it never stops early, runs past the end or puts a sound effect on a cut that moved. Blueprints suggest it (Editing DNA → Soundtrack / Sound effects) and Quick Post adds it (More options → Sound). |
| **Animations** (Look & sound, and the Animations track) | 14 add-on animations, designed in **Remotion** (React, in `tools/remotion-starter/src/addons`) and rendered once into transparent frame sheets (`assets/addons`, 4.9 MB in all, each downloaded the first time it's used): **Follow tap** (a cursor taps Follow and it turns to Following), **Like heart** (pops with a burst, then beats), **Arrow** (draws itself and nudges), **Circle it**, **Confetti**, **Sparkles**, **Tick**, **Cross**, **Link in bio** (with a bouncing arrow), **3-2-1**, **WOW!**, **NEW badge**, **Comment bubble** (typing dots), **Notification bell**. They take the project's **accent colour** (Look & sound): the heart, the arrow, the Follow button, the badges and the bell turn the colour you pick, and so do the picker's stills; the tick stays green and the cross red. Hover one to see it move, tap it to add it at the playhead. Drag it on the preview to move it; the inspector places it (nine spots, or left–right and top–bottom), sizes it, mirrors it and swaps it for another. **Place them for me** reads your captions: a heart on “love”, a tick on “right”, a cross on “mistake”, WOW! on “amazing”, a NEW badge on “launch”, a bubble on “comment”, Link in bio on “link”, and a Follow tap with your call to action, at most one every 3.5 s. Each lands with a sound effect (a pop, a swish for the ones that draw themselves, a chime for confetti) when there's a soundtrack. They are drawn under the captions, in the preview, the in-browser render and the FFmpeg worker (baked into the package's overlay pictures) from the same frames, so all three match. Removing a shot takes its animations with it. |
| **Timeline** | Five tracks in whole frames at an exact project rate. **Removing a shot leaves no hole**: its captions and cutaways go with it and everything after it moves up (a magnetic main track). Canvas preview that shares its drawing code with the browser renderer. Inspector, split, close gaps, saved versions with a content hash. **Any frame ratio, right at the preview**: 9:16, 4:5, 3:4, 2:3, 1:1, 4:3, 3:2, 16:9, 1.91:1, 21:9, **Match the video**, or **any ratio you type** (“5:4”, or a size such as “1080x1350”), from 3:1 wide to 1:3 tall. The preview changes at once. **Fit** decides how pictures that don't match the format sit in it: **Fill** (crop the edges), **whole picture with black bars**, or **whole picture with blurred bars**. Per clip, **Position in the frame** chooses which part shows where the picture is cropped (left–right, top–bottom). Renders in the browser and with the FFmpeg worker follow the same framing, and only decode the part that shows. |
| **Claude as editor** | With your key, Claude directs the blueprint like an editor: it reads the transcript with each sentence's speaking speed, loudness and pause, looks at up to 16 frames from your recording, and checks the retakes the app found. It picks the opening line, cuts retakes, repeats and stalls, trims stumbles inside sentences ("So, um, basically"), marks key lines for punch-ins, writes the title card and notes anything wrong in the frames (blur, framing). Each choice is a suggestion with its reason. |
| **Edit checks** | The QA tab warns about shots that start or end mid-word (from the transcript), shots under 0.4 s, jump cuts with the same framing on both sides, and cuts made while you're talking when there is no transcript. |
| **Render MP4 here** | WebCodecs render, faster than real time: every frame is drawn and encoded at exact timestamps, not screen-recorded. Audio is mixed offline, normalised to **−14 LUFS** with a **−1.5 dBTP** true-peak limiter, then checked (frames, duration, sound track, loudness, true peak) and saved as a render report. H.264 video, with AAC audio where the browser can encode it and Opus otherwise. Works on Android Chrome. | If this browser plays a clip but its WebCodecs decoder won't take it (HEVC from phones, often on Windows), frames are read from a video element instead: slower, same picture. If nothing in the browser can play it, the message names the clip and the format and says how to fix it.
| **Render worker** | `node worker/render.mjs <package>`: FFmpeg render with **the same animated captions as the app**: when you export a package, the app draws each distinct caption picture once (the word being said lit up, the bouncing title, the end card, the emoji pops) as transparent PNGs with an exact frame-timed list (`overlay/`), and the worker lays them over the video. A 10 s post needs about 100 pictures (10 MB) and 2 s to draw. Packages from older versions fall back to captions FFmpeg draws itself. FFmpeg render that re-measures sources with ffprobe, conforms variable-rate footage, verifies the file and runs QA (black frames, freezes, silence, loudness). Use it for AAC everywhere, very long timelines, or batch renders. |
| **Cloud sync** | Your own Supabase project (free plan is fine). Email sign-in with a code; records and media sync between devices. Row Level Security limits each row and file to its owner. Last synced edit wins, per item. API keys and sign-in sessions never sync. |
| **Editing DNA** | Versioned settings; saving or restoring always creates a new version. Review decisions and Claude can **propose** changes; nothing changes unless you accept. |
| **Getting started** | The Studio's **Make your first video** guide ticks off five steps from what's actually in your library (add your recording, pick a reference (optional), make a blueprint, approve the shots, render) and has a button for whichever comes next. **Drop files anywhere** in the app and it asks what they are, with a sensible guess; a dropped TikTok, Instagram or Facebook link opens the recorder (or the tap screen). Messages offer the next step ("Added your recording. Make a blueprint"). Press **?** or the ? button for help on the current screen; **/** searches footage; **Space** plays the timeline. On phones the bottom bar uses short labels. |
| **PWA** | Installable and works offline, including transcription and search once their models have downloaded. |

## Honest limits

- **Claude needs your Anthropic API key and an internet connection, and is billed to your Anthropic account.** A reference explanation sends the measurements, up to 12 small JPEG frames and the transcript. Directing sends the transcript with measured facts and up to 16 frames (384 px JPEG) from your recording. The key is stored in this browser and goes only to `api.anthropic.com`. Without a key, everything else works and Claude features stay hidden behind a Settings link.
- **Cuts are measured, not guessed, but retakes are found from words.** Retake detection compares sentences in the transcript, so a reworded retake it can't match is kept (Claude, when on, catches more). Cut points follow the word times, which are lined up with your voice (about 9 word starts in 10 within 50 ms); a word Whisper misheard is still timed, but to the sound of what was really said.
- **Claude sees samples, not the whole video.** Claims are tied to the frames and numbers it was given. Check them against the video.
- **On-device models download once:** Whisper large turbo is about 1.1 GB, the default on computers (small about 250 MB, the default on phones; base 80 MB, tiny 45 MB), the word-timing model (MMS forced aligner) about 320 MB, CLIP about 90 MB, and there is a 26 MB WASM runtime. They come from Hugging Face and are then cached. Large turbo needs a few GB of memory and takes about 3 s per second of video on 4 cores; a computer that runs out of memory uses small instead.
- **Transcription quality is Whisper's.** About 1 word in 8 of Tagalog and 1 in 25 of English is still wrong (names, numbers, mumbled words), and noisy speech gets misheard more. Fix captions on the timeline before posting.
- **Sync is to your own Supabase project.** You create it and run `supabase/schema.sql` once. Large files are limited by your Supabase plan's upload size and storage. Concurrent edits to the same item on two devices are not merged: the one synced last wins. Search indexes (CLIP) and thumbnails are rebuilt per device rather than synced.
- **Renders get AAC sound everywhere.** Desktop Chrome has no AAC encoder, so its renders are encoded with Opus and then the sound alone is re-encoded to AAC with ffmpeg.wasm (the picture is copied untouched). If that step fails, the Opus file is kept and the render report says so.
- **Ready posts and ideas stay on this device.** They're in backups but not in cloud sync (your Supabase schema only accepts the earlier record types). Sharing straight to an app needs a phone (or a browser with a share sheet); on a computer, Share downloads the MP4 and copies the caption.
- **Quick Post trusts the rules on hard days.** It approves every edit suggestion except B-roll that wasn't matched to what you say. Watch the result before posting, or press Fine-tune. Whisper can hear words in silence or music ("Thank you"), which then appear as captions: delete them in the timeline.
- **Reminders are calendar events, not push notifications.** The app has no server to wake your phone; your calendar does it.
- **A pasted link is copied whole only when it is recorded from its player** (Chrome or Edge on a computer; you choose "this tab" and keep "share tab audio" on) **or when you choose the saved video.** The copy is only as sharp as the player on your screen (a small window gives a soft copy). An Instagram or Facebook recording ends about half a second after the video does, and a video that starts again by itself needs Stop. Private posts and accounts that block embedding can't be recorded: save the video and drop the file. Tapping the cuts instead gives the pace only (about ±0.3 s a cut).
- **Embeds are up to the platforms.** Private posts and accounts that turn off embedding won't play in the app: open the video on the platform (or your phone) and tap along with the clock. TikTok's player sync couldn't be tested against the live player from the build environment, so if it doesn't report its time, the manual clock is used automatically. Short `vm.tiktok.com` links are resolved through TikTok's public oEmbed; if that fails, paste the full link with `/video/` in it.
- **Converting phone videos takes time and memory.** In Chrome, Edge and other Chromium browsers (version 110 or later), the service worker makes the page cross-origin isolated, so the multi-threaded engine uses every core: a 15 s 1080×1920 HEVC clip converted in about 8 s on 4 cores, against about 20 s with one thread. This starts from the second time you open the app after updating (the service worker has to be running first). Other browsers use one thread, about real time. In isolated pages the TikTok embed loads as a “credentialless” frame (no TikTok sign-in inside it). Each engine is a one-time 31 MB download, then cached. Pictures over 1920 px on the long side (4K) are scaled down to 1920, the largest size the app renders. Very long or 4K clips may run out of browser memory: export them as H.264 (iPhone: Settings → Camera → Formats → Most Compatible) instead. HDR colour tags are carried over, but the picture is 8-bit.
- **The music is composed by the app, not a licensed library.** It's made on your device for each edit, so it's yours to post anywhere. It's arranged and mastered like a produced track, but it's instrumental electronic/keys music in seven moods, not a band or a singer. For a specific song, import it and pick it under Look & sound (it's turned down under your voice the same way).
- **Fonts are copied by kind, not by name.** The reader tells serif from sans, condensed and clean letters and picks the app's font of that kind; it can't name the exact font, and italic, rounded and script letters get the style's own font.
- **Burned-in words are covered, not removed.** The band hides them; the picture under it is gone in the edit. Very small or faint captions can be missed (the review then says nothing), and text that doesn't change (a sign, a logo) is left alone on purpose.
- **The free reference reader measures, it doesn't understand.** It finds text by its sharp edges and colours, so busy backgrounds (fences, signs, patterned shirts) can look like text, and very thin or soft captions can be missed. It hears a music bed only when the sound never drops away between words. Check what it says it copied, and use the wish box to fix what it got wrong.
- **No CapCut, Premiere or Resolve project export yet.** The CSV shot list and project.json are the handoff.

## Run it

```bash
cd creator_os_2
python3 -m http.server 8000
```

Open <http://localhost:8000>. Use localhost or HTTPS, not a `file://` URL. All libraries are vendored in `js/vendor`, so no CDN is used at runtime.

## Set up Claude (optional)

1. Create a key at console.anthropic.com.
2. In the app, click the gear icon, then **Claude → Save key → Test**.
3. The default model is Claude Opus 5.5. Sonnet 5.5 and Haiku 5.5 cost less.

## Set up sync (optional)

1. Create a project at supabase.com.
2. In the SQL editor, run `supabase/schema.sql`. It creates one `records` table and a private `media` bucket, both locked to the signed-in owner.
3. In **Authentication → URL Configuration**, set **Site URL** to the address where you open the app.
4. In the app, open **Settings → Cloud sync**. Paste the Project URL and the **publishable (anon)** key. The app refuses a secret or service_role key.
5. Sign in with the emailed code, then press **Sync now** on each device. You can choose to upload and download media, upload only, or records only.

## Render an MP4

- **In the browser:** open **Render** and click **Render MP4 here**. The file downloads and a render report is saved.
- **With the worker:**
  1. Click **Export package with media**, then unzip it.
  2. Run `node worker/render.mjs ~/Downloads/my-project-v3`.
  3. Back in the app, click **Import render report**.

  Options: `--out`, `--media`, `--font`, `--crf`, `--preset`, `--force`.

## Install on Android

Host the folder on any HTTPS static host (GitHub Pages works), open it in Chrome, and choose **Install app**. Transcription, search and **Render MP4 here** all run on the phone.

## Your data

- Video, thumbnails, frames, transcripts and search indexes live in this browser's IndexedDB. Use **Keep my files** so the browser doesn't evict them.
- **Render → Download backup** saves projects, timelines, blueprints, transcripts, Claude's notes, DNA and history as JSON. It never includes video, API keys or sign-in sessions.
- With sync on, the same records and (optionally) your media files are also kept in your Supabase project.

## Design decisions

- **Exact frame rates.** Rates are fractions (`30000/1001`), read from container timestamps. Positions are whole frames.
- **Measured, then interpreted.** Claude works from measurements and must cite them. Its output is a suggestion with a reason, never an automatic change.
- **Secrets stay put.** Keys and sessions are in a `secrets` store excluded from backup, export and sync, and the Supabase session is not kept in `localStorage`.
- **Renders point at saved versions** with a SHA-256 hash, in both renderers.
- **One QA code path.** The app, the browser renderer and the worker share `js/timeline.js`.
- **Pixel font.** Headings use Silkscreen (SIL Open Font License, `assets/fonts/SILKSCREEN-OFL.txt`), bundled so it works offline.
- **Brand font.** The Fitness captions use Anton (SIL Open Font License, `assets/fonts/ANTON-OFL.txt`, 19 KB), bundled too, so the preview, the in-browser render and the worker's baked captions all use the same letters offline.
- **Loudness is measured to the standard.** `js/loudness.js` implements BS.1770 gating and 4× true peak, and is tested against FFmpeg's `ebur128` filter.

## Tests

```bash
npm test
```

There are 162 unit tests: the reference-video style (first word, tight pauses, close and wide, the headline), safe zones (what sits under each platform's buttons, the one-tap fix), one word captions (the word shown, its pop, the frame key), revisions (what the app understands in English and Tagalog, cuts only of a marked stretch, what goes to Claude), your own styles (from a reference's pace, talk and colour; travelling with the video; judged by in the review), what an automatic edit did (the counts, the log, the length change), full backup and restore (the file layout, what is never in it, restoring on another device), the safety checks (storage, offline pack), the editor's notes (finding the problems, every fix applied together without one shifting another, cutting a stretch, frame-by-frame trim, punch-ins), the picture finish (the same in the preview and the FFmpeg worker), caption size and height, the editing style library (16 recipes that only use what the app has, matching a reference to styles, punch-ins between words, applying a style in one step, your brand captions kept), your brand (which look fits a video, the three looks' motion, the word-by-word build, topic key words and emoji, the handle on every frame), tighter cuts (stutters, phrases said twice, false starts, filler phrases, what only looks like them and stays, a point made twice), key words and punch text (which words, when, the frame key, the whoosh), add-on animations (sheets built and phone-safe, which frame shows when, placement, the Animations track, baking, QA, placing them from what you say), music, sound effects, ducking and the mix (every mood: length, no clipping; arranged around the edit with the beat dropping on the cut), magnetic shot removal, captions baked for the worker, the look (caption styles, timing, emoji), goal-driven editing (whole sentences, length, hooks per goal, no cut inside a word), time math, timeline QA, blueprints, render plan, container probing, loudness, word timing and captions, two-device sync, and pasted links (link parsing, tapped cuts, player messages).

Browser tests need Playwright with Chromium, FFmpeg and espeak-ng (for the speech fixture). Make the fixtures and start the server:

```bash
npm run fixtures
```

```bash
npm run serve
```

Then, in another terminal, run the main flow: import, measure, blueprint, timeline, QA, package, worker render, browser render (verified with ffprobe and ebur128), DNA, and mobile layout.

```bash
npm run e2e
```

And the AI and sync flow: Settings, real Whisper and CLIP, Claude with recorded API answers (the request shape is checked), Claude-directed blueprint, captions, and two-device sync through an emulated Supabase.

```bash
npm run e2e:ai
```

And 4.0: Safe and ready (backup with videos, restore on a fresh device, offline pack, storage), the editor's notes (a score, one-tap fixes, Fix everything, one Undo and Redo for all of it, Claude's review and Ask the editor with a recorded API answer, the picture finish in both renders, caption size, frame-by-frame trim), and the editing style library (the 15 styles, Make it my style, matching a measured reference, Apply the style, phone layout).

```bash
npm run e2e:safe
```

```bash
npm run e2e:editor
```

```bash
npm run e2e:styles
```

And 4.1: safe zones (the guides over the preview, captions found under the buttons and fixed in one tap, Undo), one word captions in the preview, the mixer, revisions (I and O marks, three revisions, one only Claude can do with a recorded answer, applied in one step and undone in one), drag and drop onto the B-roll track, and the phone layout. The Quick Post live view and Edit done card are in `npm run e2e:quick`, the Exported card in `npm run e2e`, your own styles in `npm run e2e:styles`.

```bash
npm run e2e:tools
```

And references from links: a stand-in TikTok player that reports its time, an Instagram reel on the manual clock, removing and undoing taps, a blueprint from the tapped pacing, library link cards, and the tap screen on a phone. Platform pages are stubbed, so nothing goes to TikTok, Instagram or Facebook.

```bash
npm run e2e:link
```

And drag and drop in the studio: each computer takes its kind of file, refuses the rest with a reason, links go to Lens, stray drops ask what the file is, and phones get Give a file.

```bash
npm run e2e:drop
```

And the friendlier bits: the Studio guide, help, drop-anywhere with its question, toasts with a next step, the lamp, cat and trophies, and the phone layout.

```bash
npm run e2e:friendly
```

And phone videos this browser can't decode: the slower video-element path gives the same picture, and an unplayable HEVC clip gives one clear message.

```bash
npm run e2e:hevc
```

And the black-picture fix: an iPhone-style HEVC .mov (stored sideways with a rotation flag, with a cut at exactly 3.0 s) is converted on import and plays upright with its cut still at 3.000 s; a video saved by an older version is spotted and offered for conversion in the library, the preview, the timeline and the Render Queue; after converting, the timeline preview and the render have the picture. With automatic conversion on, an old 1080×1920 HEVC video converts by itself once the app opens (multi-threaded, the page being cross-origin isolated by the service worker): the timeline preview shows the progress, then the picture, with nothing clicked.

```bash
npm run e2e:convert
```

And any frame ratio: a 16:9 recording in a project, every listed format, “Match the video”, typed ratios (5:4, 1080x1350) and a refused 9:1 resize the preview; Fill, black bars and blurred bars look as they should; moving the picture left–right is saved on the clip; a 4:5 render is 1080×1350 with the blurred bars (and black bars with Fit); a reload keeps it all; on a phone there's no sideways scrolling and the preview shows the picture as soon as it opens.

```bash
npm run e2e:ratio
```

And the add-on animations: the Animations track and the picker (each button shows a still in the accent colour, hovering plays it); a heart added at the playhead shows in the preview where it belongs and brings the preview into view; picking another accent recolours it in the preview and the picker; dragging it on the preview moves it; the inspector places, resizes, mirrors and swaps it; “Place them for me” puts a heart on “love” and a Follow tap with the call to action; the in-browser render and the FFmpeg worker's render both show them; on a phone there's no sideways scrolling.

```bash
npm run e2e:animations
```

And the text effects: both switches in Look & sound are on; a caption's key words get a highlighter in the accent colour (and don't with it off); a key line shows its small words until the key word slams in big (and is a normal caption with punch text off); the inspector shows the key words, tapping one highlights it, “Show big” makes it punch text; the in-browser render and the FFmpeg worker's render show the same; on a phone there's no sideways scrolling.

```bash
npm run e2e:textfx
```

And your brand: the Fitness style is offered and switches the default yellow to Volt; the Anton font is loaded from the app; your own colour and your @handle are saved; the handle tag shows top left in your colour on every frame (and not with no handle); the key words get a bar in your colour; “Use this look for all my new videos” saves it to the Editing DNA and a new project starts with it; the in-browser render and the FFmpeg worker's render show the same; “My brand” picks the fitness look for a workout video and the motivation look (and cinematic music) for a motivational one, says why, and builds the words as you speak; picking Life advice yourself underlines the key word in your colour; on a phone there's no sideways scrolling.

```bash
npm run e2e:brand
```

And the busy-creator companion: the app opening on Today, an idea recorded with the fake camera and the teleprompter, one-tap posts from that take and from a speech recording (real transcription, captions, AAC sound, a caption with the usual hashtags), two shorts from a longer recording (different parts, each opening on its own topic), sharing, "I posted it", the weekly goal and streak, calendar reminders, and the phone layout.

```bash
npm run e2e:quick
```

And measuring footage: frame-exact cuts on known clips (including a cut out of fast motion, a dissolve, a fade through black and a white flash that must not count), the seeking path giving the same answer, and a render starting on the exact frame asked for.

```bash
npm run e2e:analysis
```

`supabase/schema.sql` is also tested on a real Postgres. The script runs 14 Row Level Security checks:

```bash
bash tests/supabase/run.sh
```

## Files

```
index.html, styles.css, manifest.webmanifest, sw.js, assets/
js/
  app.js            shell, routing, sync on open
  db.js             IndexedDB stores (media, records, secrets)
  time.js           exact frame rates, timecode
  probe.js          container probing: exact frame rate, codecs
  timeline.js       timeline model and QA (shared with the worker)
  blueprint.js      suggestions (rules + transcript + Claude) and blueprint → timeline
  editplan.js       the cut list in whole sentences toward the goal: hook, length, order, handles,
                    redundant words inside kept lines, points made twice
  goals.js          what a video is for (teach, story, sell…) and kinds of lines (greeting, aside, call to action)
  words.js          sentences, pauses, caption phrases, word/silence alignment, redundant words,
                    key words
  semantic.js       CLIP ranking and B-roll planning
  ai-local.js       Whisper and CLIP in a Web Worker (workers/ai-worker.js)
  ai-claude.js      Claude: reference interpretation, directing, key handling
  loudness.js       BS.1770 loudness, true peak, limiter
  render-browser.js WebCodecs MP4 renderer with QA report
  sync.js, cloud.js sync engine, Supabase adapter and sign-in
  media.js          import, thumbnails, measurement
  links.js          pasted TikTok/Instagram/Facebook links and tapped-cut measurements
  cuts.js           frame-exact cut, dissolve and fade detection
  convert.js        finds videos with no picture here and converts them to H.264 (ffmpeg.wasm);
                    AAC sound for renders; finishing camera recordings
  autopilot.js      Quick Post: recording → transcript → edit → captions → render → post caption
  posts.js          formats, picking parts for shorts, captions without Claude, goal, streak,
                    calendar reminders, the hard-day plan
  preview.js        canvas compositor shared by preview and renderer
  look.js           animated captions (Bold, Boxed, Clean; your brand: Fitness, Life advice, Motivation), title and end cards, emoji pops,
                    your @handle, progress bar, the Anton brand font
  addons.js         add-on animations: which frame shows when, placement, drawing, placing them for you
  addon-sheets.js   the animation sheets' sizes and timing (made by tools/build-addons.mjs)
  overlay-bake.js   draws those once per distinct picture for the FFmpeg worker
  soundtrack.js     music by mood, sound effects, ducking, mix, WAV (pure, testable in Node)
  soundtrack-build.js  the soundtrack for a project: theme, plan, worker, library, timeline
                    (workers/soundtrack-worker.js does the synthesis off the main thread)
  store.js, jobs.js, zip.js, studio.js, state.js, ui.js
  screens/          goal-ui (What is this video for?), today, quick (Quick Post), recorder (camera + teleprompter), post-ui, studio, projects, project, reference, tapper, footage, dna, render, settings, claude-ui,
                    guide (first-video steps), help (the ? sheet), add (drop-anywhere and role question)
  vendor/           mediabunny, transformers.js + ONNX runtime, Anthropic SDK, supabase-js, ffmpeg.wasm
worker/             FFmpeg render worker
supabase/schema.sql cloud schema with Row Level Security
scripts/vendor.mjs  rebuilds js/vendor from node_modules
tools/              build-addons.mjs (renders the Remotion animations into assets/addons), the
                    Remotion project (remotion-starter: the animations and a captioned-video
                    template), whisper_cli.py; see tools/README.md
tests/              unit, browser and database tests
```

## Next steps

1. A hosted render queue, so phones can hand long renders to a server.
2. Merge concurrent edits to the same timeline instead of last-writer-wins.
3. Export to OpenTimelineIO, FCP XML and EDL.
