// The four stages for one reel. Each returns normally on success, throws SkipError to drop the reel
// from the library (with a reason), or throws any other error to mark it failed.
import { softenEntry } from './clean.mjs';
import { fitReadBudget } from './readbudget.mjs';
import { readFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { config, paths, ROOT } from './config.mjs';
import { ask } from './llm.mjs';
import * as store from './db.mjs';
import * as accounts from './accounts.mjs';
import { adReason, nothingToRead, shopLinks } from './fit.mjs';
import { fillDealLinks, promoCodes, saysLinkInBio } from './creatorlinks.mjs';
import { isoDate } from './text.mjs';
import * as reddit from './reddit.mjs';
import { KINDS, interestsBlock, fillPrompt } from './interests.mjs';

export class SkipError extends Error {}
export class RateLimitError extends Error {}
// Instagram wants a login (logged out, expired session, a checkpoint to confirm in the app). Waiting never fixes
// this, so the queue checks the browser's login instead of starting a cool-down.
export class LoginError extends Error {}
const LOGIN = /login required|log in to|not logged in|401|checkpoint|challenge_required|use --cookies/i;
const RATE = /429|rate.?limit|Please wait a few minutes|too many requests/i;

export function run(cmd, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', e => reject(new Error(`${cmd}: ${e.code === 'ENOENT' ? 'not installed or not on PATH' : e.message}`)));
    p.on('close', code => (code === 0 ? resolve(out)
      : reject(new Error(`${cmd} exited ${code}: ${err.trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 400)}`))));
  });
}

const workDir = id => join(paths.work, id);
const prompt = name => readFileSync(join(ROOT, 'prompts', name), 'utf8');
const ENTRY_SCHEMA = JSON.parse(prompt('entry.schema.json'));
const TRIAGE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['relevant', 'kind', 'reason'],
  properties: { relevant: { type: 'boolean' }, kind: { type: 'string', enum: [...KINDS, 'off-topic'] }, reason: { type: 'string' } },
};

