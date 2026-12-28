# Unsavely

**Turn what you save on Instagram, X and Reddit into a library you can actually use.**

Website: https://navneet10garg.github.io/unsavely/?utm_source=github&utm_medium=readme&utm_campaign=launch

You save recipes, workouts, travel spots, money tips, design references and "5 books you must read", and never go back. Unsavely works through your whole Saved list and keeps what's worth keeping:

- **Short entries, not summaries of talking.** The key points, written from what is *shown* (on-screen lists, ingredients, slides, screens, designs) as well as what is said. Recipes come out as ingredients and steps, workouts as exercises with sets and reps, places with a map link.
- **Every recommendation as a real link.** The tools, apps, products, places, books, videos, channels, courses and articles a creator names are looked up on the web and linked.
- **Design details** (for design posts). Measured colour palettes, typefaces, layout and motion techniques, and an **inspiration board** of real Behance, Dribbble and studio projects that use the same ideas.
- **Carousels too.** Photo and carousel posts with useful slides (tips, recipes, lists, places, design references) are read slide by slide (text recognised on your machine) and added; quote cards and memes are skipped.
- **Multilingual.** Speech in English, Hindi, Hinglish and the other ~100 languages Whisper knows is transcribed locally; entries are written in English.
- **You choose what to keep.** Pick your interests in Settings (cooking, fitness, travel, money, tech, design, careers... or type your own, up to 20). With none picked, anything with practical value is kept and only pure entertainment (memes, jokes, dance trends, celebrity gossip, ads) is skipped. Skipped posts show a short reason.

- **One click to start.** Log in to Instagram in your browser as usual, enter your username, and import your whole Saved list. Unsavely never asks for your Instagram password.
- **Several Instagram accounts.** Each account gets its own library, topics and automation. Keep an account running, save it as a draft, or clear it, and see what all your accounts save in one report. Before anything is imported, Unsavely checks the browser is logged in to that exact account, so libraries never mix.
- **You choose what gets read.** Your newest 15 (or any number), your oldest, everything, or pick posts yourself from tiles with their captions and quick filters. Posts are always read newest first.
- **Spends AI only where it helps.** Ads and reels with nothing said or written (workout demos, dance, edits) are skipped before any AI call. It shines on fast, dense talking reels and posts that name a book (with an Amazon link), YouTube video, Substack, Behance project, tool or site.
- **Shopping and deals, done fairly.** Pick a shopping topic and ads, hauls and creator collabs are kept as deals, with the promo code one click to copy. Product links are always the creator's own (from the caption or their link-in-bio page), so their code and commission still count.
- **Keeps itself up to date.** New saves are picked up every few hours, and a daily digest goes to Slack or email (free) or WhatsApp (paid, through Twilio). On Android, you just keep saving reels in Instagram.

