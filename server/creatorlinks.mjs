// Links for deals come from the creator, never from a search: the creator's own link carries their promo code
// or affiliate tracking, so linking straight to the store would take that away from them.
//   captionLinks(text)   URLs and shop links written in the caption (amzn.to/…, brand.com/…)
//   promoCodes(text)     codes written next to "code", "coupon" or "promo"
//   fillDealLinks(entry) products without a link get one from the caption, then from the creator's
//                        Instagram bio (its link-in-bio page, read once, like a person opening it)
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

const TLD = '(?:com|in|co|io|ai|shop|store|me|to|ly|link|app|net|org|uk|us|ca|au|de|fr|page|bio|gg|tv)';
const URLISH = new RegExp(`\\b((?:https?:\\/\\/)?(?:[a-z0-9-]+\\.)+${TLD}(?:\\/[^\\s)\\]"'<>,]*)?)`, 'gi');
const SKIP_HOST = /(^|\.)(instagram\.com|instagr\.am|facebook\.com|threads\.net|cdninstagram\.com|fbcdn\.net)$/i;
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

export function captionLinks(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(URLISH)) {
    const before = String(text)[m.index - 1];
    if (before === '@' || before === '#') continue; // handles and hashtags
    let u = m[1].replace(/[.!?:;]+$/, '');
    if (!/^https?:\/\//i.test(u)) { if (!/\//.test(u) && !/^(www\.|[a-z0-9-]+\.(shop|store|link|bio))/i.test(u) && !/\.(com|in|co|io|ai|me)$/i.test(u)) continue; u = `https://${u}`; }
    const h = hostOf(u);
    if (!h || SKIP_HOST.test(h) || /\.(jpg|png|gif|mp4)$/i.test(u)) continue;
    out.add(u);
  }
  return [...out].slice(0, 10);
}

const CODE = /\b(?:code|coupon|promo(?:\s*code)?)\b\s*(?:is|:|-|–)?\s*["“'‘]?([A-Za-z0-9]{3,24})\b/gi;
const NOT_CODE = /^(for|the|and|you|your|at|in|on|to|is|below|link|bio|here|this|my|off|get)$/i;
export function promoCodes(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(CODE)) if (!NOT_CODE.test(m[1]) && /\d|[A-Z]{3}/.test(m[1])) out.add(m[1].toUpperCase());
  return [...out].slice(0, 5);
}
export const saysLinkInBio = text => /link\s*(is\s*)?in\s*(my\s*|the\s*)?bio|in my bio|bio link|linked in bio|shop (via|from) (my )?bio|ltk|shopmy|amazon storefront|my storefront/i.test(String(text || ''));

// Product name ↔ link title or URL: shared words of 4+ letters (brand or product name).
const words = s => new Set(String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter(w => w.length >= 4 && !/^(https|link|shop|store|with|from|this|that|code|deal|best|new)$/.test(w)));
export function bestMatch(name, links) {
  const want = words(name);
  let best = null, score = 0;
  for (const l of links) {
    const have = words(`${l.title || ''} ${decodeURIComponent(l.url).replace(/[/._?=&-]+/g, ' ')}`);
    const s = [...want].filter(w => have.has(w)).length;
    if (s > score) { best = l; score = s; }
  }
  return best;
}

// The links on a link-in-bio page (Linktree, Beacons, Stan, LTK, a creator's own site): anchors, and
// Linktree-style JSON in the page. No cookies, one request, and a bot check means we stop.
export function parsePageLinks(html, base) {
  const out = [], seen = new Set();
  const add = (url, title) => {
    try { url = new URL(url, base).href; } catch { return; }
    if (!/^https?:/.test(url) || seen.has(url) || SKIP_HOST.test(hostOf(url)) || hostOf(url) === hostOf(base)) return;
    seen.add(url); out.push({ url, title: String(title || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) });
  };
  // Link pages built with Next.js (Linktree, Beacons…) list each link as {"title": …, …, "url": …} in a JSON blob.
  const str = String(html), titles = [...str.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.){1,200})"/g)];
  titles.forEach((t, i) => {
    const end = Math.min(titles[i + 1]?.index ?? str.length, t.index + 2000);
    const u = str.slice(t.index, end).match(/"url"\s*:\s*"(https?:(?:[^"\\]|\\.)+)"/);
    if (u) { try { add(JSON.parse(`"${u[1]}"`), JSON.parse(`"${t[1]}"`)); } catch {} }
  });
  for (const m of String(html).matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) add(m[1].replace(/&amp;/g, '&'), m[2]);
  return out.slice(0, 80);
}
const BOT = /captcha|cf-chl|challenge-platform|are you a robot|access denied|verify you are human/i;
async function pageLinks(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'text/html' } });
    if (!res.ok || !/text\/html/.test(res.headers.get('content-type') || '')) return [];
    const html = (await res.text()).slice(0, 1_500_000);
    return BOT.test(html.slice(0, 20000)) ? [] : parsePageLinks(html, res.url || url);
  } catch { return []; }
}

