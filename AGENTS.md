# Working on Unsavely

Guidance for coding agents (Claude Code, Codex, Gemini CLI, Cursor) and people changing this code.

## What it is
A self-hosted app that turns a person's saved Instagram posts into a library of short entries with real links. One user, one machine. Node.js server with **no npm dependencies** (`node:http`, `node:sqlite`), a Python worker for media, and a plain HTML/CSS/JS front end.

## Pipeline (`server/pipeline.mjs`, driven by `server/queue.mjs`)
Posts usually arrive from `server/instagram.mjs`, which reads the Saved list with gallery-dl (the browser's Instagram login, never a password) and stores each post's caption, creator and media type (`video` or `images`). Each post then moves through four stages, stored in SQLite (`reels.step`, `reels.status`):
1. `triage`: a cheap model reads only the caption (`prompts/triage.md`, or `prompts/triage-images.md` for photos and carousels). What it keeps comes from the owner's `interests` setting, filled into the prompts' `{{INTERESTS}}` placeholder by `server/interests.mjs` (`interestsBlock`, `fillPrompt`); with no interests it keeps anything practical and skips pure entertainment. It runs first, so posts outside the interests are never downloaded. Links added by hand get their caption looked up here. Throw `SkipError` to drop a post with a reason.
2. `download`: yt-dlp for video; gallery-dl for photo and carousel slides (`images/`, and `info.json` gets `"images": true`).
3. `perceive`: `worker/perceive.py`, fully local. Video: distinct frames, palettes, whisper.cpp transcript (`-l auto`, multilingual). Slides: resized slides, palettes, Apple Vision OCR (`ocr.txt`).
4. `analyze`: through `server/llm.mjs`, either Claude Code CLI (`server/claude.mjs`, `claude -p` with a JSON schema) reads the work folder and writes the entry (`prompts/entry.md`, `prompts/entry.schema.json`), with web search for links, or in free mode a local Ollama model (`prompts/entry-local.md`) plus keyless link lookup (`server/freesearch.mjs`). `LLM=api` sends the same text-only prompts to any OpenAI-compatible server (`apiChat`), trying JSON-schema mode, then JSON mode, then plain text, always followed by `repair()`.

Accounts (`server/accounts.mjs`, `web/accounts.js`): each Instagram account has its own library (`reels.account`), topics, persona and copy of its Saved list (`saved` table, used by the post picker). `status` is `running` (auto-sync and processing) or `draft` (kept, nothing runs). The queue takes turns between running accounts and reads each newest save first (`reels.prio`, from `saved.sk`: higher = saved more recently). Every gallery-dl run exports the browser session's cookies to a 0600 temp file, reads only `ds_user_id` and deletes it; if that id is not the account's `ig_id`, nothing from the run is kept. Never weaken that check: it is what stops one account's saves landing in another's library. A row id is the shortcode, or `shortcode-a<account>` when another account already saved the same post.

Free fit checks (`server/fit.mjs`) run before AI calls: ads and sponsored posts are skipped at triage, and a post with nothing said or written is skipped before the entry is written. Books get an Amazon search link (`buy`, or `url` when none was found). Owners whose topics are about shopping (`wantsDeals`) keep ads as kind `deal`. Deal links must come from the creator, never a search, so their code and affiliate tracking still count: `server/creatorlinks.mjs` reads links and promo codes from the caption, then the creator's public Instagram bio links and their link-in-bio page (one request, no cookies, stop at a bot check, cached a week in `data/creator-links.json`). Free mode never web-searches a deal's product links.

The home page (`web/home.js`) reads `/api/profile` (`server/profile.mjs`): taste, backlog and a playful persona card. `SENSITIVE` in that module keeps violence, sex, health distress, substances, politics, religion and tragedy out of the profile, both from what the AI sees and from what it writes (`checkPersona`); anything that trips it falls back to a template card. The AI card is written only after the owner clicks "Write my card with AI", and sees note titles, fields and topics, never captions or media. Which notes were opened and the reading streak live in the browser's localStorage only.

Settings the app can change live in `data/settings.json` (`server/settings.mjs`; `config.mjs` overlays them on the environment). The daily digest (`server/digest-run.mjs`) goes to Slack, email (`server/mail.mjs`, a small SMTP client) or WhatsApp (`server/deliver.mjs`).

Errors: `SkipError` → skipped with a reason; `RateLimitError` → Instagram requests hold for 15 minutes; anything else → one automatic retry, then failed.

## Where to make common changes
- What counts as relevant, how entries read: the Markdown files in `prompts/`. Prefer prompt edits over code.
- Entry kinds (`how-to, recipe, workout, tool, place, idea, reading, design, money, news, fun, other`) live in `server/interests.mjs` `KINDS` and must match `prompts/entry.schema.json`. Old entries may still carry `ai`, `tech`, `product` or `article`: map them for display with `displayKind`, never migrate the database. Each entry also has `field`, the interest it matched.
- New entry fields: `prompts/entry.schema.json`, then render them in `web/app.js`.
- Settings: `server/config.mjs` reads environment variables; document new ones in `.env.example` and the README table.
- UI: `web/` (strict CSP: no inline scripts or styles; set dynamic styles through `el.style`).

## Rules to keep
- Privacy: the library, Saved list and thumbnails stay on the user's machine. Picker covers are fetched once from Instagram's image CDN without cookies, one at a time, into `data/thumbs/<account>/`, and deleted when the account is cleared. Do not add telemetry, uploads or third-party scripts to the app (the public website's visit counter is the only exception; see Counting below). Only the AI steps may send post content off the machine: with Claude, frames and text go to Claude; in free mode (`LLM=local`) the model runs on the machine and only resource names are sent to public lookups (GitHub search, DuckDuckGo, Wikidata); with `LLM=api` the post text goes to the address the user set. `apiKey` is a secret (never returned to the browser) and is sent only over https, or http to localhost. Never get past a site's bot check; fall back instead.
- Pacing: one Instagram download at a time with a randomised pause (`PAUSE_SECONDS`). Do not parallelise downloads or remove the rate-limit hold.
- No re-hosting: videos are deleted after processing; keep at most a few thumbnails. Link to inspiration, never copy it.
- The server refuses non-loopback `HOST` without `ACCESS_TOKEN`, and checks Origin on writes. Keep both.
- Never ask for, accept or store an Instagram password. Secrets saved in settings are never sent back to the browser.
- No npm dependencies in `server/`. Python dependencies go in `worker/requirements.txt`.

## Checking a change
- `npm test` (node's built-in test runner).
- `npm run dev`, then open http://127.0.0.1:4747. The Queue tab shows each stage; `POST /api/reels/:id/retry` with `{"force": true}` reruns a post past triage.
- To try the pipeline without touching the real library, set `DATA_DIR` to a scratch folder.

## Failure brakes, demo and release

- `server/queue.mjs` has two brakes. `engineTrouble()` (server/llm.mjs) tells an unavailable AI (plan limit, model not running, key refused) from a bad post: AI stages then wait and posts stay queued. An Instagram push-back triggers a login check (`instagram.check`); a logged-out account's downloads wait for the user (`igHold`). Never turn either back into "failed".
- Pause is stored with `setState('paused')` and survives restarts.
- `server/readbudget.mjs` caps what the AI reads per post (frames, text length). Keep entries inside it.
- `server/clean.mjs` masks strong swearing in entries and digests.
- `demo/` + `scripts/seed-demo.mjs` build the example library (`npm run try:demo`, `DEMO=1`): read-only, fictional creators, every note marked as an example. Don't add real creators or invented product pages to it.
- The repository address lives only in package.json `repository`; pages use `{{REPO}}` and `{{INSTALL}}` (server/repo.mjs).
- Run `npm run check:release` before anything is made public.
- Counting: the app never sends analytics or pings. Only the public website counts, through `site/stats.js` (first-party code calling GoatCounter's /count; no third-party script, no cookies). It must stay off in app mode (`/welcome`, `fillSite(..., { stats: false })`), on localhost and under Do Not Track / Global Privacy Control. Counted clicks are `data-stat="name"` attributes.
- Downloads are counted through the release file `reelshelf.tar.gz` (`npm run release`); keep that asset name, the installer depends on it.
- Sources: `accounts.platform` is `instagram`, `x` or `reddit` (handle unique per platform). `server/gallery.mjs` runs gallery-dl as the browser for any site and reads the session's user id (IG `ds_user_id`, X `twid`). `server/x.mjs` reads bookmarks and Lists (`accounts.sources`); `server/reddit.mjs` reads `reddit.com/user/<handle>/saved` through the browser's Reddit login (a Saved list is only visible to its owner, which is the identity check); the listing carries title, body and link, so nothing else is fetched. Text posts (`media = 'text'`) skip download/perceive: `post.txt` is the post. A Reddit post with no readable text becomes a link note without an AI call. Never use the X or Reddit APIs, never disguise requests, and stop at Reddit's "blocked by network security" page.
- Collections (`server/collections.mjs`, `web/shelves.js`): one cheap AI call over the library's vocabulary (fields, topics, a few titles; never captions or media) names 4-10 collections; each note is filed by matching its own field and topics (`reels.collection`), with no AI call per post. They are redrawn when many notes land nowhere (`stale()`, via `reshelfSoon` in the queue) or on "Re-sort"; owner renames live in `names` and survive. Without AI, fields become the collections. Collections span every account; the Library can show all accounts together (`/api/reels?scope=all`, kept in localStorage `rs.scope`).
- Digest cadence: `digestEvery` (day, week, fortnight) and `digestDay`; `isDue()` in `server/digest.mjs` decides, and a missed weekly day catches up. The digest is grouped by collection and names the source account when saves come from more than one.

