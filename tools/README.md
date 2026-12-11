# Video tools in Claude's cloud sessions

The environment's setup script installs these at the start of every session:

| Tool | Command | What it's for |
| --- | --- | --- |
| FFmpeg 6 | `ffmpeg`, `ffprobe` | cutting, joining, converting, loudness, burning captions, renders (`node worker/render.mjs <package>`) |
| yt-dlp | `yt-dlp <link>` | downloading a video from a link (needs that site's hosts allowed in the environment's network settings) |
| Whisper | `whisper <file> --model small --max-words 4` | transcripts and subtitles with word timings: `.srt`, `.vtt`, `.txt`, `.json` |
| Remotion 4 | `cd /opt/remotion-starter && npx remotion render CaptionedVertical out.mp4 --props=...` | motion graphics in React: animated captions, title cards |
| Python 3, Node.js 22 | `python3`, `node` | scripts around all of the above |

Whisper models: `tiny`, `base`, `small` (default), `medium`, `large-v3`, `large-v3-turbo`. The first use of a model downloads it.

## Remotion starter (`tools/remotion-starter`)

Copied to `/opt/remotion-starter` with its packages installed. Compositions `CaptionedVertical` (1080×1920),
`CaptionedSquare` and `CaptionedWide`: the video with word-by-word captions (the word being said in the accent
colour, popping in) and an optional title card that bounces in. Put the video and Whisper's JSON in `public/`:

```bash
cp clip.mp4 /opt/remotion-starter/public/input.mp4
whisper clip.mp4 --out /opt/remotion-starter/public && mv /opt/remotion-starter/public/clip.json /opt/remotion-starter/public/input.json
cd /opt/remotion-starter && npx remotion render CaptionedVertical out.mp4 --props='{"video":"input.mp4","whisper":"input.json","title":"My title","accent":"#FFD21F","wordsPerPage":4}'
```

Remotion is free for individuals and small teams; larger companies need a licence (remotion.pro).

## Add-on animations for the app (`tools/build-addons.mjs`)

The Creator OS animations (Follow tap, Like heart, Arrow, Confetti…) are Remotion compositions in
`remotion-starter/src/addons` (`Addons.tsx`, with their sizes, timing, default place and trigger words in
`addons.json`). The app can't run Remotion, so each is rendered once to transparent PNG frames and packed into
WebP sheets the app draws frame by frame. Each is rendered in three layers (the `layer` prop): `under`, `accent`
(the parts in the accent colour, drawn white; the app paints them in the project's accent) and `over` (outlines,
shine and text on top). In `Addons.tsx`, wrap accent-coloured parts in `<Acc>` and top details in `<Over>`:

```bash
cd tools/remotion-starter && ln -sfn /opt/remotion-starter/node_modules node_modules && cd ../..
node tools/build-addons.mjs            # all of them (about 5 min)
node tools/build-addons.mjs like wow   # just these
```

It writes `assets/addons/<id>.webp` (under), `<id>.accent.webp` and `<id>.over.webp` (an empty layer is left
out), the picker's stills (`assets/addons/thumbs*.webp`) and `js/addon-sheets.js`.
Preview one in the Studio with `npx remotion studio` (folder Addons). To add an animation: a component in
`Addons.tsx`, an entry in `addons.json` (frames, `end`: hold, loop from `loopFrom`, or once), then build.

## Obsidian

Obsidian is a desktop app, so it doesn't run here. Notes for an Obsidian vault are plain Markdown files: Claude can
write them (scripts, edit reports, posting logs) for you to drop into your vault.
