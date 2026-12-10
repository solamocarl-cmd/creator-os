# Creator OS

Video tools are installed in cloud sessions (see `tools/README.md`): `ffmpeg`/`ffprobe`, `yt-dlp`, `whisper`
(faster-whisper, word timestamps), Remotion at `/opt/remotion-starter`, Python 3 and Node.js. Use them for
edits the user asks for directly; the app itself (browser PWA) does not depend on them.

Tests: `npm test` (unit), browser tests need `npm run serve` then `node tests/e2e/<name>.cjs`.