Views: **Home** (what's new and waiting, a daily pick, recommended reads ranked by likes, your reading streak, a chart of what you save, and a playful profile card you can save as an image), **Library** (quick lenses such as Quick watch, Computer time, Reading list and Weekend projects, plus a side shelf of every book, article, course, tool and place), **Links**, **Inspiration**, **Creators**, and a live **Progress** view. The profile never shows violent, sexual, medical or other sensitive topics, and its AI-written card is opt-in.

## Where your saves come from

| Site | What it reads | How |
|---|---|---|
| Instagram | Saved reels, photos and carousels | The Instagram login already in your browser |
| X | Bookmarks, plus any Lists you add | The X login already in your browser. No X developer account or API keys |
| Reddit | Saved posts | The Reddit login already in your browser. No Reddit API or keys |

Reddit's API no longer accepts new apps, so Unsavely never uses it. Each saved post arrives with its title, subreddit, text and link, so topics are checked and notes are written without opening the post again. Saved comments aren't read yet. If Reddit shows its bot check ("blocked by network security"), Unsavely stops and never tries to get past it.

## Collections and digests

Unsavely sorts every note into a handful of collections, like *AI agents* or *Strength & mobility*, so you can read one shelf at a time instead of the whole pile. One small AI pass names them from your notes' topics; new notes are filed automatically, with no extra AI cost per post. Rename any collection, or press **Re-sort** to draw them again.

With more than one account (on any site), the Library can show **all accounts together**, and the digest (daily, weekly or every two weeks) covers all of them, grouped by collection.

## How it works

```
Instagram Saved ──Import / auto-sync (gallery-dl, your browser's login)──▶ queue, with captions
  1. triage     Claude Haiku reads the caption: in your interests? If not, skip before
                downloading (reels and carousels alike)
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

- macOS, Windows 10/11 or Linux, [Node.js 22.13+](https://nodejs.org), Python 3.10+ (the Mac and Windows installers set these up)
- [Claude Code](https://claude.com/claude-code), installed and signed in. Unsavely uses it through `claude -p`, so the analysis runs on your Claude plan with no API key.
- About 2 GB of disk for the speech model

### Free mode (no subscription)

No Claude plan? Unsavely can run both AI steps on a free, open model on your own Mac, at $0, with no account or API key:

```sh
npm run setup -- --free   # installs Ollama, downloads the Qwen 2.5 7B model (~5 GB), sets LLM=local
```

- Everything runs on your Mac. 16 GB of RAM is recommended; it works on 8 GB, slowly.
- It is slower and less precise than Claude: entries are plainer, it can miss a point or a tool name, and it cannot look at the video frames (it reads the speech and the text on screen instead). No design inspiration links.
- Links are found with a free web lookup (DuckDuckGo, Wikidata, GitHub). Only the names of the tools and sites a post mentions are looked up; the post itself stays on your Mac. Some links will be missing.
- Switch any time in the app (**Settings**), or set `LLM=local` (free) or `LLM=claude` in `.env`. Another Ollama model can be set with `LOCAL_MODEL` or picked in the app ([browse models](https://ollama.com/library)).
- **Another AI model:** pick *Another AI model* in the first setup step to use [LM Studio](https://lmstudio.ai) on this computer, or a hosted API such as [Anthropic](https://platform.claude.com/docs/en/api/openai-sdk), [OpenRouter](https://openrouter.ai/docs/quickstart), [OpenAI](https://platform.openai.com/docs/quickstart), [Gemini](https://ai.google.dev/gemini-api/docs/openai), [Groq](https://console.groq.com/docs/openai) or [Mistral](https://docs.mistral.ai/getting-started/quickstart). Anything that speaks the OpenAI chat API works. Hosted services receive the text of each kept post (caption, transcript, on-screen text); local servers keep everything on this computer. The key is stored in `data/settings.json` (mode 600) and never sent back to the browser.

## Install (Mac, no coding needed)

1. Open **Terminal** (press ⌘ Space, type `Terminal`, press Return).
2. Paste one of these lines and press Return:

   ```sh
   # Free: open-source models on your Mac, no account or subscription
   curl -fsSL https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.sh | sh -s -- --free

   # With Claude: sharper notes, uses the Claude plan you already have (install Claude Code first)
   curl -fsSL https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.sh | sh
   ```

3. Wait while it installs (the first time takes 10 to 30 minutes, mostly downloads). Your browser opens Unsavely when it is done.
4. Next time, double-click **Unsavely** on your Desktop.

If Homebrew (the Mac's free app installer) is missing, the installer prints the one line to install it first.

## Install (Windows 10 and 11, no coding needed)

1. Open **PowerShell** (press the Windows key, type `PowerShell`, press Enter).
2. Paste one of these lines and press Enter:

   ```powershell
   # Free: open-source models on your PC, no account or subscription
   $env:FREE=1; irm https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.ps1 | iex

   # With Claude: sharper notes, uses the Claude plan you already have (install Claude Code first)
   irm https://raw.githubusercontent.com/navneet10garg/unsavely/main/scripts/install.ps1 | iex
   ```

3. Wait while it installs Node.js, Python, ffmpeg and whisper.cpp with winget and the speech model (10 to 30 minutes the first time). Your browser opens Unsavely when it is done.
4. Next time, open **Unsavely** from the Start menu or your Desktop.

**Use Firefox on Windows.** Since Chrome 127, Chrome, Edge and other Chromium browsers on Windows lock their logins to themselves (app-bound encryption), so no other program can reuse them. Log in to Instagram, X or Reddit in Firefox and pick Firefox when you connect. Text on slides is read with the OCR built into Windows; the daily schedule (`npm run schedule:install`) uses Task Scheduler.

The app then walks you through five short steps: choose free or Claude, log in to Instagram in your browser, connect, choose which saved posts to read (your newest 15 or any number, your oldest, everything, or pick them from tiles), and watch your library being built.

## Quick start (developers)

```sh
git clone https://github.com/navneet10garg/unsavely.git && cd reelshelf
npm run setup      # add -- --free for local models; yt-dlp, gallery-dl, ffmpeg, whisper.cpp, speech model, Python env
npm start          # http://127.0.0.1:4747
```

To add posts later, use **+ Add**: sync new saves, import your newest N saves (type a number), or paste links.

### Try it without touching your library

Two fixed addresses for testing, each with its own data folder in `.try/` (never committed):

- `npm run try:first` opens **http://127.0.0.1:4861**, a brand-new install. Its library is wiped on every start, so you always see the first visit: the welcome page, then setup.
- `npm run try:active` opens **http://127.0.0.1:4862**, an active user's library that is kept between runs. `SEED=path/to/data npm run try:active` copies an existing library in the first time.
- `npm run try:demo` opens **http://127.0.0.1:4863**, the example library: made-up notes on cooking, fitness, travel and money (fictional creators, clearly marked). It is read-only and never contacts Instagram or an AI. Good for a first look, and for screenshots.
- `npm run try:stop` stops all three.

Before making the repository public, run `npm run check:release`. It checks that everything is committed, that the repository can be cloned without logging in, that no personal data, keys or private files would ship, that the website is built, and that the tests pass.

Before setup, the app shows the public website itself at `/welcome/`, with its buttons pointed at setup instead of install, so the two never drift apart.

## Configuration (`.env`)

| Setting | Default | |
|---|---|---|
| `INTERESTS` | none (keep anything practical) | What to keep, comma-separated, e.g. `Cooking & recipes, Travel` (up to 20; usually picked in the app) |
| `INSTAGRAM_USER` / `COOKIES_FROM_BROWSER` | none / `chrome` | Whose Saved list, and which browser's Instagram login to use (also set in the app) |
| `AUTO_SYNC_HOURS` | `6` | Look for new saves this often while the app runs; `0` turns it off (also in the app) |
| `MAX_AGE_DAYS` | `0` | Only process reels posted in the last N days. `0` processes the whole backlog |
| `PAUSE_SECONDS` | `15` | Gap between Instagram downloads. If Instagram pushes back, the queue holds for 15 minutes on its own |
| `TRIAGE_MODEL` / `ENTRY_MODEL` | `haiku` / `sonnet` | Claude models used for the topic check and for writing entries |
| `ANALYZE_CONCURRENCY` | `3` | Entries researched in parallel |
| `HOST` / `ACCESS_TOKEN` | `127.0.0.1` / none | To use it from your phone, see below |
| `ALLOWED_HOSTS` | none | Extra names the server answers to without a token. Anything else gets 421, so other websites can't reach it by pointing their name at your computer |
| `DIGEST_ENABLED` | off | `1` to send the digest daily from the running app (also in the app) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_TO` | none / `465` | Email digest; for Gmail use `smtp.gmail.com` and an [app password](https://myaccount.google.com/apppasswords) |
| `DIGEST_PROCESS_TIME` | `02:00` | Daily time (local, 24-hour) the schedule works through the queue |
| `DIGEST_TIME` | `08:00` | Time the digest is written and sent |
| `DIGEST_EVERY` | `day` | `day`, `week` or `fortnight` |
| `DIGEST_DAY` | `sun` | Weekday for weekly and fortnightly digests (`mon` … `sun`) |
| `SLACK_WEBHOOK_URL` | none | Slack [incoming webhook](https://api.slack.com/messaging/webhooks) for the digest |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | none | Twilio account, to send the digest on WhatsApp |
| `TWILIO_WHATSAPP_FROM` / `WHATSAPP_TO` | none | Twilio's WhatsApp sender and your number (`+15551234567`; several separated by commas) |
| `WHATSAPP_MAX_MESSAGES` | `10` | Most WhatsApp messages per digest; the last one points to the full document |
| `LLM` | `claude` (default), `local` for free mode with Ollama, or `api` for another model |
| `LOCAL_MODEL` | Ollama model for free mode (default `qwen2.5:7b`) |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | With `LLM=api`: any OpenAI-compatible server, such as LM Studio, Anthropic, OpenRouter, OpenAI, Gemini, Groq or Mistral |
| `OLLAMA_URL` | Where Ollama runs (default `http://127.0.0.1:11434`) |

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

**Easiest, nothing to install:** keep saving reels in the Instagram app. While your computer is on and Unsavely is running, it checks your Saved list every few hours (Settings → Instagram), processes what's new, and the daily digest brings the results to your phone on Slack or email.

**The full library on your phone, and Share → Unsavely:** install [Tailscale](https://tailscale.com) on the computer and the phone. In `.env` set `HOST=0.0.0.0` and a long random `ACCESS_TOKEN` (the server refuses to listen on the network without one), restart, and run `tailscale serve 4747`. On the phone, open the https address it shows plus `/login?token=…` once in Chrome, then Chrome menu → **Install app**. Unsavely then appears in Instagram's **Share** sheet: sharing a reel adds it, and it's summarised automatically. Don't expose it on the public internet: it is built for one person's library.

## Privacy and fair use

- Your Saved list, library and thumbnails stay on your machine. Nothing is published.
- The app sends nothing to the project: no analytics, no usage pings. The public website counts visits and clicks with GoatCounter (no cookies, nothing that identifies you, and browsers that send Do Not Track or Global Privacy Control are not counted).
- Unsavely never asks for your Instagram password. It reads the login already in your browser on the same computer, the same way yt-dlp and gallery-dl do.
- What leaves your computer depends on the AI you choose. **Claude**: each kept post's frames and transcript go to Claude through your Claude Code CLI, which also searches the web for links. **Another hosted model**: the caption, transcript and on-screen text of each kept post. **Free local model**: the post stays on your computer; only the names it looks up for links (a book title, a tool) go to a web search. Off-topic posts only have their caption checked.
- If the AI stops (a plan limit, a stopped local model, a refused key), Unsavely pauses the AI steps and keeps every post in line instead of marking them failed. If your browser is logged out of Instagram, downloads for that account wait until you log in and press Resume. Pausing is remembered across restarts.
- Strong swearing and slurs are masked in notes and digests (f***).
- Unsavely never re-hosts creators' videos, and inspiration is linked, never copied. Every entry links back to the original post.
- Automated access to Instagram is against its Terms of Use, and Instagram can ask you to verify or briefly limit an account that makes many requests. Unsavely reads one post at a time with pauses, and setup asks you to acknowledge this before it touches Instagram. Use it on your own account, for personal study of posts you saved, at your own risk.

## Launch numbers (maintainers)

- `npm run release` tags `v<version>` and attaches `reelshelf.tar.gz`. The installer downloads that file, so GitHub counts each install.
- `npm run links [campaign]` prints a tagged website link for each place you post (Reddit, Hacker News, X, LinkedIn, Product Hunt), so you can see which post brought people.
- `npm run stats` shows stars, downloads, clones, referring sites and, with `GOATCOUNTER_API_KEY` in `.env`, website visits, install-line copies and GitHub clicks. Each run saves a snapshot to `data/stats.jsonl`, since GitHub keeps traffic for 14 days only.
- The GoatCounter site code lives in package.json (`"reelshelf": { "goatcounter": "<code>" }`). Empty means the website counts nothing.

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

The code is small, has no npm dependencies, and is written to be changed with a coding agent. Open the folder in Claude Code (or Codex, Gemini CLI, Cursor) and ask for what you want: "group recipes by cuisine", "add a Notion export", "show creators' follower counts". [`AGENTS.md`](AGENTS.md) tells the agent how the project fits together, how to test, and the rules it must keep (privacy, pacing, no re-hosting). Most behaviour changes are edits to the Markdown prompts in `prompts/`.

Pull requests welcome.

## License

MIT
