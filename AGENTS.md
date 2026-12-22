# Working on ReelShelf

Guidance for coding agents (Claude Code, Codex, Gemini CLI, Cursor) and people changing this code.

## What it is
A self-hosted app that turns a person's saved Instagram posts into a library of short entries with real links. One user, one machine. Node.js server with **no npm dependencies** (`node:http`, `node:sqlite`), a Python worker for media, and a plain HTML/CSS/JS front end.

## Pipeline (`server/pipeline.mjs`, driven by `server/queue.mjs`)
Posts usually arrive from `server/instagram.mjs`, which reads the Saved list with gallery-dl (the browser's Instagram login, never a password) and stores each post's caption, creator and media type (`video` or `images`). Each post then moves through four stages, stored in SQLite (`reels.step`, `reels.status`):
1. `triage`: a cheap model reads only the caption (`prompts/triage.md`, or `prompts/triage-images.md` for photos and carousels, which keeps design only). It runs first, so off-topic posts are never downloaded. Links added by hand get their caption looked up here. Throw `SkipError` to drop a post with a reason.
2. `download`: yt-dlp for video; gallery-dl for photo and carousel slides (`images/`, and `info.json` gets `"images": true`).
3. `perceive`: `worker/perceive.py`, fully local. Video: distinct frames, palettes, whisper.cpp transcript (`-l auto`, multilingual). Slides: resized slides, palettes, Apple Vision OCR (`ocr.txt`).
4. `analyze`: Claude Code CLI (`server/claude.mjs`, `claude -p` with a JSON schema) reads the work folder and writes the entry (`prompts/entry.md`, `prompts/entry.schema.json`), with web search for links.

Settings the app can change live in `data/settings.json` (`server/settings.mjs`; `config.mjs` overlays them on the environment). The daily digest (`server/digest-run.mjs`) goes to Slack, email (`server/mail.mjs`, a small SMTP client) or WhatsApp (`server/deliver.mjs`).

Errors: `SkipError` → skipped with a reason; `RateLimitError` → Instagram requests hold for 15 minutes; anything else → one automatic retry, then failed.

## Where to make common changes
- What counts as relevant, how entries read: the Markdown files in `prompts/`. Prefer prompt edits over code.
- New entry fields: `prompts/entry.schema.json`, then render them in `web/app.js`.
- Settings: `server/config.mjs` reads environment variables; document new ones in `.env.example` and the README table.
- UI: `web/` (strict CSP: no inline scripts or styles; set dynamic styles through `el.style`).

## Rules to keep
- Privacy: the library, Saved list and thumbnails stay on the user's machine. Do not add telemetry, uploads or third-party scripts. Only the Claude steps may send post content off the machine.
- Pacing: one Instagram download at a time with a randomised pause (`PAUSE_SECONDS`). Do not parallelise downloads or remove the rate-limit hold.
- No re-hosting: videos are deleted after processing; keep at most a few thumbnails. Link to inspiration, never copy it.
- The server refuses non-loopback `HOST` without `ACCESS_TOKEN`, and checks Origin on writes. Keep both.
- Never ask for, accept or store an Instagram password. Secrets saved in settings are never sent back to the browser.
- No npm dependencies in `server/`. Python dependencies go in `worker/requirements.txt`.

## Checking a change
- `npm test` (node's built-in test runner).
- `npm run dev`, then open http://127.0.0.1:4747. The Queue tab shows each stage; `POST /api/reels/:id/retry` with `{"force": true}` reruns a post past triage.
- To try the pipeline without touching the real library, set `DATA_DIR` to a scratch folder.
