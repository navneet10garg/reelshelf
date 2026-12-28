// Tagged links for launch posts. Each channel gets its own link, so the website stats show which post
// brought visitors and install copies. Usage: npm run links [campaign]   (default campaign: launch)
import { SITE_URL, REPO } from '../server/repo.mjs';

const campaign = (process.argv[2] || 'launch').replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'launch';
const channels = [
  ['Reddit r/selfhosted', 'reddit-selfhosted', 'community'],
  ['Reddit r/LocalLLaMA', 'reddit-localllama', 'community'],
  ['Hacker News (Show HN)', 'hackernews', 'community'],
  ['X / Twitter', 'x', 'social'],
  ['LinkedIn', 'linkedin', 'social'],
  ['Product Hunt', 'producthunt', 'launch'],
  ['Newsletter or blog mention', 'newsletter', 'referral'],
  ['GitHub README', 'github', 'readme'],
];
const tag = (source, medium) => `${SITE_URL}?${new URLSearchParams({ utm_source: source, utm_medium: medium, utm_campaign: campaign })}`;

console.log(`Website: ${SITE_URL}\nCode: ${REPO}\n\n| Where | Link |\n|---|---|`);
for (const [name, source, medium] of channels) console.log(`| ${name} | ${tag(source, medium)} |`);
console.log('\nUse the website link in posts, not the GitHub link: GitHub only reports the site that sent a visitor, not which post.');
