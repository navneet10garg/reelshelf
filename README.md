# ReelShelf

**Turn the reels you saved on Instagram into a library you can actually use.**

You save reels about AI tools, design techniques, product lessons and "5 videos you must watch", and never go back. ReelShelf works through your whole Saved list and keeps what's worth keeping:

- **Short entries, not summaries of talking.** The key points, written from what is *shown* (on-screen lists, slides, UI, code, designs) as well as what is said.
- **Every recommendation as a real link.** The tools, models, repos, videos, channels, courses, articles and newsletters a creator names are looked up on the web and linked.
- **Design details.** Measured colour palettes, typefaces, layout and motion techniques, and an **inspiration board** of real Behance, Dribbble and studio projects that use the same ideas.
- **Carousels for design.** Photo and carousel posts about UI/UX, branding, graphic assets, typography and themes are read slide by slide (text recognised on your machine) and added; other carousels are skipped.
- **Multilingual.** Speech in English, Hindi, Hinglish and the other ~100 languages Whisper knows is transcribed locally; entries are written in English.
- **Only what's relevant.** AI, tech, product, design and reading material are kept. Fitness, lifestyle, entertainment, motivation, and reels whose value is in the delivery (voice, acting, music) are skipped automatically, with the reason shown.

- **One click to start.** Log in to Instagram in your browser as usual, enter your username, and import your whole Saved list. ReelShelf never asks for your Instagram password.
- **Keeps itself up to date.** New saves are picked up every few hours, and a daily digest goes to Slack or email (free) or WhatsApp (paid, through Twilio). On Android, you just keep saving reels in Instagram.

Views: **Library** (filter by kind and topic, full-text search), **Resources** (every link from every reel, grouped and deduplicated), **Inspiration**, **Creators**, and a live **Queue**.

## How it works