// 2. Download the video (or the slides) for a post that passed the topic check.
export async function download(reel) {
  const dir = workDir(reel.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const known = store.get(reel.id)?.media;
  const platform = accounts.platformOf(reel.account && accounts.get(reel.account));
  // Posts that are mostly words (Reddit, and X posts with no media) skip the video steps: their text is the post.
  if (!existsSync(join(dir, 'info.json')) && (platform === 'reddit' || (platform === 'x' && known === 'text'))) return downloadText(reel, dir, platform);
  if (!existsSync(join(dir, 'info.json')) && known === 'images') return downloadImages(reel, dir);
  if (!existsSync(join(dir, 'info.json')) && !known && /\/p\//.test(reel.url)) {
    // A /p/ link can be a photo, a carousel or a single video: look before downloading.
    const items = await galleryItems(reel);
    const isVideo = i => i.extension === 'mp4' || !!i.video_url;
    if (items.length !== 1 || !isVideo(items[0])) return downloadImages(reel, dir, items);
  }
  if (!existsSync(join(dir, 'info.json'))) {
    try {
      await run(config.ytdlp, [...(cookieSpec(reel) ? ['--cookies-from-browser', cookieSpec(reel)] : []),
        '--no-playlist', '--playlist-items', '1', '-f', 'bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4',
        '--write-info-json', '-o', join(dir, 'video.%(ext)s'), reel.url]);
    } catch (e) {
      if (/No video formats found/i.test(e.message)) return downloadImages(reel, dir);
      if (RATE.test(e.message)) throw new RateLimitError(e.message);
      if (LOGIN.test(e.message)) throw new LoginError(e.message);
      if (/not available|removed|private|does not exist/i.test(e.message)) throw new SkipError('reel is unavailable (deleted or private)');
      throw e;
    }
    const infoFile = readdirSync(dir).find(f => f.endsWith('.info.json'));
    const info = JSON.parse(readFileSync(join(dir, infoFile), 'utf8'));
    const slim = { caption: info.description || '', creator: info.uploader || info.channel || '', handle: info.channel || info.uploader_id || '',
      duration: info.duration || null, upload_date: isoDate(info.upload_date) };
    writeFileSync(join(dir, 'info.json'), JSON.stringify(slim, null, 1));
    rmSync(join(dir, infoFile), { force: true });
  }
  const slim = JSON.parse(readFileSync(join(dir, 'info.json'), 'utf8'));
  store.update(reel.id, { caption: slim.caption, creator: slim.creator, handle: slim.handle, duration: slim.duration, upload_date: slim.upload_date });
  if (config.maxAgeDays && !reel.force && slim.upload_date) {
    const cutoff = new Date(Date.now() - config.maxAgeDays * 864e5).toISOString().slice(0, 10);
    if (slim.upload_date < cutoff) throw new SkipError(`posted ${slim.upload_date}, outside the ${config.maxAgeDays}-day window`);
  }
}

// Photo and carousel posts: yt-dlp only fetches video, so gallery-dl fetches the slides (up to 20).
// Each post is fetched with the browser login of the account that saved it.
const cookieSpec = reel => { const a = reel.account && accounts.get(reel.account); return a ? accounts.cookieSpec(a) : config.cookiesFromBrowser; };
const cookieArgs = reel => [...(cookieSpec(reel) ? ['--cookies-from-browser', cookieSpec(reel)] : []), '--sleep-request', '3-6'];
const galleryError = e => {
  // Instagram answers bursts with 429, and sometimes 401 even for a valid login: the queue checks the login on a 401.
  if (RATE.test(e.message)) return new RateLimitError(e.message);
  if (LOGIN.test(e.message)) return new LoginError(e.message);
  if (/NotFoundError|404|not available/i.test(e.message)) return new SkipError('post is unavailable (deleted or private)');
  return e;
};
// X and Reddit text posts: post.txt holds the words (for Reddit: title, subreddit, body and outbound link), taken
// from the listing. A post with no words at all keeps its link only, and analyze writes a link note without the AI.
async function downloadText(reel, dir, platform) {
  const r = store.get(reel.id) || reel;
  const text = platform === 'reddit' ? reddit.content(r) : r.caption || '';
  const linkOnly = !text || !text.trim();
  writeFileSync(join(dir, 'post.txt'), linkOnly ? r.caption || '' : text);
  writeFileSync(join(dir, 'info.json'), JSON.stringify({ caption: linkOnly ? r.caption || '' : text, creator: r.creator || '', handle: r.handle || '',
    duration: null, upload_date: r.upload_date || null, platform, text: true, linkOnly }, null, 1));
}
async function galleryItems(reel) {
  try {
    const out = JSON.parse(await run(config.gallerydl, [...cookieArgs(reel), '-j', reel.url]));
    // gallery-dl reports extraction errors as [-1, {error, message}] entries, with exit code 0.
    const err = out.find(i => i[0] === -1);
    if (err) throw new Error(`gallery-dl ${err[1].error}: ${err[1].message}`);
    return out.map(i => i[i.length - 1]).filter(m => m && typeof m === 'object' && ('post_shortcode' in m || 'tweet_id' in m));
  } catch (e) { throw galleryError(e); }
}
async function downloadImages(reel, dir, items) {
  readdirSync(dir).filter(f => f.endsWith('.info.json') || f.startsWith('video.')).forEach(f => rmSync(join(dir, f), { force: true }));
  items = items || await galleryItems(reel);
  if (!items.length) throw new SkipError('post is unavailable (deleted or private)');
  try {
    await run(config.gallerydl, [...cookieArgs(reel), '--range', '1-20', '-D', join(dir, 'images'), '-f', '{num:>02}.{extension}', reel.url]);
  } catch (e) { throw galleryError(e); }
  const meta = items[0], row = store.get(reel.id) || {};
  // Instagram items carry description/fullname/username; X items carry content/author; fall back to the listing.
  const slim = { caption: meta.description ?? meta.content ?? row.caption ?? '', creator: meta.fullname || meta.author?.nick || row.creator || meta.username || '',
    handle: meta.username || meta.author?.name || row.handle || '',
    duration: null, upload_date: String(meta.post_date || meta.date || '').slice(0, 10) || null, images: true };
  writeFileSync(join(dir, 'info.json'), JSON.stringify(slim, null, 1));
  store.update(reel.id, { caption: slim.caption, creator: slim.creator, handle: slim.handle, duration: null, upload_date: slim.upload_date, media: 'images' });
}

// The triage prompt for one post, with the owner's interests filled in.
export function triagePrompt(r, interests = config.interests) {
  return fillPrompt(prompt(r.media === 'images' ? 'triage-images.md' : 'triage.md'), {
    INTERESTS: interestsBlock(interests),
    CREATOR: `${r.creator || ''} (@${r.handle || ''})`,
    CAPTION: (r.caption || '(no caption)').slice(0, 3000),
  });
}

// 1. Cheap topic check on the caption, before anything is downloaded.
export async function triage(reel) {
  if (reel.force) return;
  let r = store.get(reel.id);
  // Links added by hand arrive without a caption, and a single /p/ item may be a photo or a video: look it up.
  if (r.caption == null || (!r.media && /\/p\//.test(r.url))) {
    const items = await galleryItems(reel);
    if (!items.length) throw new SkipError('post is unavailable (deleted or private)');
    const m = items[0], isVideo = i => i.extension === 'mp4' || !!i.video_url;
    store.update(reel.id, { caption: m.description || '', creator: m.fullname || m.username || null, handle: m.username || null,
      upload_date: String(m.post_date || m.date || '').slice(0, 10) || null, media: items.length === 1 && isVideo(items[0]) ? 'video' : 'images' });
    r = store.get(reel.id);
  }
  // Ads are skipped for free: no AI call is spent on them.
  const ad = adReason(r.caption, accounts.interestsOf(r.account));
  if (ad) throw new SkipError(ad);
  const t = await ask({
    task: 'triage', prompt: triagePrompt(r, accounts.interestsOf(r.account)),
    schema: TRIAGE_SCHEMA, model: config.triageModel, cwd: (mkdirSync(workDir(reel.id), { recursive: true, mode: 0o700 }), workDir(reel.id)), timeoutMs: 3 * 60 * 1000,
  });
  if (!t.relevant) throw new SkipError(t.reason || 'not one of your interests');
  store.update(reel.id, { kind: t.kind === 'off-topic' ? null : t.kind });
}

// 3. Frames, colours and transcript, all on this machine.
export async function perceive(reel) {
  try { if (JSON.parse(readFileSync(join(workDir(reel.id), 'info.json'), 'utf8')).text) return; } catch {} // words only: nothing to look at
  process.env.RS_OCR_FRAMES = config.llm !== 'claude' ? '1' : ''; // free mode and other models: a text model needs the on-screen text
  await run(config.python, [join(ROOT, 'worker', 'perceive.py'), workDir(reel.id), '--models', config.modelsDir]);
}

// 4. The research agent writes the library entry.
export async function analyze(reel) {
  const dir = workDir(reel.id);
  const info = (() => { try { return JSON.parse(readFileSync(join(dir, 'info.json'), 'utf8')); } catch { return {}; } })();
  if (info.linkOnly) return linkNote(reel, info);
  // Nothing said or written (a silent workout demo, a dance clip): skip before the most expensive AI call.
  const quiet = !reel.force && nothingToRead(dir, { textOnly: config.llm === 'local' || config.llm === 'api', kind: store.get(reel.id)?.kind, caption: store.get(reel.id)?.caption });
  if (quiet) throw new SkipError(quiet);
  const budget = fitReadBudget(dir);
  if (budget.dropped || budget.truncated.length) console.log(`[analyze] ${reel.id}: ${budget.images} images kept, ${budget.dropped} dropped, cut: ${budget.truncated.join(', ') || 'none'}`);
  const raw = await ask({ task: 'entry', prompt: fillPrompt(prompt('entry.md'), { INTERESTS: interestsBlock(accounts.interestsOf(reel.account)) }), schema: ENTRY_SCHEMA, model: config.entryModel, cwd: dir, web: true, interests: accounts.interestsOf(reel.account) });
  let entry = softenEntry(raw);
  if (!entry.relevant && !reel.force) throw new SkipError(entry.skip_reason || 'not useful as text');
  // Keep only the key frames, as thumbnails; drop the video and everything else.
  const frames = existsSync(join(dir, 'frames')) ? readdirSync(join(dir, 'frames')).sort() : [];
  let keep = (entry.key_frames || []).filter(f => frames.includes(f)).slice(0, 4);
  if (!keep.length && frames.length) keep = [frames[Math.min(1, frames.length - 1)]];
  const media = join(paths.media, reel.id);
  rmSync(media, { recursive: true, force: true });
  mkdirSync(media, { recursive: true, mode: 0o700 });
  keep.forEach(f => copyFileSync(join(dir, 'frames', f), join(media, f)));
  entry.key_frames = keep;
  shopLinks(entry);
  // Deals: the creator's own links and codes (from the caption, then their bio), never a store page found by search.
  const row = store.get(reel.id) || reel;
  if (entry.kind === 'deal' || promoCodes(row.caption).length || saysLinkInBio(row.caption))
    await fillDealLinks(entry, { caption: row.caption || '', transcript: existsSync(join(dir, 'transcript.txt')) ? readFileSync(join(dir, 'transcript.txt'), 'utf8').slice(0, 20000) : '', handle: row.handle || entry.creator?.handle?.replace(/^@/, '') || '' });
  store.update(reel.id, { entry, kind: entry.kind, title: entry.title });
}

// A Reddit save whose text could not be read: keep it findable, with its link, and spend no AI on it.
function linkNote(reel, info) {
  const r = store.get(reel.id) || reel;
  const [title, sub] = String(info.caption || r.caption || '').split('\n\n');
  const entry = { relevant: true, kind: 'other', field: '', title: (title || 'Saved Reddit post').slice(0, 140),
    one_line: `Saved from ${sub || 'Reddit'}. Open it on Reddit to read it.`, takeaways: [], topics: [], resources: [], inspiration: [], key_frames: [],
    creator: { name: sub || '', handle: '', url: null }, link_only: true };
  store.update(reel.id, { entry, kind: entry.kind, title: entry.title });
}

export function cleanup(id) { rmSync(workDir(id), { recursive: true, force: true }); }
