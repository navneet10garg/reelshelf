// X (Twitter): bookmarks and chosen Lists, read with gallery-dl through the X login already in the browser.
// Same rules as Instagram: no password, no X API keys, one listing at a time with pauses, and every listing checks
// the browser is logged in as this account (the twid cookie holds the logged-in user's id).
//   check(spec)      is the browser logged in to X as @handle?
//   list(account)    the account's bookmarks and chosen Lists, newest first, as saved-list rows
import * as accounts from './accounts.mjs';
import { runGallery, where, browserName } from './gallery.mjs';

export const LIST_URL = /^https:\/\/(?:x|twitter)\.com\/i\/lists\/(\d{1,25})\/?$/;
// What an X account reads: its bookmarks, plus any Lists the owner added (by their x.com/i/lists/… address).
export const sourcesOf = a => (Array.isArray(a.sources) && a.sources.length ? a.sources : ['bookmarks']);
const sourceUrl = src => (src === 'bookmarks' ? 'https://x.com/i/bookmarks' : `https://x.com/i/lists/${String(src).replace(/^list:/, '')}`);
export function normalizeSources(list) {
  const out = new Set();
  for (const s of Array.isArray(list) ? list : []) {
    const v = String(s).trim();
    if (v === 'bookmarks') out.add('bookmarks');
    else if (/^list:\d{1,25}$/.test(v)) out.add(v);
    else if (LIST_URL.test(v)) out.add(`list:${v.match(LIST_URL)[1]}`);
    else throw Object.assign(new Error('Add a List by its address, like https://x.com/i/lists/123456.'), { code: 400 });
  }
  if (!out.size) out.add('bookmarks');
  return [...out].slice(0, 10);
}

const g = (s, args, onLine) => runGallery({ ...s, platform: 'x' }, args, onLine, { describe: friendly });
function friendly(stderr, s) {
  const b = where(s);
  stderr = String(stderr).split('\n').filter(l => !/\[cookies\]\[info\]|\[twitter\]\[info\]/.test(l)).join('\n');
  if (/ENOENT/.test(stderr)) return 'gallery-dl is not installed. Run npm run setup.';
  if (/429|rate.?limit/i.test(stderr)) return 'X asked us to slow down. Try again in 15 minutes.';
  if (/cookies|keyring|decrypt|Keychain/i.test(stderr)) return `Could not read ${b}'s cookies. ${process.platform === 'darwin' ? 'Allow access when macOS asks, or pick another browser.' : process.platform === 'win32' ? 'Close the browser and try again, or use Firefox.' : 'Pick another browser.'}`;
  if (/401|403|login|authenticat/i.test(stderr)) return `${b} isn't logged in to X. Open x.com in ${b}, log in as @${s.handle}, then try again.`;
  if (/NotFound|404|does not exist|User .* not found/i.test(stderr)) return `There is no X account called @${s.handle}. Check the username.`;
  return (stderr.trim().split('\n').filter(l => /error/i.test(l)).pop() || 'Could not read X just now.').slice(0, 300);
}

// One request: the profile of the handle asked for, compared with whoever the browser session belongs to.
export async function check(s) {
  const handle = String(s.handle || '').replace(/^@/, '');
  if (!accounts.HANDLES.x.test(handle)) return { ok: false, error: 'Enter the X username, like yourname (without @).' };
  let r;
  try { r = await g({ ...s, handle }, ['--no-download', '--print', 'post:{id}\t{name}\t{nick!j}', `https://x.com/${handle}/info`]); }
  catch (e) { return { ok: false, error: e.message }; }
  const [id, name, nick] = (r.out.trim().split('\n').find(l => /^\d+\t/.test(l)) || '').split('\t');
  if (!r.viewer) return { ok: false, loggedOut: true, error: `${where(s)} isn't logged in to X. Open x.com in ${browserName(s.browser)}${s.profile ? ' with that profile' : ''}, log in as @${handle}, then check again.` };
  if (!id) return { ok: false, error: friendly(r.err || 'error', { ...s, handle }) };
  let fullName = ''; try { fullName = JSON.parse(nick || '""'); } catch {}
  if (id !== r.viewer)
    return { ok: false, wrongAccount: true, error: `${where(s)} is logged in to a different X account, not @${name}. Log in there as @${name}, or choose the browser profile where @${name} is logged in.` };
  const existing = accounts.all().find(a => a.platform === 'x' && (a.ig_id === id || a.handle.toLowerCase() === name.toLowerCase()));
  return { ok: true, handle: name, igId: id, fullName, existing: existing?.id ?? null };
}

// Parse the lines gallery-dl prints: "P" once per post (with its text), "F" once per media file.
export function parseLines(lines) {
  const posts = new Map();
  const json = x => { try { return JSON.parse(x); } catch { return ''; } };
  for (const line of lines) {
    const f = line.split('\t');
    if (f[0] === 'P' && /^\d{5,25}$/.test(f[1] || '')) {
      if (posts.has(f[1])) continue;
      const [, id, count, nick, name, date, likes, content] = f;
      posts.set(id, { id: `x-${id}`, tweet: id, items: Number(count) || 0, videos: 0, username: accounts.HANDLES.x.test(nick || '') ? nick : '',
        fullname: json(name) || '', date: /^\d{4}-\d\d-\d\d/.test(date || '') ? date.slice(0, 10) : null, caption: String(json(content) || '').replace(/^RT @\w{1,15}: /, ''),
        likes: /^\d{1,12}$/.test(likes || '') ? Number(likes) : null, thumb: null });
    } else if (f[0] === 'F' && posts.has(f[1])) {
      if (/^(mp4|mov|webm|m3u8)$/i.test(f[2] || '')) posts.get(f[1]).videos++;
    }
  }
  return [...posts.values()].map(p => ({
    ...p,
    url: `https://x.com/${p.username || 'i'}/status/${p.tweet}`,
    // A single video is transcribed; photos are read as slides; a post with no media is read as text.
    media: p.videos ? 'video' : p.items ? 'images' : 'text',
  }));
}

// Bookmarks first, then each List, newest first within each; a post in two places is listed once.
export async function list(a, limit, onCount) {
  const lines = [];
  let seen = 0;
  for (const src of sourcesOf(a)) {
    const r = await g(a, ['--sleep-request', '2-4', '--no-download', '-o', 'text-tweets=true', '-o', 'retweets=original', '-o', 'replies=self',
      ...(limit ? ['--post-range', `1-${limit}`] : []),
      '--print', 'post:P\t{tweet_id}\t{count}\t{author[name]}\t{author[nick]!j}\t{date:%Y-%m-%d}\t{favorite_count}\t{content!j}',
      '--print', 'prepare:F\t{tweet_id}\t{extension}', sourceUrl(src)], line => { lines.push(line); if (line.startsWith('P\t')) onCount(++seen); });
    if (r.code !== 0 && !lines.length) throw new Error(friendly(r.err, a));
    // gallery-dl skips the cookie export when a timeline is empty: ask X who is logged in with a one-row profile read.
    const viewer = r.viewer || (await g(a, ['--no-download', '--post-range', '1-1', '--print', 'post:{id}', `https://x.com/${a.handle}/info`])).viewer;
    if (!viewer || viewer !== a.ig_id)
      throw new Error(`${where(a)} is now logged in to a different X account, not @${a.handle}. Nothing was imported. Log in there as @${a.handle}, or change the browser profile for this account.`);
  }
  return parseLines(lines);
}

