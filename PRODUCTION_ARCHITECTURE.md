# Creator OS 2.1 — Production Architecture

## Product boundary

Creator OS is an AI video production assistant, not a replacement for a full nonlinear editor. The first dependable output is an approved, timestamped edit plan plus source media references. The production worker later turns that plan into rendered media and interchange files.

## Services

1. **Web app:** project management, media uploads, Reference Lab, Editing DNA, timeline editing, approvals, render queue, and isometric studio UI.
2. **API/orchestrator:** authentication, ownership checks, workflow state transitions, idempotency, job dependencies, and approval gates.
3. **Media ingestion worker:** probe metadata, make proxies, sample frames, detect scene changes, extract audio, and generate thumbnails.
4. **AI analysis service:** inspect sampled frames and transcripts; return structured observations and recommendations with provenance and confidence.
5. **Footage indexing service:** create scene-level descriptions, tags, transcripts, and embeddings for user-owned media.
6. **Timeline service:** store frame-based tracks and clips, validate source ranges, map blueprints into timeline decisions, and export an interchange package.
7. **Render worker:** perform FFmpeg renders, update progress, preserve source media, retry safely, and verify output integrity.
8. **QA service:** run technical checks on the final rendered file and return timestamped warnings.

## Job orchestration

The bots are visual clients for typed jobs, not autonomous agents that chat with each other. A centralized orchestrator creates jobs, records dependency IDs, applies retry policies, and emits events. UI bot states must be derived from job state.

Jobs and projects have separate state:

- **Job status** (every job type): `queued → running → succeeded | failed | cancelled`, plus an attempt count.
- **Project stage** (derived from data): `draft → reviewing plan → editing → rendered`, plus `archived`.

Approval is a person's decision recorded on blueprint suggestions, not a job status. Failure states must include an actionable error and a safe retry path. Renders are made idempotent with a key built from the timeline version's content hash, the render settings and the source files, not from job IDs (a retry gets a new job ID).

## Reference analysis contract

Input:
- Reference asset ID
- Original asset ID
- Sampled frame paths and timecodes
- Transcript segments when available
- User creative brief
- Editing DNA profile version

Output:
- Observed visual/audio characteristics
- Inferred style recommendations
- Per-observation frame/timecode evidence
- Confidence and caveats
- Proposed shot instructions

Never claim to know exact editing software, fonts, or effects unless the evidence supports it. Do not reproduce the source video's copyrighted footage, audio, or distinctive assets.

## Editing DNA contract

Editing DNA is user-controlled, versioned data. Explicit settings always outrank inferred preferences. Feedback may be proposed as a profile change, but should not silently rewrite the active profile. Store the feedback event and the profile version used for each project.

## Footage memory contract

Every indexed scene references a source asset and exact start/end timecodes. Search results should include a thumbnail, source filename, scene description, relevant transcript, tags, and preview action. Reuse requires user approval and must preserve the source file.

## Timeline contract

Use integer frame positions and an explicit project frame rate stored as an exact fraction (`30000/1001`, never `29.97`). Source in/out points are whole frames at the source's own rate; variable-frame-rate sources are conformed to the project rate by the render worker. Renders reference a saved, hashed timeline version, never the live timeline. Keep source in/out points separate from timeline positions. The timeline is the canonical edit decision structure; rendered MP4 is a derived artifact. Use OpenTimelineIO as an interchange adapter where it is supported, not as the renderer.

## First production MVP acceptance test

- Upload a short reference video and a short original recording.
- Extract metadata, sample frames, and transcript.
- Generate a structured, evidence-backed reference profile.
- Compare it with one saved Editing DNA profile.
- Search an indexed footage library and return exact source ranges.
- Generate an editable shot plan.
- Approve and reject individual suggestions.
- Assemble a frame-based timeline.
- Render a new MP4 using a worker without modifying source files.
- Run file integrity and technical QA.
- Download the MP4 and project package.

## Current build boundary (2.1)

Most services above now run in the browser, so one device can do the whole MVP acceptance test:

- **Media ingestion:** `js/probe.js` reads container packet timing for exact frame rates and variable-rate detection. `js/media.js` makes thumbnails and evidence frames and measures cuts and audio.
- **AI analysis:** `js/ai-claude.js` sends measurements, up to 12 evidence frames and the transcript to Claude, using the user's own API key. It uses a JSON-schema response with per-claim evidence, adaptive thinking, and server-side model fallback. Interpretations are stored as `ai` records with the frame IDs Claude saw. DNA suggestions are validated and applied only as a new, user-accepted DNA version. Directing returns sentence indexes (hook, cuts) that are range-checked before use.
- **Footage indexing:** Whisper (word timestamps, aligned to measured silences) and CLIP image embeddings run on-device in a Web Worker (`js/ai-local.js`). Search covers metadata, transcript text and visual similarity, and every result has an exact source time.
- **Timeline and captions:** captions are built from transcripts (`js/words.js`); they respect cuts and hand-made captions.
- **Render and QA:** `js/render-browser.js` encodes with WebCodecs from the shared compositor. It renders a saved timeline version, normalises loudness with BS.1770 and true-peak limiting (`js/loudness.js`), verifies the output, and writes the same report format as the worker. `worker/render.mjs` remains the FFmpeg path.
- **Storage and auth:** sync to the user's own Supabase project (`supabase/schema.sql`, `js/sync.js`, `js/cloud.js`):
  - Records are whole JSON documents keyed by `(owner_id, store, id)`, with a server-assigned `updated_at`, soft deletes and Row Level Security.
  - Media lives in a private bucket under `<user id>/`.
  - The client pushes changed records (detected by fingerprint), then pulls changes since its cursor, with a 10 s overlap and idempotent apply. The last writer wins per record.
  - Device-local fields (blob IDs, thumbnails) and secrets never leave the device.

Not yet built:
- A hosted job queue and server-side rendering.
- Merging concurrent edits.
- Editor-specific interchange formats.
