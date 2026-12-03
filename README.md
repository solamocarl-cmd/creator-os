# Creator OS 2.0

A local-first video production studio for creators. Learn pacing from a reference video, keep your footage organized, save your editing preferences as versioned **Editing DNA**, review an editable shot-by-shot **blueprint**, finish the edit on a frame-accurate **timeline**, and render it to MP4 with the included **FFmpeg render worker**.

Everything runs in your browser and stays on your device. Nothing is uploaded.

## What works in this build

| Area | What it does |
| --- | --- |
| **Studio** | Isometric studio with six bots (Lens, Cue, Scout, Splice, Reel, Check). Each bot's light and animation come from real job records: working, needs you, done, failed. Click a bot to open its screen. |
| **Footage Library** | Import video and audio (stored in IndexedDB). Reads duration, size and dimensions, estimates frame rate and flags variable frame rate, and saves thumbnails. Search by title, filename, tags and description. Edit details, preview, download originals, delete with usage warnings. Includes a "Keep my files" button that asks the browser not to clear storage. |
| **Reference Lab** | Measures a reference and your recording in the browser. Cuts come from frame differences. Pauses, talking time and the loudest 3 seconds come from decoded audio. Shows shot-length and audio-level charts, evidence frames with timestamps, and a comparison with your Editing DNA. |
| **Blueprints** | Rule-based plan: hook on the loudest moment, pauses trimmed, shots split to a target length (from your DNA or the reference), alternating punch-ins, B-roll matched to your brief by tags, title card, call to action and music bed. Every suggestion explains **why**. Approve, reject or edit each one (track, footage, in/out timecodes, text, zoom, volume), or add your own. |
| **Timeline** | Four tracks (main, B-roll, captions, audio) in whole frames at an exact project rate. Canvas preview with the same layout the renderer uses. Clip inspector, split at playhead, close gaps, add clips. Saved versions with a content hash, and restore. |
| **QA** | Structural checks: missing media, invalid or out-of-range source ranges, overlaps, gaps, placeholders, empty captions, reference footage on the timeline, length mismatches. Imported render reports add picture and sound checks. |
| **Render Queue** | Exports a `.zip` package (project.json, shotlist.csv and original media). Also offers a real-time in-browser draft recording, render report import, and a workspace backup and restore. |
| **Render worker** | `node worker/render.mjs <package>`. Conforms every source to the project frame rate (including variable-frame-rate phone footage), applies punch-ins and captions, mixes audio and corrects loudness to −14 LUFS. It then verifies the MP4 and runs QA (black frames, silence, freezes, loudness, true peak). It confirms the source files are unchanged, skips repeated renders, and writes a report. |
| **Editing DNA** | Versioned settings. Saving always creates a new version, and restoring creates a new version too, so history is never rewritten. Your approve and reject decisions can **propose** a change (for example, "fewer B-roll cutaways"), which applies only if you accept it. |
| **PWA** | Installable and works offline. The service worker caches the app shell only. |

## What it does not do yet

- **No AI.** Nothing here claims to understand a video. Reference analysis is measurement: frame differences and audio levels.
- **No speech transcription**, so captions are typed by hand. The blueprint includes a note that says so.
- **No semantic search.** B-roll matching uses keyword overlap between your brief and your footage tags.
- **No cloud storage or sync.** Each browser profile has its own library.
- **No CapCut, Premiere or Resolve project export.** The CSV shot list and project.json are the handoff for now.

## Run it

You need a modern browser. The render worker also needs Node.js 18+ and FFmpeg.

```bash
cd creator_os_2
python3 -m http.server 8000
```

Open <http://localhost:8000>. Don't open `index.html` as a `file://` URL: modules and the service worker need localhost or HTTPS.

## Render an MP4

1. In the app, open **Render** and choose **Export package with media**.
2. Unzip the package next to this folder, then run:

```bash
node worker/render.mjs ~/Downloads/my-project-v3
```

