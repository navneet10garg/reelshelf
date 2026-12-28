// Reddit: saved posts, read with gallery-dl through the Reddit login already in the browser, like Instagram and X.
// No Reddit API (closed to new apps), no password, one page at a time with pauses. A Saved list is private to its
// owner, so Reddit only shows it to a browser logged in as that user: that is the identity check.
// Reddit's "blocked by network security" page is a bot check: Unsavely stops there and never tries to get past it.
//   check(spec)     is the browser logged in to Reddit as u/handle (can it see that user's saved list)?
//   list(account)   the saved posts, newest first, with title, body and link, as saved-list rows
import * as accounts from './accounts.mjs';
import * as store from './db.mjs';
import { runGallery, where, browserName } from './gallery.mjs';

const savedUrl = h => `https://www.reddit.com/user/${h}/saved/`;
const BLOCKED = /blocked by network security|whoa there, pardner/i;
const g = (s, args, onLine) => runGallery({ ...s, platform: 'reddit' }, args, onLine, { describe: friendly });

function friendly(stderr, s) {
  const b = where(s);
  stderr = String(stderr).split('\n').filter(l => !/\[cookies\]\[info\]|\[reddit\]\[info\]/.test(l)).join('\n');
  if (/ENOENT/.test(stderr)) return 'gallery-dl is not installed. Run npm run setup.';
  if (BLOCKED.test(stderr)) return "Reddit blocked this request with its bot check, so Unsavely stopped. It won't try to get around it. Try again later, or keep using your other libraries.";
  if (/429|rate.?limit|too many/i.test(stderr)) return 'Reddit asked us to slow down. Try again in 15 minutes.';
  if (/cookies|keyring|decrypt|Keychain/i.test(stderr)) return `Could not read ${b}'s cookies. ${process.platform === 'darwin' ? 'Allow access when macOS asks, or pick another browser.' : process.platform === 'win32' ? 'Close the browser and try again, or use Firefox.' : 'Pick another browser.'}`;
  if (/403|forbidden|401|private/i.test(stderr)) return `${b} isn't logged in to Reddit as u/${s.handle}. Open reddit.com in ${b}, log in as u/${s.handle}, then try again.`;
  if (/404|not found|does not exist/i.test(stderr)) return `There is no Reddit account called u/${s.handle}. Check the username.`;
  return (stderr.trim().split('\n').filter(l => /error/i.test(l)).pop() || 'Could not read Reddit just now.').slice(0, 300);
}

const PRINT = 'post:P\t{id}\t{subreddit}\t{author}\t{date:%Y-%m-%d}\t{score}\t{title!j}\t{selftext!j}\t{url!j}\t{permalink}';
const ARGS = ['--no-download', '-o', 'comments=0', '-o', 'api=rest'];

// One saved-list row per saved post: rd-<id>. The caption holds everything the note is written from.
export function parseLines(lines) {
  const out = [], seen = new Set();
  const json = x => { try { return JSON.parse(x); } catch { return ''; } };
  for (const line of lines) {
    const [tag, id, sub, author, date, score, title, body, url, permalink] = line.split('\t');
    if (tag !== 'P' || !/^[a-z0-9]{3,12}$/i.test(id || '') || seen.has(id)) continue;
    seen.add(id);
    const link = json(url), text = json(body), t = json(title);
    const outbound = link && !/^https?:\/\/(www\.|old\.)?reddit\.com\/r\//.test(link) ? `\n\nLink: ${link}` : '';
    out.push({ id: `rd-${id.toLowerCase()}`, items: 0, videos: 0, username: sub || '', fullname: sub ? `r/${sub}` : 'Reddit',
      date: /^\d{4}-\d\d-\d\d/.test(date || '') ? date.slice(0, 10) : null, likes: /^-?\d{1,9}$/.test(score || '') ? Number(score) : null, thumb: null, media: 'text',
      url: /^\/r\//.test(permalink || '') ? `https://www.reddit.com${permalink}` : `https://www.reddit.com/comments/${id}/`,
      caption: `${t || '(no title)'}\n\nr/${sub}${author && author !== '[deleted]' ? ` · u/${author}` : ''}${text ? `\n\n${text}` : ''}${outbound}`.slice(0, 20000) });
  }
  return out;
}

export async function check(s) {
  const handle = String(s.handle || '').replace(/^\/?u\//, '').trim();
  if (!accounts.HANDLES.reddit.test(handle)) return { ok: false, error: 'Enter your Reddit username, like yourname (without u/).' };
  let r;
  try { r = await g({ ...s, handle }, [...ARGS, '--post-range', '1-1', '--print', PRINT, savedUrl(handle)]); }
  catch (e) { return { ok: false, error: e.message }; }
  if (BLOCKED.test(r.err)) return { ok: false, blocked: true, error: friendly(r.err, { ...s, handle }) };
  if (!r.viewer) return { ok: false, loggedOut: true, error: `${where(s)} isn't logged in to Reddit. Open reddit.com in ${browserName(s.browser)}${s.profile ? ' with that profile' : ''}, log in as u/${handle}, then check again.` };
  if (/\[error\]/i.test(r.err)) return { ok: false, wrongAccount: /403|forbidden/i.test(r.err), error: friendly(r.err, { ...s, handle }) };
  const existing = accounts.all().find(a => a.platform === 'reddit' && a.handle.toLowerCase() === handle.toLowerCase());
  return { ok: true, handle, igId: handle.toLowerCase(), fullName: '', existing: existing?.id ?? null };
}

export async function list(a, limit, onCount) {
  const lines = []; let n = 0;
  const r = await g(a, ['--sleep-request', '2-4', ...ARGS, ...(limit ? ['--post-range', `1-${limit}`] : []), '--print', PRINT, savedUrl(a.handle)],
    line => { lines.push(line); if (line.startsWith('P\t')) onCount(++n); });
  if (BLOCKED.test(r.err)) throw new Error(friendly(r.err, a));
  if (!r.viewer) throw new Error(`${where(a)} is no longer logged in to Reddit. Log in there as u/${a.handle}, then try again. Nothing was imported.`);
  if (/\[error\]/i.test(r.err) && !lines.length) throw new Error(friendly(r.err, a));
  return parseLines(lines);
}

// The note is written from the listing's copy: title, subreddit, body and outbound link. Nothing else is fetched.
export function content(reel) {
  const row = store.db.prepare('SELECT caption FROM saved WHERE account = ? AND code = ?').get(reel.account, reel.code || reel.id);
  return row?.caption || reel.caption || '';
}
