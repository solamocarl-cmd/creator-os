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

## Obsidian

Obsidian is a desktop app, so it doesn't run here. Notes for an Obsidian vault are plain Markdown files: Claude can
write them (scripts, edit reports, posting logs) for you to drop into your vault.
