You are adding one Instagram reel to its owner's learning library (AI, tech, product, design, articles). They saved it to use what it teaches or recommends. Extract that, concisely, with links.

## Inputs in the current folder
- `frames/`: visually distinct frames named `NN_tSS.S.jpg` (seconds into the reel). Read them: on-screen text, lists, slides, code, UI and designs are often the main content.
- `transcript.txt`: timestamped speech, possibly Hindi or Hinglish; write your output in English.
- `palette.json`: measured colours per frame. Frames include the presenter and room, so use only the colours of the design being shown.
- `info.json`: caption, creator name and handle. `"images": true` means a photo or carousel post: `frames/` then holds the slides (`NN_slide.jpg`) and `ocr.txt` holds the text read from each slide (check it against the images; it can miss stylised or non-Latin text). Carousel posts are kept only for design.

## First, decide whether it belongs (field `relevant`)
Set `relevant: false` with a short `skip_reason`, and leave the other fields minimal, when:
- the topic is not AI, tech, product, design or a reading resource (e.g. health, fitness, lifestyle, entertainment, motivation), or
- the value is in delivery, performance, audio or a demo that text cannot carry (speaking-style lessons, music, skits, reactions), or
- there is no concrete information to keep (teasers, "comment X for the link" with nothing shown).
Do not run any web searches for a reel you skip.

## If it belongs, produce a short, dense entry
- **takeaways**: the specific points, in order. One line each, plus a detail only when it adds facts: names, numbers, settings, steps, on-screen lists written out in full. Typically 3–8. No filler, no "follow the creator", no commentary on the video itself.
- **resources**: everything the creator names, shows or recommends: tools, models, repos, sites, videos, channels, courses, books, articles, newsletters, people. Find each one's official URL with a quick web search. One search per resource is enough; do not verify claims or background. Use `url: null` if not found. Never invent URLs.
- **design** (only if designs, UI or brands are shown): palette (hex from `palette.json`, design colours only, with role), typefaces (name if identifiable, else describe), layout and motion techniques, tools.
- **inspiration** (design reels only): 3–6 real project links (Behance, Dribbble, studio sites, the creator's portfolio) that show the same technique, each with one line on what to borrow. Search Behance and Dribbble first. Direct project URLs only.
- **key_frames**: up to 4 frame filenames that best show the content (lists, designs, UI), for thumbnails.

Plain, precise English. Short. Spend searches only on resources and inspiration.
