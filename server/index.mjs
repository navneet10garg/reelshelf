// ReelShelf server: web UI, JSON API, live progress (SSE) and the background worker.
// No dependencies beyond Node.js 22.13+. Binds to 127.0.0.1 unless HOST is set.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, rmSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { config, paths, ROOT } from './config.mjs';
import * as store from './db.mjs';
import { events, start, queueState, setPaused } from './queue.mjs';
import { parseReelUrl } from './text.mjs';
import { save as saveSettings, publicSettings, getState, setState } from './settings.mjs';
import * as instagram from './instagram.mjs';
import { runDigest } from './digest-run.mjs';
import { channels } from './deliver.mjs';
import { localDate } from './digest.mjs';

const WEB = join(ROOT, 'web');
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
// Writes must come from this app's own pages (blocks cross-site requests).
const sameOrigin = req => {
  const origin = req.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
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
  const p = spawn(cmd, args, { stdio: 'ignore' });
  p.on('error', () => res(false)); p.on('close', () => res(true));
});
async function doctor() {
  const [ytdlp, gallerydl, ffmpeg, whisper, python, claude] = await Promise.all([
    which(config.ytdlp), which(config.gallerydl, ['--version']), which('ffmpeg', ['-version']), which('whisper-cli', ['--help']),
    which(config.python, ['-c', 'import PIL']), which(config.claude, ['--version']),
  ]);
  return {
    tools: { 'yt-dlp': ytdlp, 'gallery-dl (carousels)': gallerydl, ffmpeg, 'whisper.cpp': whisper, 'whisper model': existsSync(join(config.modelsDir, 'ggml-large-v3-turbo.bin')),
      'python (frames)': python, 'Claude Code CLI': claude },
    settings: { maxAgeDays: config.maxAgeDays, cookies: config.cookiesFromBrowser || null, pauseSeconds: config.pauseSeconds,
      triageModel: config.triageModel, entryModel: config.entryModel },
  };
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;
  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) return send(res, 403, { error: 'cross-origin request blocked' });

  if (parts[1] === 'reels' && parts.length === 2) {
    if (method === 'GET') return send(res, 200, { reels: store.list(), queue: queueState(), sync: instagram.syncState(), settings: publicSettings() });
    if (method === 'POST') {
      const body = await readJson(req);
      const input = Array.isArray(body.urls) ? body.urls : String(body.urls || '').split(/\s+/);
      const result = { added: [], existing: 0, invalid: 0 };
      const seen = new Set();
      for (const raw of input.slice(0, 5000)) {
        const p = parseReelUrl(raw);
        if (!p) { if (String(raw).trim()) result.invalid++; continue; }
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        if (store.insert(p.id, p.url)) result.added.push(p.id); else result.existing++;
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
  if (parts[1] === 'queue' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.paused === 'boolean') setPaused(body.paused);
    if (body.retryFailed) { store.db.exec(`UPDATE reels SET status='queued', error=NULL, attempts=0 WHERE status='failed'`); }
    return send(res, 200, queueState());
  }
  if (parts[1] === 'settings') {
    if (method === 'GET') return send(res, 200, { ...publicSettings(), channels: channels(), lastDigestDay: getState('lastDigestDay') || null });
    if (method === 'POST') { const s = saveSettings(await readJson(req)); events.emit('settings', s); return send(res, 200, { ...s, channels: channels() }); }
  }
  if (parts[1] === 'instagram' && method === 'POST') {
    const body = await readJson(req);
    if (parts[2] === 'check') {
      if (body.instagramUser !== undefined || body.cookiesFromBrowser !== undefined)
        saveSettings({ instagramUser: body.instagramUser ?? config.instagramUser, cookiesFromBrowser: body.cookiesFromBrowser ?? config.cookiesFromBrowser });
      return send(res, 200, await instagram.check());
    }
    if (parts[2] === 'sync') return send(res, 200, await instagram.sync({ full: !!body.full }));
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
    const onReel = d => write('reel', d), onQueue = d => write('queue', d), onRemoved = id => write('removed', { id }), onSync = d => write('sync', d);
    events.on('reel', onReel); events.on('queue', onQueue); events.on('removed', onRemoved); instagram.syncEvents.on('sync', onSync);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    write('queue', queueState());
    req.on('close', () => { clearInterval(ping); events.off('reel', onReel); events.off('queue', onQueue); events.off('removed', onRemoved); instagram.syncEvents.off('sync', onSync); });
    return;
  }
  return send(res, 404, { error: 'unknown endpoint' });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/login') {
      if (!tokenOk(url.searchParams.get('token') || '')) return send(res, 401, 'Wrong or missing token. Open /login?token=YOUR_ACCESS_TOKEN');
      return send(res, 302, '', { location: '/', 'set-cookie': `rs_token=${encodeURIComponent(config.accessToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000` });
    }
    if (!authed(req)) {
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return send(res, 401, { error: 'login required' });
      return send(res, 401, 'This ReelShelf is private. Open /login?token=YOUR_ACCESS_TOKEN once on this device.');
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/media/')) {
      const m = url.pathname.match(/^\/media\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+\.jpg)$/);
      return m ? serveFile(req, res, join(paths.media, m[1], m[2]), 'private, max-age=86400') : send(res, 404, 'not found');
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
  console.log(`ReelShelf running at http://${shown.includes(':') ? `[${shown}]` : shown}:${config.port}`);
  console.log(`Entries by Claude (${config.entryModel}) through the local Claude Code CLI`);
  start();
  instagram.startAutoSync();
  startDigestSchedule();
});

// Posts found by a Saved-list sync show up in the app as they arrive.
instagram.syncEvents.on('added', id => events.emit('reel', { reel: store.publicRow(store.get(id)), queue: queueState() }));

// Daily digest while the app runs: once a day, at or after digestTime (local).
function startDigestSchedule() {
  setInterval(async () => {
    if (!config.digestEnabled) return;
    const now = new Date(), today = localDate(now);
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hhmm < config.digestTime || getState('lastDigestDay') === today) return;
    setState('lastDigestDay', today);
    try { await runDigest({ log: l => console.log(l) }); } catch (e) { console.error(`[digest] ${e.message}`); }
  }, 60 * 1000).unref();
}
