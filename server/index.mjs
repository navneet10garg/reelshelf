// Unsavely server: web UI, JSON API, live progress (SSE) and the background worker.
// No dependencies beyond Node.js 22.13+. Binds to 127.0.0.1 unless HOST is set.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, rmSync, readFileSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { spawnBin } from './bin.mjs';
import { timingSafeEqual } from 'node:crypto';
import { config, paths, ROOT } from './config.mjs';
import * as store from './db.mjs';
import { events, start, queueState, setPaused, retryAi, retryInstagram, reshelfSoon } from './queue.mjs';
import * as collections from './collections.mjs';
import { parseReelUrl } from './text.mjs';
import { save as saveSettings, publicSettings, getState, setState } from './settings.mjs';
import { normalizeInterests } from './interests.mjs';
import { previewTopics } from './preview.mjs';
import { fillSite, REPO } from './repo.mjs';
import * as instagram from './instagram.mjs';
import * as xsrc from './x.mjs';
import { runDigest } from './digest-run.mjs';
import { channels } from './deliver.mjs';
import { localDate, isDue } from './digest.mjs';
import { taste, backlog, fallbackPersona, writePersona, safeNotes } from './profile.mjs';
import { ask, apiState } from './llm.mjs';
import * as accounts from './accounts.mjs';