// The creator's public bio links, read with gallery-dl (no login needed), one at a time and kept for a week.
const cacheFile = () => join(config.dataDir, 'creator-links.json');
const readCache = () => { try { return JSON.parse(readFileSync(cacheFile(), 'utf8')); } catch { return {}; } };
let chain = Promise.resolve();
function bioLinks(handle) {
  if (!/^[A-Za-z0-9._]{1,30}$/.test(handle || '')) return Promise.resolve([]);
  const hit = readCache()[handle.toLowerCase()];
  if (hit && Date.now() - hit.at < 7 * 864e5) return Promise.resolve(hit.links);
  const job = chain.then(() => new Promise(resolve => {
    const p = spawn(config.gallerydl, ['-j', `https://www.instagram.com/${handle}/info/`], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', d => { out += d; if (out.length > 3e6) p.kill(); });
    p.on('error', () => resolve([]));
    p.on('close', () => {
      let links = [];
      try {
        const u = JSON.parse(out).map(m => (Array.isArray(m) ? m.at(-1) : null)).find(x => x && x.username);
        links = [...(u?.bio_links || []).map(l => ({ url: l.url, title: l.title || '' })), ...(u?.external_url ? [{ url: u.external_url, title: '' }] : [])]
          .filter((l, i, a) => /^https?:\/\//.test(l.url || '') && a.findIndex(x => x.url === l.url) === i).slice(0, 10);
      } catch {}
      const c = readCache(); c[handle.toLowerCase()] = { at: Date.now(), links };
      try { mkdirSync(config.dataDir, { recursive: true, mode: 0o700 }); writeFileSync(cacheFile(), JSON.stringify(c), { mode: 0o600 }); } catch {}
      resolve(links);
    });
  }));
  chain = job.then(() => new Promise(r => setTimeout(r, 3000 + Math.random() * 3000)));
  return job;
}

const PRODUCTISH = new Set(['product', 'website', 'other', 'app', 'tool', 'design']);
export async function fillDealLinks(entry, { caption = '', transcript = '', handle = '' } = {}, deps = { bioLinks, pageLinks }) {
  const text = `${caption}\n${transcript}`;
  const res = entry.resources ||= [];
  const products = () => res.filter(r => PRODUCTISH.has(r.kind) && !r.url);
  // 1. Links written in the caption.
  const cap = captionLinks(caption).map(url => ({ url, title: '' }));
  for (const r of products()) { const m = bestMatch(r.name, cap) || (cap.length === 1 && products().length === 1 ? cap[0] : null); if (m) Object.assign(r, { url: m.url, from: 'caption' }); }
  for (const l of cap) if (!res.some(r => r.url === l.url)) res.push({ name: hostOf(l.url), kind: 'website', url: l.url, note: 'Link from the caption', from: 'caption' });
  // 2. The creator's bio, when a product still has no link or the post says "link in bio".
  if (handle && (products().length || saysLinkInBio(text))) {
    const bio = await deps.bioLinks(handle);
    let all = [...bio];
    for (const b of bio.slice(0, 2)) all = all.concat(await deps.pageLinks(b.url));
    let used = 0;
    for (const r of products()) { const m = bestMatch(r.name, all); if (m) { Object.assign(r, { url: m.url, from: 'bio' }); used++; } }
    if (!used && bio.length && !res.some(r => r.from === 'bio'))
      res.push({ name: `@${handle}'s links`, kind: 'website', url: bio[0].url, note: 'The creator says the link is in their bio', from: 'bio' });
  }
  // 3. Codes the model missed.
  const codes = promoCodes(text);
  if (codes.length) {
    const withCode = res.filter(r => r.code);
    if (!withCode.length && codes.length === 1 && res.filter(r => PRODUCTISH.has(r.kind)).length === 1) res.find(r => PRODUCTISH.has(r.kind)).code = codes[0];
    entry.codes = [...new Set([...res.map(r => r.code).filter(Boolean), ...codes])];
  } else entry.codes = [...new Set(res.map(r => r.code).filter(Boolean))];
  return entry;
}