```
Instagram Saved ──Import / auto-sync (gallery-dl, your browser's login)──▶ queue, with captions
  1. triage     Claude Haiku reads the caption: on-topic? If not, skip before downloading
                (carousels: design only)
  2. download   yt-dlp for video; gallery-dl for photo and carousel slides.
                One post at a time, paced
  3. perceive   on your machine: distinct frames (scene changes), colour palettes,
                speech → text with whisper.cpp large-v3-turbo + voice detection
                (multilingual), slide text with Apple Vision OCR on macOS
  4. analyze    Claude Sonnet reads the frames and transcript, writes the entry,
                and searches the web for each resource and inspiration link
  ──▶ SQLite library + web UI (live progress over SSE) ──▶ daily digest: Slack, email, WhatsApp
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

Then follow the three steps on the start screen:

1. **Connect Instagram.** Log in to instagram.com in your browser (Chrome, Safari, Firefox, Edge, Brave…), pick that browser and type your username, then **Check connection**. ReelShelf uses the browser's existing login on your computer. macOS may ask once to let it read the browser's saved login; allow it.
2. **Import your saved posts.** Your whole Saved list is read in a few minutes, with captions, and processing starts at once. Entries appear in the **Library** as they finish; **Progress** shows the rest.
3. **Set up the daily digest** (optional) in **Settings → Daily digest**.

To add a single post, use **+ Add** and paste its link.

## Configuration (`.env`)

| Setting | Default | |
|---|---|---|
| `INSTAGRAM_USER` / `COOKIES_FROM_BROWSER` | none / `chrome` | Whose Saved list, and which browser's Instagram login to use (also set in the app) |
| `AUTO_SYNC_HOURS` | `6` | Look for new saves this often while the app runs; `0` turns it off (also in the app) |
| `MAX_AGE_DAYS` | `0` | Only process reels posted in the last N days. `0` processes the whole backlog |
| `PAUSE_SECONDS` | `15` | Gap between Instagram downloads. If Instagram pushes back, the queue holds for 15 minutes on its own |
| `TRIAGE_MODEL` / `ENTRY_MODEL` | `haiku` / `sonnet` | Claude models used for the topic check and for writing entries |
| `ANALYZE_CONCURRENCY` | `3` | Entries researched in parallel |
| `HOST` / `ACCESS_TOKEN` | `127.0.0.1` / none | To use it from your phone, see below |
| `DIGEST_ENABLED` | off | `1` to send the digest daily from the running app (also in the app) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_TO` | none / `465` | Email digest; for Gmail use `smtp.gmail.com` and an [app password](https://myaccount.google.com/apppasswords) |
| `DIGEST_PROCESS_TIME` | `02:00` | Daily time (local, 24-hour) the schedule works through the queue |
| `DIGEST_TIME` | `08:00` | Daily time the digest is written and sent |
| `SLACK_WEBHOOK_URL` | none | Slack [incoming webhook](https://api.slack.com/messaging/webhooks) for the digest |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | none | Twilio account, to send the digest on WhatsApp |
| `TWILIO_WHATSAPP_FROM` / `WHATSAPP_TO` | none | Twilio's WhatsApp sender and your number (`+15551234567`; several separated by commas) |
| `WHATSAPP_MAX_MESSAGES` | `10` | Most WhatsApp messages per digest; the last one points to the full document |

Everything in the app's **Settings** is saved to `data/settings.json` (readable only by your user account) and overrides `.env`.

Change what counts as relevant, or how entries are written, by editing `prompts/triage.md` and `prompts/entry.md`.

## Daily digest

Save reels during the day and get one short digest the next morning: every reel that finished since the last digest, each with a one-line note, the creator, the reel link and every resource it mentions as a link, then an **All links** list with duplicates removed.

```sh
npm run digest -- --dry-run   # build it and print what would be sent; sends and records nothing
npm run digest                # write data/digests/YYYY-MM-DD.md (+ .html) and send it
npm run digest -- --since 2026-12-01   # start from a date instead of the last digest
```

Turn it on in **Settings → Daily digest**: pick a time, set up a channel, and use **Send test**. The running app sends it once a day. You can also run it from the command line:

The first digest covers the whole library. After that, each one starts where the last one ended, and a digest only counts as sent once at least one channel took it (if every channel fails, the next run tries the same reels again). With no channel configured, the document is written and its path printed.

**Channels** (each optional, set in the app or in `.env`):

- **Email** (free): your own mail account over SMTP. For Gmail, turn on 2-Step Verification and create an [app password](https://myaccount.google.com/apppasswords); the digest arrives as a formatted email with every link.
- **Slack**: create an [incoming webhook](https://api.slack.com/messaging/webhooks) for a channel or your DMs and set `SLACK_WEBHOOK_URL`. Long digests are split into several messages.
- **WhatsApp**, through [Twilio](https://www.twilio.com/docs/whatsapp): set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (the Sandbox number, or your approved WhatsApp sender) and `WHATSAPP_TO`. Messages are split at WhatsApp's 1,600-character limit. With the Sandbox, send its join code from your phone first. WhatsApp only allows free-form messages within 24 hours of your last message to the sender, so reply to it now and then (or use an approved template sender).

**Schedule.** `npm run schedule:install` sets up two daily jobs: at `DIGEST_PROCESS_TIME` it works through the queue (`npm run process`, which exits when the queue is empty, after 5 hours at most), and at `DIGEST_TIME` it sends the digest. On macOS these are LaunchAgents (`com.reelshelf.daily.process` and `com.reelshelf.daily.digest`, logs in `data/logs/`); if the Mac is asleep at that time, they run when it wakes. On Linux the command prints the two crontab lines to add. Add `-- --dry-run` to see what would be installed. `npm run schedule:uninstall` removes them. If the server is running when the queue job starts, the job leaves the work to the server and only waits for the queue to empty. Run `schedule:install` again after changing either time.

## On your Android phone

**Easiest, nothing to install:** keep saving reels in the Instagram app. While your computer is on and ReelShelf is running, it checks your Saved list every few hours (Settings → Instagram), processes what's new, and the daily digest brings the results to your phone on Slack or email.

**The full library on your phone, and Share → ReelShelf:** install [Tailscale](https://tailscale.com) on the computer and the phone. In `.env` set `HOST=0.0.0.0` and a long random `ACCESS_TOKEN` (the server refuses to listen on the network without one), restart, and run `tailscale serve 4747`. On the phone, open the https address it shows plus `/login?token=…` once in Chrome, then Chrome menu → **Install app**. ReelShelf then appears in Instagram's **Share** sheet: sharing a reel adds it, and it's summarised automatically. Don't expose it on the public internet: it is built for one person's library.

## Privacy and fair use

- Your Saved list, library and thumbnails stay on your machine. Nothing is published.
- ReelShelf never asks for your Instagram password. It reads the login already in your browser on the same computer, the same way yt-dlp and gallery-dl do.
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
- A hosted option, so it keeps working when your computer is off
- Ask questions across the whole library
- Export to Markdown, Obsidian or Notion
- Docker image

## Make it yours

The code is small, has no npm dependencies, and is written to be changed with a coding agent. Open the folder in Claude Code (or Codex, Gemini CLI, Cursor) and ask for what you want: "keep fitness reels too", "add a Notion export", "show creators' follower counts". [`AGENTS.md`](AGENTS.md) tells the agent how the project fits together, how to test, and the rules it must keep (privacy, pacing, no re-hosting). Most behaviour changes are edits to the Markdown prompts in `prompts/`.

Pull requests welcome.

## License

MIT
