// Reads an account's Instagram Saved list with gallery-dl, using the Instagram login already in a browser on
// this machine. ReelShelf never sees or stores an Instagram password.
//   check(spec)                  which Instagram account is that browser (profile) logged in as? Is it the one asked for?
//   sync(account, { mode, ... }) read the Saved list and queue posts:
//       recent    the newest 48 (auto-sync)          newest N   the N most recently saved
//       oldest N  the N saved longest ago            all        everything
//       browse N  list only, for picking by hand     pick       queue the posts chosen in the picker
// Safety: every listing also reads which account the browser session belongs to. If it is not this account,
// nothing from that listing is kept, so one account's saves can never land in another account's library.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config, paths } from './config.mjs';
import * as store from './db.mjs';
import * as accounts from './accounts.mjs';

export const syncEvents = new EventEmitter();
const RECENT = 48; // auto-sync looks at this many of the newest saves
const MODES = ['recent', 'newest', 'oldest', 'all', 'browse', 'pick'];

const states = new Map(); // account id -> state of its latest sync
const blank = () => ({ running: false, mode: null, found: 0, added: 0, startedAt: null, finishedAt: null, error: null });
export function syncState(id = accounts.current()?.id) {
  const a = id && accounts.get(id);
  return { ...(states.get(id) || blank()), account: a?.id ?? null, lastSyncAt: a?.last_sync_at || null, user: a?.handle || '', browser: a?.browser || config.cookiesFromBrowser };
}
const emit = id => syncEvents.emit('sync', syncState(id));

