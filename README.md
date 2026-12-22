# ReelShelf

**Turn the reels you saved on Instagram into a library you can actually use.**

You save reels about AI tools, design techniques, product lessons and "5 videos you must watch", and never go back. ReelShelf works through your whole Saved list and keeps what's worth keeping:

- **Short entries, not summaries of talking.** The key points, written from what is *shown* (on-screen lists, slides, UI, code, designs) as well as what is said.
- **Every recommendation as a real link.** The tools, models, repos, videos, channels, courses, articles and newsletters a creator names are looked up on the web and linked.
- **Design details.** Measured colour palettes, typefaces, layout and motion techniques, and an **inspiration board** of real Behance, Dribbble and studio projects that use the same ideas.
- **Carousels for design.** Photo and carousel posts about UI/UX, branding, graphic assets, typography and themes are read slide by slide (text recognised on your machine) and added; other carousels are skipped.
- **Multilingual.** Speech in English, Hindi, Hinglish and the other ~100 languages Whisper knows is transcribed locally; entries are written in English.
- **Only what's relevant.** AI, tech, product, design and reading material are kept. Fitness, lifestyle, entertainment, motivation, and reels whose value is in the delivery (voice, acting, music) are skipped automatically, with the reason shown.

Views: **Library** (filter by kind and topic, full-text search), **Resources** (every link from every reel, grouped and deduplicated), **Inspiration**, **Creators**, and a live **Queue**.

## How it works

```
Instagram Saved ──bookmarklet──▶ queue
  1. download   yt-dlp for video; gallery-dl for photo and carousel slides.
                One post at a time, paced, with your own logged-in session
  2. triage     Claude Haiku reads the caption: on-topic? If not, skip
                (carousels: design only)
  3. perceive   on your machine: distinct frames (scene changes), colour palettes,
                speech → text with whisper.cpp large-v3-turbo + voice detection
                (multilingual), slide text with Apple Vision OCR on macOS
  4. analyze    Claude Sonnet reads the frames and transcript, writes the entry,
                and searches the web for each resource and inspiration link
  ──▶ SQLite library + web UI (live progress over SSE)
```

Everything except the Claude steps runs locally with free, open-source tools, which keeps plan usage to a short caption check for off-topic posts and one entry per kept post. Videos are deleted once a reel is processed. Only 3–4 key frames are kept as thumbnails.

## Requirements

