// Builds the public website into docs/, ready for GitHub Pages (Settings > Pages > Deploy from branch > main /docs).
// The site's source is site/ (its own page, styles and media); the app icon comes from web/. Run: npm run site
import { cpSync, copyFileSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fillSite } from '../server/repo.mjs';
const out = new URL('../docs/', import.meta.url), site = new URL('../site/', import.meta.url), web = new URL('../web/', import.meta.url);
mkdirSync(out, { recursive: true });
// Files the old generated site left behind.
for (const f of ['app.css', 'landing.js']) if (existsSync(new URL(f, out))) rmSync(new URL(f, out));
rmSync(new URL('media/', out), { recursive: true, force: true });
cpSync(site, out, { recursive: true });
copyFileSync(new URL('icon.svg', web), new URL('icon.svg', out));
// Stamp each page's CSS and JS links with a content hash so browsers never show a stale design.
const ver = f => createHash('sha256').update(readFileSync(new URL(f, out))).digest('hex').slice(0, 10);
for (const page of readdirSync(out).filter(f => f.endsWith('.html'))) {
  const u = new URL(page, out);
  writeFileSync(u, fillSite(readFileSync(u, 'utf8')).replace(/(href|src)="((?:site|stats)\.(?:css|js))"/g, (_, a, f) => `${a}="${f}?v=${ver(f)}"`));
}
console.log('Site written to docs/. Publish with GitHub Pages from main /docs.');