// One line per item (a carousel has several), grouped by post. The post-level "count" is not reliable,
// so the media type comes from the items themselves.
const FIELDS = ['post_shortcode', 'num', 'extension', 'type', 'username', 'fullname!j', 'post_date', 'description!j', 'likes', 'display_url'];
const savedUrl = handle => `https://www.instagram.com/${handle}/saved/all-posts/`;
const browserName = b => ({ chrome: 'Chrome', brave: 'Brave', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', chromium: 'Chromium', opera: 'Opera', vivaldi: 'Vivaldi' }[b] || b);
const profileName = s => s.profileName || accounts.browserProfiles(s.browser).find(p => p.dir === s.profile)?.name || s.profile;
const where = s => `${browserName(s.browser)}${s.profile ? ` (profile "${profileName(s)}")` : ''}`;

function friendly(stderr, s) {
  const b = where(s);
  stderr = String(stderr).split('\n').filter(l => !/\[cookies\]\[info\]/.test(l)).join('\n');
  // A 401 is usually Instagram briefly refusing a burst of requests, not a real logout.
  if (/\b401\b/.test(stderr) && !/LoginRequired|login_required|checkpoint/i.test(stderr))
    return `Instagram didn't answer this time. This usually clears in a few minutes, so try again shortly. If it keeps happening, open instagram.com in ${b} and check you're still logged in.`;
  if (/403|login|LoginRequired|AuthorizationError|redirect|checkpoint/i.test(stderr))
    return `${b} isn't logged in to Instagram. Open instagram.com in ${b}, log in as @${s.handle}, then try again.`;
  if (/429|rate.?limit|Please wait/i.test(stderr)) return 'Instagram asked us to slow down. Try again in 15 minutes.';
  if (/cookies|keyring|decrypt|Keychain/i.test(stderr)) return `Could not read ${b}'s cookies. Allow access when macOS asks, or pick another browser.`;
  if (/NotFound|404|does not exist/i.test(stderr)) return `There is no Instagram account called @${s.handle}. Check the username.`;
  if (/ENOENT/.test(stderr)) return 'gallery-dl is not installed. Run npm run setup.';
  return (stderr.trim().split('\n').filter(l => /error/i.test(l)).pop() || stderr.trim().split('\n').pop() || 'gallery-dl failed').slice(0, 300);
}

// Run gallery-dl with the browser's Instagram cookies, and report which Instagram user id that session is.
// The exported cookie file is private to this user and deleted at once; only the user id is read from it.
function gallery(s, args, onLine) {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const tmp = join(config.dataDir, `.who-${randomBytes(6).toString('hex')}.txt`);
  return new Promise((resolve, reject) => {
    const p = spawn(config.gallerydl, ['--cookies-from-browser', accounts.cookieSpec(s, true), '--cookies-export', tmp, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', out = '', err = '';
    p.stdout.on('data', d => {
      if (!onLine) { out += d; return; }
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', e => { rmSync(tmp, { force: true }); reject(new Error(friendly(e.code === 'ENOENT' ? 'ENOENT' : e.message, s))); });
    p.on('close', code => {
      let viewer = null;
      try { viewer = (readFileSync(tmp, 'utf8').match(/\tds_user_id\t(\d+)/) || [])[1] || null; } catch {}
      rmSync(tmp, { force: true });
      if (buf && onLine) onLine(buf);
      resolve({ code, out, err, viewer });
    });
  });
}

// Is the browser (profile) logged in, and as which account? One request: the profile page of the handle asked for.
export async function check(s) {
  if (!accounts.HANDLE.test(s.handle || '')) return { ok: false, error: 'Enter the Instagram username, like yourname.' };
  let r;
  // The profile picture "post" carries the account's id and name; nothing is downloaded.
  try { r = await gallery(s, ['--no-download', '--print', 'prepare:{owner_id}\t{username}\t{fullname!j}', `https://www.instagram.com/${s.handle}/avatar/`]); }
  catch (e) { return { ok: false, error: e.message }; }
  let user = null;
  const [pk, username, fullname] = r.out.trim().split('\n')[0].split('\t');
  if (/^\d{1,20}$/.test(pk || '') && accounts.HANDLE.test(username || '')) { try { user = { pk, username, full_name: JSON.parse(fullname) }; } catch { user = { pk, username, full_name: '' }; } }
  if (!r.viewer) return { ok: false, loggedOut: true, error: `${where(s)} isn't logged in to Instagram. Open instagram.com in ${browserName(s.browser)}${s.profile ? ' with that profile' : ''}, log in as @${s.handle}, then check again.` };
  if (!user) return { ok: false, error: friendly(r.err || 'error', s) };
  const igId = String(user.pk || user.id);
  if (igId !== r.viewer)
    return { ok: false, wrongAccount: true, error: `${where(s)} is logged in to a different Instagram account, not @${user.username}. Log in there as @${user.username}, or choose the browser profile where @${user.username} is logged in.` };
  const existing = accounts.all().find(a => a.ig_id === igId || a.handle.toLowerCase() === user.username.toLowerCase());
  return { ok: true, handle: user.username, igId, fullName: user.full_name || '', existing: existing?.id ?? null };
}

// Stream the Saved list, newest first. Posts are held until the listing ends and the session is confirmed.
async function listSaved(a, limit, onCount) {
  const posts = [];
  let cur = null;
  const json = x => { try { return JSON.parse(x); } catch { return ''; } };
  const flush = () => { if (cur) { posts.push(cur); cur = null; onCount(posts.length); } };
  const r = await gallery(a, ['--sleep-request', '2-4', '--no-download', ...(limit ? ['--post-range', `1-${limit}`] : []),
    '--print', 'prepare:' + FIELDS.map(f => `{${f}}`).join('\t'), savedUrl(a.handle)], line => {
    const [id, , ext, type, username, fullname, date, desc, likes, display] = line.split('\t');
    if (!/^[A-Za-z0-9_-]{5,}$/.test(id || '')) return;
    if (cur && cur.id !== id) flush();
    if (!cur) cur = { id, items: 0, videos: 0, type, username: username === 'None' ? '' : username, fullname: json(fullname) || '',
      date: /^\d{4}-\d\d-\d\d/.test(date || '') ? date.slice(0, 10) : null, caption: json(desc) || '',
      likes: /^\d{1,12}$/.test((likes || '').trim()) ? Number(likes.trim()) : null,
      thumb: /^https:\/\/[\w.-]+\.(fbcdn\.net|cdninstagram\.com)\//.test(display || '') ? display.trim() : null };
    cur.items++;
    if (/^(mp4|mov|webm)$/i.test(ext)) cur.videos++;
  });
  flush();
  const hardError = /\[error\]/i.test(r.err) && !posts.length;
  if ((r.code !== 0 && !posts.length) || hardError) throw new Error(friendly(r.err, a));
  if (!r.viewer || r.viewer !== a.ig_id)
    throw new Error(`${where(a)} is now logged in to a different Instagram account, not @${a.handle}. Nothing was imported. Log in there as @${a.handle}, or change the browser profile for this account.`);
  return posts;
}

// Save the listing to the account's copy of its Saved list. sk orders saves: higher = saved more recently.
// New posts above the first one we already knew are newer than everything; new posts below are older.
export function remember(a, posts) {
  const known = new Map(store.db.prepare('SELECT code, sk FROM saved WHERE account = ?').all(a.id).map(r => [r.code, r.sk]));
  for (const r of store.db.prepare('SELECT COALESCE(code, id) code, prio FROM reels WHERE account = ?').all(a.id)) if (!known.has(r.code)) known.set(r.code, r.prio ?? 0);
  const vals = [...known.values()];
  const top = vals.length ? Math.max(...vals) : 0, bottom = vals.length ? Math.min(...vals) : 0;
  const sks = posts.map(p => known.get(p.id));
  const firstKnown = sks.findIndex(v => v !== undefined);
  const head = firstKnown < 0 ? posts.length : firstKnown;
  for (let i = 0; i < head; i++) sks[i] = top + (head - i);
  let prev = head; // index of the last known post
  for (let i = head; i < posts.length; i++) {
    if (known.has(posts[i].id)) { prev = i; continue; }
    const next = sks.findIndex((v, j) => j > i && v !== undefined && known.has(posts[j].id));
    sks[i] = next < 0 ? Math.min(bottom, sks[prev]) - (i - prev) : sks[prev] - ((sks[prev] - sks[next]) * (i - prev)) / (next - prev);
  }
  const up = store.db.prepare(`INSERT INTO saved (account, code, sk, url, caption, creator, handle, date, media, likes, thumb, listed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))
    ON CONFLICT(account, code) DO UPDATE SET caption = excluded.caption, creator = excluded.creator, handle = excluded.handle, date = excluded.date,
      media = excluded.media, likes = excluded.likes, thumb = excluded.thumb, listed_at = excluded.listed_at`);
  posts.forEach((p, i) => {
    p.sk = sks[i];
    // A single video goes to yt-dlp and is transcribed. Photos and carousels (several items) are read slide by slide.
    p.media = p.items === 1 && p.videos === 1 ? 'video' : 'images';
    p.url = `https://www.instagram.com/${p.type === 'reel' ? 'reel' : 'p'}/${p.id}/`;
    up.run(a.id, p.id, p.sk, p.url, p.caption, p.fullname || p.username, p.username, p.date, p.media, p.likes, p.thumb ?? null);
    if (p.likes != null) store.setLikes(a.id, p.id, p.likes);
  });
}

function enqueue(a, rows) {
  const added = [];
  for (const s of rows) {
    if (store.insertSaved({ account: a.id, code: s.code, url: s.url, caption: s.caption, creator: s.creator, handle: s.handle,
      upload_date: s.date, media: s.media, likes: s.likes, prio: s.sk })) added.push(store.findCode(a.id, s.code).id);
  }
  return added;
}
const catalogRow = p => ({ code: p.id, url: p.url, caption: p.caption, creator: p.fullname || p.username, handle: p.username, date: p.date, media: p.media, likes: p.likes, sk: p.sk });

export async function sync(accountId, { mode = 'recent', limit = 0, codes = [] } = {}) {
  const a = accounts.get(accountId);
  if (!a) throw Object.assign(new Error('Connect an Instagram account first.'), { code: 400 });
  if (!MODES.includes(mode)) throw Object.assign(new Error('Unknown import choice.'), { code: 400 });
  limit = Math.floor(Number(limit) || 0);
  if (['newest', 'oldest'].includes(mode) && !(limit >= 1 && limit <= 5000)) throw Object.assign(new Error('Choose a number from 1 to 5000.'), { code: 400 });
  if (mode === 'pick') {
    const list = (Array.isArray(codes) ? codes : []).filter(c => /^[A-Za-z0-9_-]{5,40}$/.test(c)).slice(0, 5000);
    if (!list.length) throw Object.assign(new Error('Pick at least one post.'), { code: 400 });
    const rows = store.db.prepare(`SELECT * FROM saved WHERE account = ? AND code IN (${list.map(() => '?').join(',')})`).all(a.id, ...list);
    const added = enqueue(a, rows);
    added.forEach(id => syncEvents.emit('added', id));
    return { ...syncState(a.id), added: added.length, picked: rows.length };
  }
  if (states.get(a.id)?.running) return syncState(a.id);
  const label = { recent: 'newest saves', newest: `newest ${limit}`, oldest: `oldest ${limit}`, all: 'everything', browse: 'saved list' }[mode];
  const s = { ...blank(), running: true, mode: label, kind: mode, startedAt: new Date().toISOString() };
  states.set(a.id, s);
  emit(a.id);
  (async () => {
    let lastEmit = 0;
    try {
      let acct = a;
      if (!acct.ig_id) { // libraries from before accounts were checked: learn the id once
        const c = await check(acct);
        if (!c.ok) throw new Error(c.error);
        if (c.handle.toLowerCase() !== acct.handle.toLowerCase()) throw new Error(`That browser is logged in as @${c.handle}, not @${acct.handle}.`);
        acct = accounts.update(a.id, { ig_id: c.igId, full_name: c.fullName });
      }
      const listLimit = mode === 'recent' ? RECENT : mode === 'newest' ? limit : mode === 'browse' ? Math.min(Math.max(limit, 1), 5000) : 0;
      const posts = await listSaved(acct, listLimit, n => { s.found = n; if (Date.now() - lastEmit > 700) { lastEmit = Date.now(); emit(a.id); } });
      remember(acct, posts);
      let pick = [];
      if (mode === 'recent' || mode === 'newest' || mode === 'all') pick = posts.map(catalogRow);
      if (mode === 'oldest') pick = store.db.prepare('SELECT * FROM saved WHERE account = ? ORDER BY sk ASC LIMIT ?').all(a.id, limit);
      const added = enqueue(acct, pick);
      s.added = added.length;
      added.forEach(id => syncEvents.emit('added', id));
      accounts.update(a.id, { last_sync_at: new Date().toISOString() });
    } catch (e) {
      s.error = e.message;
    } finally {
      Object.assign(s, { running: false, finishedAt: new Date().toISOString() });
      emit(a.id);
    }
  })();
  return syncState(a.id);
}

// The account's copy of its Saved list, newest first, with where each post is in the library.
export function catalog(accountId) {
  const rows = store.db.prepare(`SELECT s.code, s.url, s.caption, s.creator, s.handle, s.date, s.media, s.likes, s.thumb IS NOT NULL has_thumb, s.listed_at,
      r.id reel, r.status, r.title FROM saved s LEFT JOIN reels r ON r.account = s.account AND COALESCE(r.code, r.id) = s.code
    WHERE s.account = ? ORDER BY s.sk DESC`).all(accountId);
  return rows.map(r => ({ ...r, caption: (r.caption || '').slice(0, 400), has_thumb: !!r.has_thumb }));
}

// Covers for the picker: fetched once from Instagram's image CDN (no cookies), one at a time, kept small and local.
let thumbChain = Promise.resolve();
export const thumbFile = (accountId, code) => join(paths.thumbs, String(accountId), `${code}.jpg`);
export function thumb(accountId, code) {
  const file = thumbFile(accountId, code);
  if (existsSync(file)) return Promise.resolve(file);
  const row = store.db.prepare('SELECT thumb FROM saved WHERE account = ? AND code = ?').get(accountId, code);
  if (!row?.thumb) return Promise.resolve(null);
  const job = thumbChain.then(async () => {
    if (existsSync(file)) return file;
    const res = await fetch(row.thumb, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!res.ok || !/^image\/(jpeg|webp|png)/.test(res.headers.get('content-type') || '')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 1_500_000) return null;
    mkdirSync(join(paths.thumbs, String(accountId)), { recursive: true, mode: 0o700 });
    writeFileSync(file, buf, { mode: 0o600 });
    return file;
  }).catch(() => null);
  thumbChain = job.then(() => new Promise(r => setTimeout(r, 120)));
  return job;
}

// Auto-sync: while the app runs, each running account looks for new saves every autoSyncHours.
export function startAutoSync() {
  setInterval(() => {
    if (!config.autoSyncHours) return;
    for (const a of accounts.all()) {
      if (a.status !== 'running' || !a.ig_id || states.get(a.id)?.running) continue;
      const last = Date.parse(a.last_sync_at || 0) || 0;
      if (Date.now() - last >= config.autoSyncHours * 3600e3) sync(a.id).catch(() => {});
    }
  }, 10 * 60 * 1000).unref();
}