- macOS or Linux, [Node.js 22.13+](https://nodejs.org), Python 3.10+
- [Claude Code](https://claude.com/claude-code), installed and signed in. ReelShelf uses it through `claude -p`, so the analysis runs on your Claude plan with no API key.
- About 2 GB of disk for the speech model

## Quick start

```sh
git clone https://github.com/navneet10garg/reelshelf.git && cd reelshelf
npm run setup      # yt-dlp, gallery-dl, ffmpeg, whisper.cpp, speech model, Python env
npm start          # → http://127.0.0.1:4747
```

1. Click **Add reels**, then drag **Send saved to ReelShelf** to your bookmarks bar.
2. On Instagram, open **Profile → Saved → All posts** and click the bookmark. It scrolls your Saved list, collects every post and sends the links back to ReelShelf. Run it again any time: only new saves are added.
3. Watch the **Queue**. Entries appear in the **Library** as they finish.

Set `COOKIES_FROM_BROWSER=chrome` (or `firefox`, `safari`, `edge`, `brave`) in `.env`. Instagram usually refuses downloads without a login, and yt-dlp and gallery-dl then use the session already in that browser on your machine.

## Configuration (`.env`)

| Setting | Default | |
|---|---|---|
| `MAX_AGE_DAYS` | `0` | Only process reels posted in the last N days. `0` processes the whole backlog |
| `PAUSE_SECONDS` | `15` | Gap between Instagram downloads. If Instagram pushes back, the queue holds for 15 minutes on its own |
| `TRIAGE_MODEL` / `ENTRY_MODEL` | `haiku` / `sonnet` | Claude models used for the topic check and for writing entries |
| `ANALYZE_CONCURRENCY` | `3` | Entries researched in parallel |
| `HOST` / `ACCESS_TOKEN` | `127.0.0.1` / none | To use it from your phone, see below |
| `DIGEST_PROCESS_TIME` | `02:00` | Daily time (local, 24-hour) the schedule works through the queue |
| `DIGEST_TIME` | `08:00` | Daily time the digest is written and sent |
| `SLACK_WEBHOOK_URL` | none | Slack [incoming webhook](https://api.slack.com/messaging/webhooks) for the digest |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | none | Twilio account, to send the digest on WhatsApp |
| `TWILIO_WHATSAPP_FROM` / `WHATSAPP_TO` | none | Twilio's WhatsApp sender and your number (`+15551234567`; several separated by commas) |
| `WHATSAPP_MAX_MESSAGES` | `10` | Most WhatsApp messages per digest; the last one points to the full document |

Change what counts as relevant, or how entries are written, by editing `prompts/triage.md` and `prompts/entry.md`.

## Daily digest

Save reels during the day and get one short digest the next morning: every reel that finished since the last digest, each with a one-line note, the creator, the reel link and every resource it mentions as a link, then an **All links** list with duplicates removed.

```sh
npm run digest -- --dry-run   # build it and print what would be sent; sends and records nothing
npm run digest                # write data/digests/YYYY-MM-DD.md (+ .html) and send it
npm run digest -- --since 2026-12-01   # start from a date instead of the last digest
```

The first digest covers the whole library. After that, each one starts where the last one ended, and a digest only counts as sent once at least one channel took it (if every channel fails, the next run tries the same reels again). With no channel configured, the document is written and its path printed.

**Channels** (each optional, set in `.env`):

- **Slack**: create an [incoming webhook](https://api.slack.com/messaging/webhooks) for a channel or your DMs and set `SLACK_WEBHOOK_URL`. Long digests are split into several messages.
- **WhatsApp**, through [Twilio](https://www.twilio.com/docs/whatsapp): set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (the Sandbox number, or your approved WhatsApp sender) and `WHATSAPP_TO`. Messages are split at WhatsApp's 1,600-character limit. With the Sandbox, send its join code from your phone first. WhatsApp only allows free-form messages within 24 hours of your last message to the sender, so reply to it now and then (or use an approved template sender).

**Schedule.** `npm run schedule:install` sets up two daily jobs: at `DIGEST_PROCESS_TIME` it works through the queue (`npm run process`, which exits when the queue is empty, after 5 hours at most), and at `DIGEST_TIME` it sends the digest. On macOS these are LaunchAgents (`com.reelshelf.daily.process` and `com.reelshelf.daily.digest`, logs in `data/logs/`); if the Mac is asleep at that time, they run when it wakes. On Linux the command prints the two crontab lines to add. Add `-- --dry-run` to see what would be installed. `npm run schedule:uninstall` removes them. If the server is running when the queue job starts, the job leaves the work to the server and only waits for the queue to empty. Run `schedule:install` again after changing either time.

## From your phone

Set `HOST=0.0.0.0` and a long random `ACCESS_TOKEN`. The server refuses to listen on the network without one. Reach it over [Tailscale](https://tailscale.com) (`tailscale serve 4747`) and open `/login?token=…` once on the phone. On Android, install it from Chrome's menu and ReelShelf appears in Instagram's Share sheet. Don't expose it on the public internet: it is built for one person's library.

## Privacy and fair use

- Your Saved list, library and thumbnails stay on your machine. Nothing is published.
- For each on-topic reel, its frames and transcript go to Claude through your Claude Code CLI to write the entry and search the web. Off-topic reels only have their caption checked.
- ReelShelf never re-hosts creators' videos, and inspiration is linked, never copied. Every entry links back to the original post.
- Downloading from Instagram may be against its Terms of Use. ReelShelf is meant for personal study of posts you saved, at a slow, human pace.

## Project layout

```
server/    Node.js (no npm dependencies): API, stage workers, SQLite, Claude CLI wrapper, digest and delivery
scripts/   setup, daily digest, run-until-empty worker, schedule install/uninstall
worker/    perceive.py: frames or slides, palettes, transcript, slide OCR
prompts/   triage.md, triage-images.md, entry.md, entry.schema.json (edit to change behaviour)
web/       UI: plain HTML/CSS/JS, installable PWA
data/      your library, digests and logs (git-ignored)
```

`npm run dev` restarts on change; `npm test` runs the tests.

## Roadmap

- Use other model CLIs (Codex, Gemini CLI) or a local model for entries
- OCR on Linux (Tesseract or PaddleOCR)
- Ask questions across the whole library
- Export to Markdown, Obsidian or Notion
- Docker image

## Make it yours

The code is small, has no npm dependencies, and is written to be changed with a coding agent. Open the folder in Claude Code (or Codex, Gemini CLI, Cursor) and ask for what you want: "keep fitness reels too", "add a Notion export", "show creators' follower counts". [`AGENTS.md`](AGENTS.md) tells the agent how the project fits together, how to test, and the rules it must keep (privacy, pacing, no re-hosting). Most behaviour changes are edits to the Markdown prompts in `prompts/`.

Pull requests welcome.

## License

MIT
