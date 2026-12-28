// Accounts on Instagram, X and Reddit. Each one has its own library, saved-list copy, topics and automation.
//   current()            the account the app is showing (and the one new links go to)
//   create / switchTo    connect another account and open its (empty) library
//   setStatus            'running' (auto-sync and processing on) or 'draft' (kept as is, nothing runs)
//   wipe                 clear an account's library from this computer: notes, frames, thumbnails, Saved-list copy
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { config, paths } from './config.mjs';
import { db } from './db.mjs';
import { getState, setState } from './settings.mjs';
import { checkInterests } from './interests.mjs';

export const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
export const PLATFORMS = ['instagram', 'x', 'reddit'];
export const HANDLES = { instagram: HANDLE, x: /^[A-Za-z0-9_]{1,15}$/, reddit: /^[A-Za-z0-9_-]{3,20}$/ };
export const platformOf = a => (a && PLATFORMS.includes(a.platform) ? a.platform : 'instagram');
const json = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
const row = a => { if (!a) return a; const { feed, ...rest } = a; return { ...rest, platform: platformOf(a), interests: json(a.interests, null), sources: json(a.sources, null) }; };
export const all = () => db.prepare('SELECT * FROM accounts ORDER BY id').all().map(row);
export const get = id => row(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
export const byHandle = (h, platform = 'instagram') => row(db.prepare('SELECT * FROM accounts WHERE platform = ? AND lower(handle) = lower(?)').get(platform, h));
export const running = () => db.prepare(`SELECT id FROM accounts WHERE status = 'running'`).all().map(a => a.id);

export function current() {
  const id = getState('currentAccount');
  return (id && get(id)) || all()[0] || null;
}
// Older code reads config.instagramUser / config.cookiesFromBrowser: keep them pointing at the open account.
function mirror(a) { config.instagramUser = a?.handle || ''; config.cookiesFromBrowser = a?.browser || config.cookiesFromBrowser; }
export function switchTo(id) {
  const a = get(id);
  if (!a) throw Object.assign(new Error('No such account'), { code: 404 });
  setState('currentAccount', a.id);
  mirror(a);
  return a;
}

export function create({ platform = 'instagram', handle, igId, fullName, browser, profile, sources }) {
  const r = db.prepare('INSERT INTO accounts (platform, handle, ig_id, full_name, browser, profile, interests, sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(PLATFORMS.includes(platform) ? platform : 'instagram', handle, igId || null, fullName || null, browser || 'chrome', profile || null, null, sources ? JSON.stringify(sources) : null);
  return get(Number(r.lastInsertRowid));
}
const FIELDS = new Set(['ig_id', 'full_name', 'browser', 'profile', 'status', 'last_sync_at', 'sources']);
export function update(id, fields) {
  const keys = Object.keys(fields).filter(k => FIELDS.has(k));
  const val = k => (k === 'sources' && fields[k] != null ? JSON.stringify(fields[k]) : fields[k] ?? null);
  if (keys.length) db.prepare(`UPDATE accounts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(val), id);
  if (getState('currentAccount') === id || current()?.id === id) mirror(get(id));
  return get(id);
}
export function setStatus(id, status) {
  if (!['running', 'draft'].includes(status)) throw Object.assign(new Error('status must be running or draft'), { code: 400 });
  return update(id, { status });
}
export function setInterests(id, list) {
  const err = checkInterests(list);
  if (err) throw Object.assign(new Error(err), { code: 400 });
  db.prepare('UPDATE accounts SET interests = ? WHERE id = ?').run(JSON.stringify(list), id);
}
// An account's topics; a library that has never chosen any uses the app-wide list.
export const interestsOf = id => get(id)?.interests ?? config.interests;

// Everything Unsavely kept for one account. busy: ids being worked on right now (they are left for the worker to drop).
export function wipe(id, { busy = [] } = {}) {
  const ids = db.prepare('SELECT id FROM reels WHERE account = ?').all(id).map(r => r.id).filter(x => !busy.includes(x));
  for (const r of ids) {
    rmSync(join(paths.media, r), { recursive: true, force: true });
    rmSync(join(paths.work, r), { recursive: true, force: true });
  }
  db.prepare(`DELETE FROM reels WHERE account = ? ${busy.length ? `AND id NOT IN (${busy.map(() => '?').join(',')})` : ''}`).run(id, ...busy);
  db.prepare('DELETE FROM saved WHERE account = ?').run(id);
  rmSync(join(paths.thumbs, String(id)), { recursive: true, force: true });
  setState(`persona:${id}`, null);
  db.prepare('UPDATE accounts SET last_sync_at = NULL WHERE id = ?').run(id);
  return ids.length;
}
export function remove(id, opts) {
  const n = wipe(id, opts);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  if (getState('currentAccount') === id) { setState('currentAccount', null); mirror(current()); }
  return n;
}

// gallery-dl / yt-dlp --cookies-from-browser value for this account: browser[/domain][:profile].
const DOMAIN = { instagram: '.instagram.com', x: '.x.com', reddit: '.reddit.com' };
export const cookieSpec = (a, domain = false) => `${a.browser}${domain ? `/${DOMAIN[platformOf(a)]}` : ''}${a.profile ? `:${a.profile}` : ''}`;

// Browser profiles on this computer (Chrome-family keeps a list in "Local State"). Only folder and display name are read.
const PROFILE_HOME = {
  darwin: { chrome: 'Google/Chrome', chromium: 'Chromium', brave: 'BraveSoftware/Brave-Browser', edge: 'Microsoft Edge', vivaldi: 'Vivaldi' },
  win32: { chrome: 'Google/Chrome/User Data', chromium: 'Chromium/User Data', brave: 'BraveSoftware/Brave-Browser/User Data', edge: 'Microsoft/Edge/User Data', vivaldi: 'Vivaldi/User Data' },
  linux: { chrome: 'google-chrome', chromium: 'chromium', brave: 'BraveSoftware/Brave-Browser', edge: 'microsoft-edge', vivaldi: 'vivaldi' },
};
const appData = () => process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
  : process.platform === 'win32' ? (process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')) : join(homedir(), '.config');
export function browserProfiles(browser) {
  const base = (PROFILE_HOME[process.platform] || PROFILE_HOME.linux)[browser];
  if (!base) return [];
  const file = join(appData(), ...base.split('/'), 'Local State');
  try {
    const cache = JSON.parse(readFileSync(file, 'utf8')).profile?.info_cache || {};
    return Object.entries(cache).map(([dir, v]) => ({ dir, name: String(v?.name || dir).slice(0, 60) })).filter(p => /^[\w .-]{1,60}$/.test(p.dir));
  } catch { return []; }
}
// On Windows, Chrome, Edge and other Chromium browsers lock their cookies to themselves (app-bound encryption,
// since Chrome 127), so no outside program can reuse their logins. Firefox keeps working.
export const browserWorks = b => process.platform !== 'win32' || ['firefox'].includes(b);
export const PROFILE_DIR = /^[\w .-]{1,60}$/;

// First run after upgrading: the single library that existed becomes the first account.
export function migrate() {
  const orphans = db.prepare('SELECT COUNT(*) n FROM reels WHERE account IS NULL').get().n;
  let first = all()[0];
  if (!first && (config.instagramUser || orphans)) {
    const handle = HANDLE.test(config.instagramUser || '') ? config.instagramUser : 'my_library';
    first = create({ handle, browser: config.cookiesFromBrowser });
    if (config.interests?.length) setInterests(first.id, config.interests);
    const last = getState('lastSyncAt');
    if (last) update(first.id, { last_sync_at: last });
    const persona = getState('persona');
    if (persona) setState(`persona:${first.id}`, persona);
  }
  if (orphans && first) db.prepare('UPDATE reels SET account = ?, code = COALESCE(code, id), prio = COALESCE(prio, -rowid) WHERE account IS NULL').run(first.id);
  mirror(current());
}
export const hasThumbDir = id => existsSync(join(paths.thumbs, String(id)));