accounts.migrate();
const cur = () => accounts.current();
const settingsOut = () => { const s = publicSettings(); const a = cur(); if (a) s.interests = [...accounts.interestsOf(a.id)]; return s; };
// One line per account for the switcher, the accounts page and the cross-account report.
function overview() {
  const byAcct = store.countsByAccount();
  const list = accounts.all().map(a => {
    const rows = store.list(a.id), t = taste(rows), saved = getState(`persona:${a.id}`);
    return { id: a.id, platform: a.platform, sources: a.sources || null, handle: a.handle, fullName: a.full_name || '', status: a.status, browser: a.browser, profile: a.profile || null,
      verified: !!a.ig_id, lastSyncAt: a.last_sync_at, createdAt: a.created_at, counts: byAcct[a.id] || store.counts(a.id),
      sync: instagram.syncState(a.id), interests: accounts.interestsOf(a.id), persona: (saved?.enabled ? saved : fallbackPersona(t)).title || '',
      taste: { notes: t.notes, kinds: t.kinds.slice(0, 6), creators: t.creators.slice(0, 5), fields: t.fields.slice(0, 5), links: t.links },
      savedListed: store.db.prepare('SELECT COUNT(*) n FROM saved WHERE account = ?').get(a.id).n };
  });
  // Across accounts: creators and posts that more than one of your accounts saved.
  const shared = (sql) => store.db.prepare(sql).all().map(r => ({ ...r, accounts: String(r.accounts).split(',').map(Number) }));
  return {
    current: cur()?.id ?? null, accounts: list,
    sharedCreators: shared(`SELECT handle, MAX(creator) creator, COUNT(DISTINCT account) n, GROUP_CONCAT(DISTINCT account) accounts FROM reels
      WHERE status = 'done' AND handle IS NOT NULL GROUP BY lower(handle) HAVING n > 1 ORDER BY n DESC, COUNT(*) DESC LIMIT 12`),
    sharedPosts: shared(`SELECT COALESCE(code, id) code, MAX(title) title, MAX(creator) creator, COUNT(DISTINCT account) n, GROUP_CONCAT(DISTINCT account) accounts FROM reels
      GROUP BY COALESCE(code, id) HAVING n > 1 ORDER BY n DESC LIMIT 12`),
  };
}
const browserSpec = b => {
  const spec = { platform: accounts.PLATFORMS.includes(b.platform) ? b.platform : 'instagram', handle: String(b.handle ?? b.instagramUser ?? '').trim().replace(/^@/, '').replace(/^\/?u\//, ''),
    browser: String(b.browser ?? b.cookiesFromBrowser ?? 'chrome'), profile: b.profile ? String(b.profile) : null };
  if (!publicSettings().browsers.includes(spec.browser)) throw Object.assign(new Error('Pick a browser from the list.'), { code: 400 });
  if (spec.profile && !accounts.PROFILE_DIR.test(spec.profile)) throw Object.assign(new Error('That browser profile name looks wrong.'), { code: 400 });
  spec.profileName = spec.profile && accounts.browserProfiles(spec.browser).find(p => p.dir === spec.profile)?.name;
  return spec;
};

const WEB = join(ROOT, 'web');
const SITE = join(ROOT, 'site'); // the public website, also shown as the app's welcome page before setup
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];
if (!LOOPBACK.includes(config.host) && !config.accessToken) {
  console.error('Refusing to listen on a network address without ACCESS_TOKEN. Set ACCESS_TOKEN in .env, or keep HOST=127.0.0.1.');
  process.exit(1);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.json': 'application/json' };
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const send = (res, code, body, headers = {}) => {
  const json = typeof body !== 'string';
  res.writeHead(code, { ...SECURITY_HEADERS, 'content-type': json ? 'application/json' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(json ? JSON.stringify(body) : body);
};

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 2_000_000) throw Object.assign(new Error('body too large'), { code: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('invalid JSON'), { code: 400 }); }
}

function cookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}
const tokenOk = t => {
  if (!config.accessToken) return true;
  const a = Buffer.from(String(t)), b = Buffer.from(config.accessToken);
  return a.length === b.length && timingSafeEqual(a, b);
};
const authed = req => tokenOk(cookie(req, 'rs_token') || (req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
// Which names this server answers to. Without ACCESS_TOKEN it only listens on this computer, so only loopback
// names are accepted. That blocks DNS rebinding: a hostile site pointing its own name at 127.0.0.1, which
// would make its requests look same-origin. ALLOWED_HOSTS (comma-separated) adds names, e.g. a Tailscale name.
const EXTRA_HOSTS = String(process.env.ALLOWED_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
export const hostOk = (host, { token = !!config.accessToken } = {}) => {
  if (token) return true; // every request already needs the token cookie, which a foreign site never has
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return LOOPBACK.includes(name) || name.endsWith('.localhost') || EXTRA_HOSTS.includes(name);
};
// Writes must come from this app's own pages: an Origin on an accepted name that matches the Host, and not a
// request the browser itself labels cross-site.
export const sameOrigin = req => {
  const origin = req.headers.origin;
  if (!origin || !hostOk(req.headers.host)) return false;
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return false;
  try { const o = new URL(origin); return /^https?:$/.test(o.protocol) && o.host === req.headers.host; } catch { return false; }
};

function serveFile(req, res, file, cache = 'no-cache') {
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, 'not found');
  const size = statSync(file).size;
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const range = req.headers.range && req.headers.range.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? +range[1] : Math.max(0, size - +range[2]);
    const end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
    if (start >= size || start > end) return send(res, 416, 'bad range', { 'content-range': `bytes */${size}` });
    res.writeHead(206, { ...SECURITY_HEADERS, 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1, 'cache-control': cache });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size, 'cache-control': cache });
  createReadStream(file).pipe(res);
}

