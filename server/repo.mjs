// Where Unsavely's code lives, in one place: package.json "repository". The website, the welcome page and the
// example library read it from here, so a fork changes one line instead of hunting through pages.
import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const REPO = String(pkg.repository?.url || pkg.repository || '').replace(/^git\+/, '').replace(/\.git$/, '');
const raw = REPO.replace('https://github.com/', 'https://raw.githubusercontent.com/');
export const INSTALL = `curl -fsSL ${raw}/main/scripts/install.sh | sh`;
export const INSTALL_WIN = `irm ${raw}/main/scripts/install.ps1 | iex`;
// The public website counts visits with GoatCounter (no cookies). package.json "reelshelf.goatcounter" holds the site
// code; empty means no counting. The app (and its /welcome page) never counts: pass { stats: false }.
export const STATS_CODE = String(pkg.reelshelf?.goatcounter || '').trim();
export const STATS_URL = /^[a-z0-9-]+$/.test(STATS_CODE) ? `https://${STATS_CODE}.goatcounter.com/count` : '';
// Public website address: GitHub Pages for github.com/<owner>/<repo>.
const [, owner = '', name = ''] = REPO.match(/github\.com\/([^/]+)\/([^/]+)/) || [];
export const SITE_URL = owner ? `https://${owner.toLowerCase()}.github.io/${name}/` : '';
export const fillSite = (html, { stats = true } = {}) => html.replaceAll('{{REPO}}', REPO).replaceAll('{{INSTALL}}', INSTALL).replaceAll('{{INSTALL_WIN}}', INSTALL_WIN)
  .replaceAll('{{STATS}}', stats ? STATS_URL : '').replaceAll('{{SITE}}', SITE_URL);
