# Design inspiration

References studied for the ReelShelf interface (December 2026). Ideas are borrowed, never copied: no images, layouts or assets from these projects are used. All rights belong to their creators.

## UI/UX and motion (Behance, curated UI/UX gallery, ranked by engagement)

| Project | Engagement when viewed | What we borrow |
|---|---|---|
| [UX/UI Design for Vyra, AI-Powered Health platform](https://www.behance.net/gallery/259307053/UXUI-Design-for-Vyra-AI-Powered-Health-platform) | 18.3K views, 496 appreciations (most viewed in the gallery) | The "scan" metaphor for AI analysis; editorial serif headlines over calm UI; frosted-glass cards; small pill labels with status dots; a progress ring as the hero number |
| [Loxsa® App](https://www.behance.net/gallery/175621929/Loxsa-App) | 12.5K views, 1.1K appreciations (most appreciated) | Stacked display type that fades back in layers; a tick-mark radial gauge with one large number; compact stat cards with an arrow action; devices tilted in 3D over soft gradients |

## Colour, moodboard, graphics and branding (Pinterest, top results for "ai app brand identity moodboard color palette")

Pinterest does not show view counts; these are from its top-ranked results.

| Pin | What we borrow |
|---|---|
| [Thrust AI brand board](https://in.pinterest.com/pin/1129770256554965630/) | Deep graphite and navy with one warm orange gradient; an italic serif word inside a sans headline ("*Limitless*") |
| [Black / Violet / White / Lime system](https://in.pinterest.com/pin/1004795366882589054/) | A strict four-colour system, each colour with one job |
| [Palette board with contrast ratios](https://in.pinterest.com/pin/573646071306537604/) | Every swatch labelled with its contrast ratio: accessible colour as part of the brand |
| [Stacked gradient pills](https://in.pinterest.com/pin/968344357402585772/) | Layered 3D stack from ink through teal to cream and orange: the "shelf" signature graphic |
| [Dark board with a scanning ring](https://in.pinterest.com/pin/404479610305787870/) | A luminous ring on near-black as the "reading" visual for processing |

## Motion reference (Behance, curated Motion gallery)

| Project | Engagement when viewed | What we borrow |
|---|---|---|
| [Sustainable Aviation, an explainer for UCL](https://www.behance.net/gallery/258625405/Sustainable-Aviation) | 1.3K views, 82 appreciations; hand-picked by Behance's Motion curators | A process told in modular blocks that rebuild into the next scene: the model for the "reel to note" story |

## What the second, closer look showed

- **Vyra** is light and airy: sky-blue gradients and frosted glass. Its headlines are a condensed editorial serif and its body is General Sans. Small glass chips with a "label | value" split are pinned to objects with thin lines, and the dotted radial gauge carries one large number. Dashboards are tilted in 3D perspective, and a white content sheet slides up over the hero image.
- **Loxsa** is near-white and grey with one cobalt voice and a yellow signal pill. Its huge stacked grotesk headlines fade line by line. White cards have a pill header ("label | 04"), it uses round arrow buttons, and faint grid lines run behind everything.
- **Sustainable Aviation** explains a process with a small set of blocks that rebuild into each next step, never cutting away.

## Resulting direction (v2, replaces the first attempt below)

- **Audience:** anyone who saves reels, in any field. Examples on the page are cooking, fitness, travel and money, never one person's own saves.
- **Palette:** sky `#EEF4FB` / `#D6E5F5` / `#B9D0EC`, ink `#0E1A2B`, cobalt `#2B5BE6`, signal yellow `#F5C84C`. There is a matching dark version for dark-mode systems.
- **Field colours:** cooking orange, fitness green, travel blue, money violet, design pink, learning gold, tech cobalt, home brown.
- **Type:** system grotesk display set huge and stacked, each line fading back (from Loxsa). The interface uses system sans, and note text uses a serif.
- **Signature motion:**
  - The hero stage turns a reel into a transcript, then a note, then a morning email, cycling through four fields.
  - A sticky scroll story has its own animation per stage: saved tiles, an on-screen text scan with waveform and karaoke transcript, the note building itself, and the inbox drop.
  - Setup steps turn like pages in 3D. Progress is a dotted radial gauge. Cards tilt in 3D. Everything respects "reduce motion".

## First attempt (superseded)


- **Mood:** a quiet library at night with one warm reading lamp. Calm, editorial, precise.
- **Palette (dark first):** ink `#0A0F14`, deep teal `#0F3D3E`, teal `#2E6F73`, mist `#7FB3B8`, paper `#EADCC8`, signal orange `#FF6A2B` (actions only). Light mode inverts to paper with ink text.
- **Kinds are colour-coded:** AI mist, Tech blue, Product strawberry, Design orange, Reading paper, each checked for contrast on the card background.
- **Type:** editorial serif for headlines with one italic accent word; system sans for interface text.
- **Signature motion:** the shelf (stacked 3D pills that fan out), a tick-mark progress ring while the library is built, step-to-step page turns in onboarding, gentle 3D tilt on cards. All of it switches off with "reduce motion".


## Returning-owner loop (2026-12-23)

What the research said, and what we built from it:

- Wrapped-style self-portraits spread because they are made to be shared and have one clear focal point; when the data looks wrong, people stop sharing ([UX Collective review](https://uxdesign.cc/spotify-wrapped-a-ux-review-ed8ee19bac2e), [What happened to Wrapped](https://uxdesign.cc/whats-happened-to-spotify-wrapped-cdfc32bf56a7), [Fast Company 2026](https://fastcompany.com/91650768/spotify-wrapped-2026-inside-the-design)). We built the persona card from real notes only, with one focal title, and a local "Save as image".
- Pocket's personalised Home leads with your top saved topics and popular items ([Mozilla blog](https://blog.mozilla.org/en/products/year-in-review-how-were-curating-the-web-with-you-and-our-top-pocket-features/)); a Goodreads redesign study warns against a home page that tries to do everything ([case study](https://johnsonzsong.github.io/goodreads)). Our Home has one job per band: what's new, the loop, recommended, taste, next actions.
- The Hooked loop (trigger, action, variable reward, investment) ([summary](https://umbrex.com/resources/frameworks/marketing-frameworks/hooked-model-trigger-action-variable-reward-investment/)): the trigger is "N new to you" and the morning digest; the action is opening a note; the variable reward is today's pick and the recommended rail; the investment is clearing the backlog, the streak and a profile that improves as the shelf grows.
- Self-hosted read-later apps (Wallabag, Readeck) keep everything local and favour labels and search ([selfh.st](https://selfh.st/alternatives/read-later/)). That's why our lenses and the side shelf are computed in the browser, and reading history stays in localStorage.
- Hardcover users asked to hide empty dashboard panels ([roadmap](https://roadmap.hardcover.app/feature-requests/posts/choose-custom-default-home-page)): every Home band and lens hides itself when it has nothing to show.
