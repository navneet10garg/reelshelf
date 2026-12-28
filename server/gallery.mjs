// gallery-dl with the browser's own login for one site: Instagram, X and Reddit.
// The browser's cookies for that site are exported to a private temp file, which is read for the session's user
// id and deleted at once. Nothing else is read from it, and no password is ever involved.
import { spawnBin } from './bin.mjs';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './config.mjs';
import * as accounts from './accounts.mjs';

// Which cookie names the logged-in user on each site. Reddit only tells us that someone is logged in.
const VIEWER = {
  instagram: t => (t.match(/\tds_user_id\t(\d+)/) || [])[1] || null,
  x: t => (t.match(/\ttwid\t"?u(?:%3D|=)(\d+)/) || [])[1] || null,
  reddit: t => (/\treddit_session\t\S/.test(t) ? 'logged-in' : null),
};

export const browserName = b => ({ chrome: 'Chrome', brave: 'Brave', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', chromium: 'Chromium', opera: 'Opera', vivaldi: 'Vivaldi' }[b] || b);
const profileName = s => s.profileName || accounts.browserProfiles(s.browser).find(p => p.dir === s.profile)?.name || s.profile;
export const where = s => `${browserName(s.browser)}${s.profile ? ` (profile "${profileName(s)}")` : ''}`;

// Run gallery-dl as the browser (profile) in s, for s.platform. onLine streams stdout line by line.
export function runGallery(s, args, onLine, { describe = e => e } = {}) {
  if (!accounts.browserWorks(s.browser)) {
    const site = { x: 'X', reddit: 'Reddit' }[accounts.platformOf(s)] || 'Instagram';
    return Promise.reject(new Error(`On Windows, ${browserName(s.browser)} keeps its logins locked to itself, so Unsavely can't use them. Log in to ${site} in Firefox, then choose Firefox here.`));
  }
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const tmp = join(config.dataDir, `.who-${randomBytes(6).toString('hex')}.txt`);
  const platform = accounts.platformOf(s);
  return new Promise((resolve, reject) => {
    const p = spawnBin(config.gallerydl, ['--cookies-from-browser', accounts.cookieSpec(s, true), '--cookies-export', tmp, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', out = '', err = '';
    p.stdout.on('data', d => {
      if (!onLine) { out += d; return; }
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', e => { rmSync(tmp, { force: true }); reject(new Error(describe(e.code === 'ENOENT' ? 'ENOENT' : e.message, s))); });
    p.on('close', code => {
      let viewer = null;
      try { viewer = VIEWER[platform](readFileSync(tmp, 'utf8')); } catch {}
      rmSync(tmp, { force: true });
      if (buf && onLine) onLine(buf);
      resolve({ code, out, err, viewer });
    });
  });
}