3. The worker writes `renders/<name>.mp4` and `renders/<name>.report.json` inside the package folder.
4. Back in the app, click **Import render report** to attach the QA results to the project.

Options: `--out <folder>`, `--media <folder>` (if you exported without media), `--font <file.ttf>` (for caption text), `--crf 20`, `--preset medium`, `--force` (render again even if this exact version and settings were already rendered).

## Install on Android

1. Host the folder on any HTTPS static host (for example GitHub Pages, Netlify or Cloudflare Pages).
2. Open the URL in Chrome, then use the menu and choose **Install app**.
3. On Android, **Record draft** gives you a video without a computer. It plays the timeline once in real time and records it. It saves as MP4 when the phone supports H.264 recording, and as WebM otherwise.

## Your data

- Video files, thumbnails and evidence frames live in this browser's IndexedDB. Clearing site data deletes them. Keep your originals, and use **Keep my files** in the Footage Library.
- **Render → Download backup** saves projects, timelines, blueprints, Editing DNA and history as JSON. It doesn't include video. Restoring marks any missing files so you can re-import them.

## Design decisions

These follow the architecture review:

- **Exact frame rates.** Rates are stored as fractions (`30000/1001`), not decimals. Timeline positions are whole frames at the project rate. Source in/out points are whole frames at each source's own rate. Changing the project rate converts positions once.
- **Measured, not guessed.** Browser frame-rate readings are marked as estimates, and the worker re-measures with ffprobe and conforms variable-rate footage.
- **Renders point at saved versions.** Exporting saves a frozen timeline version with a SHA-256 hash. The worker's duplicate check uses that timeline, the render settings and the source sizes, so a repeated render is skipped. A job ID wouldn't work for this.
- **Sources are never modified.** The worker opens sources read-only, writes to a separate `renders/` folder, and records each source's size and modification time before and after the render.
- **Jobs have one simple set of statuses** (running, succeeded, failed). Approval is a person's decision, made in the blueprint, not a job status. The bots only display job state.
- **The same QA code runs in two places.** The app and the worker share `js/timeline.js`, so the worker refuses to render the same problems the app's QA tab reports.

## Tests

```bash
npm test
```

This runs unit tests for time math, timeline QA, blueprints and the render plan.

For the full browser run (import → measure → blueprint → timeline → export → worker render → report import):

```bash
npm i -D playwright && npx playwright install chromium
```

```bash
npm run fixtures
```

```bash
npm run serve
```

Then, in another terminal:

```bash
npm run e2e
```

## Files

```
index.html, styles.css, manifest.webmanifest, sw.js, assets/
js/
  app.js          shell, routing, navigation
  db.js           IndexedDB stores (media blobs kept separate from records)
  time.js         exact frame rates, timecode, conversions
  timeline.js     timeline model, ripple, rate conversion, QA (shared with the worker)
  blueprint.js    rule-based suggestions and blueprint → timeline
  media.js        import, frame-rate estimate, thumbnails, cut and audio measurement
  preview.js      canvas preview player and draft recorder
  store.js        projects, DNA versions, blueprints, versions, package, backup
  jobs.js         job records and bot state
  zip.js          ZIP writer for packages
  studio.js       isometric studio scene
  screens/        studio, projects, project (overview, blueprint, timeline, QA), reference, footage, dna, render
worker/
  render.mjs      render worker CLI
  plan.mjs        package → FFmpeg command (pure, unit tested)
tests/            unit tests and the browser end-to-end test
```

## Next steps

1. Move storage to Supabase with the schema fixes from the review: storage paths tied to the owner, read-only job tables, ownership-checked foreign keys, timeline versions, and exact frame rates.
2. Run the worker as a service that pulls jobs from a Postgres queue, so phones can render without a computer.
3. Add transcription with word-level timestamps, then automatic captions and cut-on-word.
4. Interpret the measured reference profile with AI, keeping the evidence attached to each claim.
5. Add semantic B-roll search with embeddings.
6. Export to OpenTimelineIO, FCP XML and EDL, each tested against real projects.