const which = (cmd, args = ['--version']) => new Promise(res => {
  const p = spawnBin(cmd, args, { stdio: 'ignore' });
  p.on('error', () => res(false)); p.on('close', () => res(true));
});
// Claude mode: installed AND signed in. `claude auth status` answers in a fraction of a second without spending
// any plan usage. Only the yes/no leaves this function: never the account email or organisation.
const claudeState = () => new Promise(res => {
  let out = '';
  const p = spawnBin(config.claude, ['auth', 'status'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const t = setTimeout(() => p.kill(), 8000);
  p.stdout.on('data', d => { out += d; });
  p.on('error', () => { clearTimeout(t); res({ installed: false, signedIn: false, error: 'Claude Code is not installed on this computer.' }); });
  p.on('close', code => {
    clearTimeout(t);
    let s = null; try { s = JSON.parse(out); } catch {}
    if (s && typeof s.loggedIn === 'boolean') {
      const signedIn = s.loggedIn || !!process.env.ANTHROPIC_API_KEY;
      return res({ installed: true, signedIn, error: signedIn ? null : `Claude Code is installed but not signed in. Run claude in ${process.platform === 'win32' ? 'PowerShell' : 'Terminal'} once and sign in.` });
    }
    // An older Claude Code without "auth status": it is installed, but sign-in can't be confirmed here.
    res({ installed: true, signedIn: code === 0 ? null : false, error: null });
  });
});
// Free mode: is Ollama running, and is the chosen model downloaded?
async function ollamaState() {
  try {
    const res = await fetch(`${config.ollamaUrl.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return { up: false, model: false, models: [] };
    const names = ((await res.json()).models || []).map(m => m.name);
    const want = config.localModel;
    return { up: true, model: names.some(n => n === want || n === `${want}:latest`), models: names.map(n => n.replace(/:latest$/, '')) };
  } catch { return { up: false, model: false, models: [] }; }
}
async function doctor() {
  const mode = config.llm;
  const [ytdlp, gallerydl, ffmpeg, whisper, python, ai] = await Promise.all([
    which(config.ytdlp), which(config.gallerydl, ['--version']), which('ffmpeg', ['-version']), which('whisper-cli', ['--help']),
    which(config.python, ['-c', 'import PIL']), mode === 'local' ? ollamaState() : mode === 'api' ? apiState() : claudeState(),
  ]);
  const engine = mode === 'local' ? { Ollama: ai.up, 'local model': ai.model } : mode === 'api' ? { 'model server': ai.up, 'chosen model': ai.model } : { 'Claude Code CLI': ai.installed, 'Claude signed in': ai.signedIn !== false };
  return {
    tools: { 'yt-dlp': ytdlp, 'gallery-dl (carousels)': gallerydl, ffmpeg, 'whisper.cpp': whisper, 'whisper model': existsSync(join(config.modelsDir, 'ggml-large-v3-turbo.bin')),
      'python (frames)': python, ...engine },
    engine: { mode, ready: mode === 'claude' ? !!(ai.installed && ai.signedIn !== false) : !!(ai.up && ai.model), signedIn: mode === 'claude' ? ai.signedIn : undefined, installed: mode === 'claude' ? ai.installed : undefined, models: ai.models || [], error: ai.error || null },
    settings: { maxAgeDays: config.maxAgeDays, cookies: config.cookiesFromBrowser || null, pauseSeconds: config.pauseSeconds,
      triageModel: config.triageModel, entryModel: config.entryModel, llm: config.llm, localModel: config.localModel, apiModel: config.apiModel },
  };
}

let personaBusy = false;
function refreshPersona(rows, key) {
  personaBusy = true;
  writePersona(rows, ask).then(p => { setState(key, { ...p, enabled: true }); })
    .catch(() => {}).finally(() => { personaBusy = false; events.emit('profile', {}); });
}
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  // The example library is for looking around: nothing in it may reach Instagram, an AI or the settings file.
  if (config.demo && req.method !== 'GET' && !(parts[1] === 'reels' && parts[3] === 'open'))
    return send(res, 403, { error: 'This is the example library, so it can\'t read new saves. Install Unsavely to build your own.' });
  const method = req.method;
  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) return send(res, 403, { error: 'cross-origin request blocked' });

  if (parts[1] === 'profile') {
    const a = cur(), rows = store.list(a?.id), key = `persona:${a?.id}`;
    if (parts.length === 2 && method === 'GET') {
      const t = taste(rows), saved = getState(key);
      // Once the owner has asked for an AI card, keep it fresh as the library grows (5+ new notes).
      if (saved?.enabled && !personaBusy && safeNotes(rows).length - (saved.basis || 0) >= 5) refreshPersona(rows, key);
      return send(res, 200, { user: a?.handle || '', account: a?.id ?? null, taste: t, backlog: backlog(rows), persona: saved?.enabled ? saved : { ...fallbackPersona(t), enabled: false }, writing: personaBusy });
    }
    if (parts[2] === 'persona' && method === 'POST') {
      const body = await readJson(req);
      if (body.enabled === false) { setState(key, null); return send(res, 200, { ok: true }); }
      if (!personaBusy) refreshPersona(rows, key);
      return send(res, 202, { writing: true });
    }
  }
  // Collections: every account's notes on shared shelves. GET shows them; POST /organize draws them again;
  // POST /:id {name} renames one (an empty name goes back to the automatic one).
  if (parts[1] === 'collections') {
    if (method === 'GET' && parts.length === 2) return send(res, 200, collections.overview());
    if (method === 'POST' && parts[2] === 'organize') {
      if (collections.isBusy()) return send(res, 202, { busy: true });
      events.emit('collections', { ...collections.overview(), busy: true });
      collections.organize(ask, { log: l => console.log(l) }).catch(() => {}).finally(() => events.emit('collections', collections.overview()));
      return send(res, 202, { busy: true });
    }
    if (method === 'POST' && parts[2]) {
      const body = await readJson(req);
      if (collections.rename(decodeURIComponent(parts[2]), body.name) === null) return send(res, 404, { error: 'No such collection.' });
      events.emit('collections', collections.overview());
      return send(res, 200, collections.overview());
    }
  }
  if (parts[1] === 'reels' && parts.length === 2) {
    if (method === 'GET') return send(res, 200, { reels: url.searchParams.get('scope') === 'all' ? store.listAll() : store.list(cur()?.id), collections: collections.overview(), queue: queueState(), sync: instagram.syncState(), settings: settingsOut(), accounts: overview() });
    if (method === 'POST') {
      const body = await readJson(req);
      const acct = cur();
      if (!acct) return send(res, 400, { error: 'Connect an Instagram account first.' });
      const input = Array.isArray(body.urls) ? body.urls : String(body.urls || '').split(/\s+/);
      const result = { added: [], existing: 0, invalid: 0 };
      const seen = new Set();
      for (const raw of input.slice(0, 5000)) {
        const p = parseReelUrl(raw);
        if (!p) { if (String(raw).trim()) result.invalid++; continue; }
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        if (store.insert(p.id, p.url, acct.id)) result.added.push(p.id); else result.existing++;
      }
      events.emit('queue', queueState());
      return send(res, 200, { ...result, added: result.added.length });
    }
  }
  if (parts[1] === 'reels' && parts[2]) {
    const id = parts[2];
    const reel = store.get(id);
    if (!reel) return send(res, 404, { error: 'not found' });
    if (parts.length === 3 && method === 'GET') return send(res, 200, store.publicRow(reel));
    if (parts.length === 3 && method === 'DELETE') {
      if (queueState().active.includes(id)) return send(res, 409, { error: 'this reel is being processed; try again in a minute' });
      store.remove(id);
      rmSync(join(paths.media, id), { recursive: true, force: true });
      rmSync(join(paths.work, id), { recursive: true, force: true });
      events.emit('removed', id);
      return send(res, 200, { ok: true });
    }
    if (parts[3] === 'retry' && method === 'POST') {
      const body = await readJson(req);
      store.update(id, { status: 'queued', step: reel.status === 'failed' ? reel.step : 'triage', error: null, attempts: 0,
        skip_reason: null, force: body.force ? 1 : reel.force });
      events.emit('reel', { reel: store.publicRow(store.get(id)), queue: queueState() });
      return send(res, 200, { ok: true });
    }
  }
  // Setup: what would these topics keep from the saved list? Captions only, no AI, nothing imported.
  if (parts[1] === 'preview' && method === 'POST') {
    const body = await readJson(req), a = cur();
    if (!a) return send(res, 400, { error: 'Connect an Instagram account first.' });
    const posts = instagram.catalog(a.id).slice(0, 200);
    if (!posts.length) return send(res, 200, { checked: 0, listing: instagram.syncState(a.id).running });
    return send(res, 200, previewTopics(posts, normalizeInterests(body.interests || [])));
  }
  if (parts[1] === 'queue' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.paused === 'boolean') setPaused(body.paused);
    if (body.aiRetry) retryAi();
    // Topics changed: posts skipped as off-topic get their caption checked again (nothing is downloaded unless one now
    // matches). Ads, held posts and posts skipped for other reasons (too old, nothing said) stay skipped.
    if (body.recheckSkipped) {
      const n = store.db.prepare(`UPDATE reels SET status='queued', step='triage', skip_reason=NULL, error=NULL, attempts=0
        WHERE status='skipped' AND account = ? AND COALESCE(skip_reason,'') NOT LIKE 'held:%' AND COALESCE(skip_reason,'') NOT LIKE '%advert%'
        AND COALESCE(skip_reason,'') NOT LIKE 'posted %' AND COALESCE(skip_reason,'') NOT LIKE '%unavailable%'`).run(cur()?.id ?? -1).changes;
      events.emit('queue', queueState());
      return send(res, 200, { ...queueState(), rechecked: n });
    }
    if (body.igRetry != null) { const r = await retryInstagram(Number(body.igRetry)); if (!r.ok) return send(res, 409, { error: r.error }); }
    if (body.retryFailed) store.db.prepare(`UPDATE reels SET status='queued', error=NULL, attempts=0 WHERE status='failed' AND account = ?`).run(cur()?.id ?? -1);
    return send(res, 200, queueState());
  }
  if (parts[1] === 'settings') {
    if (method === 'GET') return send(res, 200, { ...settingsOut(), channels: channels(), lastDigestDay: getState('lastDigestDay') || null });
    if (method === 'POST') {
      const body = await readJson(req);
      // Topics belong to the open account; everything else is app-wide. The account is never changed from here.
      const { instagramUser, cookiesFromBrowser, ...rest } = body;
      if ('interests' in rest && cur()) { saveSettings({ interests: rest.interests }); accounts.setInterests(cur().id, normalizeInterests(rest.interests)); delete rest.interests; }
      saveSettings(rest);
      const s = settingsOut(); events.emit('settings', s); return send(res, 200, { ...s, channels: channels() });
    }
  }
  if (parts[1] === 'instagram' && method === 'POST') {
    const body = await readJson(req);
    // Only checks: nothing is saved until the account is added (POST /api/accounts).
    if (parts[2] === 'check') return send(res, 200, await instagram.check(browserSpec(body)));
    if (parts[2] === 'sync') {
      if (body.limit !== undefined && !/^\d{1,4}$/.test(String(body.limit))) return send(res, 400, { error: 'Type a number from 1 to 5000, digits only.' });
      const id = body.account ? Number(body.account) : cur()?.id;
      const mode = body.mode || (body.full ? 'all' : body.limit ? 'newest' : 'recent');
      return send(res, 200, await instagram.sync(id, { mode, limit: body.limit, codes: body.codes }));
    }
  }
  // X: which Lists to read besides bookmarks.
  if (parts[1] === 'x' && parts[2] === 'sources' && method === 'POST') {
    const a = cur();
    if (!a || a.platform !== 'x') return send(res, 400, { error: 'Open an X library first.' });
    accounts.update(a.id, { sources: xsrc.normalizeSources((await readJson(req)).sources) });
    events.emit('accounts', overview());
    return send(res, 200, { ok: true, accounts: overview() });
  }
  if (parts[1] === 'saved' && method === 'GET') {
    const a = cur();
    return send(res, 200, { account: a?.id ?? null, posts: a ? instagram.catalog(a.id) : [], sync: instagram.syncState() });
  }
  if (parts[1] === 'browsers' && parts[3] === 'profiles' && method === 'GET') return send(res, 200, { profiles: accounts.browserProfiles(parts[2]) });
  if (parts[1] === 'accounts') {
    if (parts.length === 2 && method === 'GET') return send(res, 200, overview());
    if (parts.length === 2 && method === 'POST') {
      // Connect an account. The browser session is checked again here, so only a verified account is ever added.
      const body = await readJson(req);
      const spec = browserSpec(body);
      const c = await instagram.check(spec);
      if (!c.ok) return send(res, 400, { error: c.error });
      const before = cur();
      let a = c.existing ? accounts.update(c.existing, { browser: spec.browser, profile: spec.profile, ig_id: c.igId, full_name: c.fullName })
        : accounts.create({ platform: spec.platform, handle: c.handle, igId: c.igId, fullName: c.fullName, browser: spec.browser, profile: spec.profile });
      // A new account starts from scratch: its own topics (chosen in the next step), its own library.
      if (!c.existing) accounts.setInterests(a.id, accounts.all().length === 1 ? config.interests || [] : []);
      // What happens to the account that was open: kept as a draft, kept running, or cleared from this computer.
      if (before && before.id !== a.id) {
        if (body.previous === 'clear') accounts.wipe(before.id, { busy: queueState().active });
        else if (body.previous === 'draft') accounts.setStatus(before.id, 'draft');
      }
      a = accounts.switchTo(a.id);
      if (a.status !== 'running') accounts.setStatus(a.id, 'running');
      events.emit('accounts', overview()); events.emit('queue', queueState());
      return send(res, 200, { account: a.id, existing: !!c.existing, accounts: overview() });
    }
    const id = Number(parts[2]);
    if (!accounts.get(id)) return send(res, 404, { error: 'No such account' });
    if (parts[3] === 'switch' && method === 'POST') accounts.switchTo(id);
    else if (parts[3] === 'clear' && method === 'POST') accounts.wipe(id, { busy: queueState().active });
    else if (parts.length === 3 && method === 'POST') { const b = await readJson(req); if (b.status) accounts.setStatus(id, b.status); }
    else if (parts.length === 3 && method === 'DELETE') accounts.remove(id, { busy: queueState().active });
    else return send(res, 404, { error: 'unknown endpoint' });
    events.emit('accounts', overview()); events.emit('queue', queueState());
    return send(res, 200, overview());
  }
  if (parts[1] === 'digest' && method === 'POST') {
    const body = await readJson(req);
    const logs = [];
    const r = await runDigest({ test: parts[2] === 'test', only: body.channel || null, log: l => logs.push(l) });
    if (!r.count) return send(res, 400, { error: parts[2] === 'test' ? 'There are no entries yet. Process a few posts first.' : 'Nothing new since the last digest.' });
    if (parts[2] === 'now') setState('lastDigestDay', localDate());
    return send(res, 200, { ...r, logs });
  }
  if (parts[1] === 'status' && method === 'GET') return send(res, 200, { ...(await doctor()), queue: queueState() });
  if (parts[1] === 'events' && method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    const write = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const onReel = d => write('reel', d), onQueue = d => write('queue', d), onRemoved = id => write('removed', { id }), onSync = d => write('sync', d), onProfile = () => write('profile', {});
    events.on('reel', onReel); events.on('queue', onQueue); events.on('removed', onRemoved); instagram.syncEvents.on('sync', onSync); events.on('profile', onProfile);
    const onAccounts = d => write('accounts', d); events.on('accounts', onAccounts);
    const onCollections = d => write('collections', d); events.on('collections', onCollections);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    write('queue', queueState());
    req.on('close', () => { clearInterval(ping); events.off('reel', onReel); events.off('queue', onQueue); events.off('removed', onRemoved); instagram.syncEvents.off('sync', onSync); events.off('profile', onProfile); events.off('accounts', onAccounts); events.off('collections', onCollections); });
    return;
  }
  return send(res, 404, { error: 'unknown endpoint' });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (!hostOk(req.headers.host)) return send(res, 421, 'Unsavely only answers on 127.0.0.1 or localhost. To use another name, add it to ALLOWED_HOSTS.');
    if (url.pathname === '/login') {
      if (!tokenOk(url.searchParams.get('token') || '')) return send(res, 401, 'Wrong or missing token. Open /login?token=YOUR_ACCESS_TOKEN');
      return send(res, 302, '', { location: '/', 'set-cookie': `rs_token=${encodeURIComponent(config.accessToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000` });
    }
    if (!authed(req)) {
      if (/^\/(api|media|thumbs)\//.test(url.pathname)) return send(res, 401, { error: 'login required' });
      return send(res, 401, 'This Unsavely is private. Open /login?token=YOUR_ACCESS_TOKEN once on this device.');
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/thumbs/')) {
      const m = url.pathname.match(/^\/thumbs\/(\d+)\/([A-Za-z0-9_-]{5,40})\.jpg$/);
      const file = m && await instagram.thumb(Number(m[1]), m[2]);
      return file ? serveFile(req, res, file, 'private, max-age=86400') : send(res, 404, 'not found');
    }
    if (url.pathname.startsWith('/media/')) {
      const m = url.pathname.match(/^\/media\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+\.jpg)$/);
      return m ? serveFile(req, res, join(paths.media, m[1], m[2]), 'private, max-age=86400') : send(res, 404, 'not found');
    }
    // The welcome page is the public site itself, marked data-mode="app" so its buttons lead into setup instead of install.
    if (url.pathname === '/welcome') return send(res, 302, '', { location: '/welcome/' });
    if (url.pathname.startsWith('/welcome/')) {
      const wrel = normalize(decodeURIComponent(url.pathname.slice(9) || 'index.html')).replace(/^([/\\])+/, '') || 'index.html';
      if (wrel.includes('..')) return send(res, 400, 'bad path');
      if (wrel === 'index.html') {
        const page = fillSite(readFileSync(join(SITE, 'index.html'), 'utf8'), { stats: false }).replace('<html lang="en">', '<html lang="en" data-mode="app">');
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(page);
      }
      return serveFile(req, res, existsSync(join(SITE, wrel)) ? join(SITE, wrel) : join(WEB, wrel));
    }
    const rel = url.pathname === '/' ? 'index.html' : normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (rel.includes('..')) return send(res, 400, 'bad path');
    return serveFile(req, res, join(WEB, rel));
  } catch (e) {
    if (!res.headersSent) send(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
    else res.end();
  }
});

server.listen(config.port, config.host, () => {
  const shown = config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host;
  console.log(`Unsavely running at http://${shown.includes(':') ? `[${shown}]` : shown}:${config.port}`);
  console.log(config.demo ? 'Example library (read-only)' : config.llm === 'local' ? `Notes by the free local model (${config.localModel}) in Ollama` : config.llm === 'api' ? `Notes by ${config.apiModel || 'another model'} at ${config.apiBaseUrl || '(not set)'}` : `Notes by Claude (${config.entryModel}) through the local Claude Code CLI`);
  start();
  if (!config.demo) reshelfSoon(8000); // an existing library gets its collections shortly after start
  instagram.startAutoSync();
  startDigestSchedule();
});

// Posts found by a Saved-list sync show up in the app as they arrive.
instagram.syncEvents.on('sync', d => { if (!d.running) events.emit('accounts', overview()); });
instagram.syncEvents.on('added', id => events.emit('reel', { reel: store.publicRow(store.get(id)), queue: queueState() }));

// The digest while the app runs: daily, weekly or fortnightly, at or after digestTime (local).
function startDigestSchedule() {
  setInterval(async () => {
    if (!config.digestEnabled) return;
    if (!isDue({ every: config.digestEvery, day: config.digestDay, time: config.digestTime, lastDay: getState('lastDigestDay') })) return;
    setState('lastDigestDay', localDate());
    try { await runDigest({ log: l => console.log(l) }); } catch (e) { console.error(`[digest] ${e.message}`); }
  }, 60 * 1000).unref();
}
