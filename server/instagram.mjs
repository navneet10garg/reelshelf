// Reads your Instagram Saved list with gallery-dl, using the Instagram session already in your browser on
// this machine. ReelShelf never sees or stores your Instagram password.
//   check()          is the browser logged in, and can we see the Saved list?
//   sync({ full })   add saved posts to the queue: all of them, or only the newest (auto-sync)
// Each post arrives with its caption, so off-topic posts are skipped before anything is downloaded.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { config } from './config.mjs';
import * as store from './db.mjs';
import { getState, setState } from './settings.mjs';

export const syncEvents = new EventEmitter();
const RECENT = 48; // auto-sync looks at this many of the newest saves

const state = { running: false, mode: null, found: 0, added: 0, startedAt: null, finishedAt: null, error: null };
export const syncState = () => ({ ...state, lastSyncAt: getState('lastSyncAt') || null, user: config.instagramUser, browser: config.cookiesFromBrowser });
const emit = () => syncEvents.emit('sync', syncState());

// One line per item (a carousel has several), grouped by post. The post-level "count" is not reliable,
// so the media type comes from the items themselves.
const FIELDS = ['post_shortcode', 'num', 'extension', 'type', 'username', 'fullname!j', 'post_date', 'description!j'];
const savedUrl = () => `https://www.instagram.com/${config.instagramUser}/saved/all-posts/`;

function friendly(stderr) {
  if (/401|403|login|LoginRequired|AuthorizationError|redirect/i.test(stderr))
    return `Instagram did not accept the session in ${config.cookiesFromBrowser}. Open instagram.com in ${config.cookiesFromBrowser}, log in, then try again.`;
  if (/429|rate.?limit|Please wait/i.test(stderr)) return 'Instagram asked us to slow down. Try again in 15 minutes.';
  if (/cookies|keyring|decrypt|Keychain/i.test(stderr)) return `Could not read ${config.cookiesFromBrowser}'s cookies. Allow access when macOS asks, or pick another browser.`;
  if (/NotFound|404/i.test(stderr)) return `No Saved list found for @${config.instagramUser}. Check the username.`;
  if (/ENOENT/.test(stderr)) return 'gallery-dl is not installed. Run npm run setup.';
  return (stderr.trim().split('\n').filter(l => /error/i.test(l)).pop() || stderr.trim().split('\n').pop() || 'gallery-dl failed').slice(0, 300);
}

// Stream the Saved list, one line per post, newest first.
function listSaved({ limit, onPost }) {
  return new Promise((resolve, reject) => {
    const args = ['--cookies-from-browser', config.cookiesFromBrowser, '--sleep-request', '2-4', '--no-download',
      ...(limit ? ['--post-range', `1-${limit}`] : []),
      '--print', 'prepare:' + FIELDS.map(f => `{${f}}`).join('\t'), savedUrl()];
    const p = spawn(config.gallerydl, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', err = '', n = 0, cur = null;
    const json = x => { try { return JSON.parse(x); } catch { return ''; } };
    const flush = () => { if (cur) { n++; onPost(cur); cur = null; } };
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        const [id, , ext, type, username, fullname, date, desc] = line.split('\t');
        if (!/^[A-Za-z0-9_-]{5,}$/.test(id || '')) continue;
        if (cur && cur.id !== id) flush();
        if (!cur) cur = { id, items: 0, videos: 0, type, username: username === 'None' ? '' : username, fullname: json(fullname) || '',
          date: /^\d{4}-\d\d-\d\d/.test(date || '') ? date.slice(0, 10) : null, caption: json(desc) || '' };
        cur.items++;
        if (/^(mp4|mov|webm)$/i.test(ext)) cur.videos++;
      }
    });
    p.on('close', flush);
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', e => reject(new Error(friendly(e.code === 'ENOENT' ? 'ENOENT' : e.message))));
    p.on('close', code => {
      const hardError = /\[error\]/i.test(err) && !n;
      if ((code !== 0 && !n) || hardError) reject(new Error(friendly(err)));
      else resolve(n);
    });
  });
}

function addPost(p) {
  // A single video goes to yt-dlp and is transcribed. Photos and carousels (several items) are read slide by slide.
  const media = p.items === 1 && p.videos === 1 ? 'video' : 'images';
  return store.insertSaved({
    id: p.id, url: `https://www.instagram.com/${p.type === 'reel' ? 'reel' : 'p'}/${p.id}/`,
    caption: p.caption, creator: p.fullname || p.username, handle: p.username, upload_date: p.date, media,
  });
}

export async function check() {
  if (!config.instagramUser) return { ok: false, error: 'Enter your Instagram username first.' };
  const sample = [];
  try {
    await listSaved({ limit: 1, onPost: p => sample.push(p) });
  } catch (e) { return { ok: false, error: e.message }; }
  if (!sample.length) return { ok: false, error: `Logged in, but no saved posts were visible for @${config.instagramUser}. Is that your username?` };
  return { ok: true, user: config.instagramUser, latest: { by: sample[0].username, caption: sample[0].caption.slice(0, 120) } };
}

export async function sync({ full = false } = {}) {
  if (state.running) return syncState();
  if (!config.instagramUser) throw Object.assign(new Error('Connect Instagram first.'), { code: 400 });
  Object.assign(state, { running: true, mode: full ? 'full' : 'recent', found: 0, added: 0, startedAt: new Date().toISOString(), finishedAt: null, error: null });
  emit();
  (async () => {
    let lastEmit = 0;
    try {
      await listSaved({
        limit: full ? 0 : RECENT,
        onPost: p => {
          state.found++;
          if (addPost(p)) { state.added++; syncEvents.emit('added', p.id); }
          if (Date.now() - lastEmit > 700) { lastEmit = Date.now(); emit(); }
        },
      });
      setState('lastSyncAt', new Date().toISOString());
    } catch (e) {
      state.error = e.message;
    } finally {
      Object.assign(state, { running: false, finishedAt: new Date().toISOString() });
      emit();
    }
  })();
  return syncState();
}

// Auto-sync: while the app runs, look for new saves every autoSyncHours.
export function startAutoSync() {
  setInterval(() => {
    if (!config.autoSyncHours || !config.instagramUser || state.running) return;
    const last = Date.parse(getState('lastSyncAt') || 0) || 0;
    if (Date.now() - last >= config.autoSyncHours * 3600e3) sync().catch(() => {});
  }, 10 * 60 * 1000).unref();
}
