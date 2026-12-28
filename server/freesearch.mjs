// Free, keyless link lookup for free mode (no Claude web search): the GitHub search API for repos,
// DuckDuckGo's HTML results, and Wikidata's "official website" (P856) when DuckDuckGo answers with its
// bot check (it often does for scripts; we respect that and leave it alone for an hour). Requests are sequential across the whole app, about 1.5 s apart, so a
// busy queue never hammers either service. Only the resource name leaves the machine, never post content.

const UA = 'ReelShelf/0.1 (self-hosted link lookup)';
const GAP_MS = 1500;
const MAX_PER_ENTRY = 8;

// Only real http(s) links, and never a search engine's own redirect or ad pages.
export function cleanUrl(u) {
  try {
    const url = new URL(String(u));
    if (!/^https?:$/.test(url.protocol)) return null;
    if (/(^|\.)duckduckgo\.com$/.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}

const decode = s => s.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');

// Pull result links out of a DuckDuckGo HTML (html.duckduckgo.com) or Lite (lite.duckduckgo.com) page.
// Links come either direct or as //duckduckgo.com/l/?uddg=<encoded target>. Ads are skipped.
export const isBotCheck = html => /anomaly-modal|bots use DuckDuckGo too/i.test(String(html || ''));
export function parseDuckResults(html) {
  if (!html || isBotCheck(html)) return [];
  const out = [];
  const re = /<a\b([^>]*?)>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    if (!/class\s*=\s*["'][^"']*\b(result__a|result-link)\b/.test(attrs)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/.exec(attrs)?.[1];
    if (!href) continue;
    let target = decode(href);
    if (target.startsWith('//')) target = 'https:' + target;
    try {
      const u = new URL(target, 'https://duckduckgo.com');
      if (/(^|\.)duckduckgo\.com$/.test(u.hostname)) {
        if (u.pathname === '/y.js') continue; // ad click
        const real = u.searchParams.get('uddg');
        if (!real) continue;
        target = real;
      }
    } catch { continue; }
    const url = cleanUrl(target);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

// Which query to send for a resource, so "Cursor" finds the editor, not the word.
const HINT = { tool: 'official site', model: 'model', repo: 'github', course: 'course', book: 'book', paper: 'paper',
  channel: 'youtube channel', newsletter: 'newsletter', video: 'video', person: '', website: '', article: '', design: '', other: '',
  product: 'official site', app: 'app', place: '' };
export const queryFor = r => `${String(r.name || '').trim()} ${HINT[r.kind] ?? ''}`.trim().slice(0, 150);

// One request at a time across the app, spaced by GAP_MS.
let chain = Promise.resolve(), last = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function paced(fn) {
  const next = chain.then(async () => {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await fn(); } finally { last = Date.now(); }
  });
  chain = next.catch(() => {});
  return next;
}

async function get(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'user-agent': UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

let duckBlockedUntil = 0;
export async function duckSearch(q) {
  if (Date.now() < duckBlockedUntil) return null;
  return paced(async () => {
    try {
      const res = await get('https://html.duckduckgo.com/html/', {
        method: 'POST', body: new URLSearchParams({ q }), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      const html = await res.text();
      if (isBotCheck(html)) { duckBlockedUntil = Date.now() + 60 * 60 * 1000; return null; }
      return parseDuckResults(html)[0] || null;
    } catch { return null; }
  });
}

// Wikidata: find the item for a name and return its official website, if it has one.
export function officialSite(entities, ids) {
  for (const id of ids) {
    const claims = entities?.[id]?.claims?.P856 || [];
    const preferred = claims.find(c => c.rank === 'preferred') || claims.find(c => c.rank !== 'deprecated');
    const url = cleanUrl(preferred?.mainsnak?.datavalue?.value);
    if (url) return url;
  }
  return null;
}
export async function wikidataSearch(name) {
  const api = 'https://www.wikidata.org/w/api.php?format=json&';
  try {
    const found = await paced(async () => (await get(`${api}action=wbsearchentities&language=en&limit=3&search=${encodeURIComponent(name)}`)).json());
    const ids = (found.search || []).map(x => x.id).filter(id => /^Q\d+$/.test(id));
    if (!ids.length) return null;
    const data = await paced(async () => (await get(`${api}action=wbgetentities&props=claims&ids=${ids.join('|')}`)).json());
    return officialSite(data.entities, ids);
  } catch { return null; }
}

export async function githubSearch(name) {
  return paced(async () => {
    try {
      const q = String(name).replace(/^https?:\/\/github\.com\//, '').trim();
      const res = await get(`https://api.github.com/search/repositories?per_page=1&q=${encodeURIComponent(q)}`,
        { headers: { accept: 'application/vnd.github+json' } });
      return cleanUrl((await res.json()).items?.[0]?.html_url);
    } catch { return null; }
  });
}

const looksLikeRepo = r => r.kind === 'repo' || /^[\w.-]+\/[\w.-]+$/.test(String(r.name || '').trim());

// Fill url for each resource that has none (at most MAX_PER_ENTRY lookups). Mutates and returns the list.
export async function resolveLinks(resources, { search = duckSearch, gh = githubSearch, wiki = wikidataSearch, max = MAX_PER_ENTRY } = {}) {
  let n = 0;
  for (const r of resources || []) {
    if (r.url || !r.name || n >= max) continue;
    n++;
    let url = null;
    if (looksLikeRepo(r)) url = cleanUrl(await gh(r.name));
    if (!url) url = cleanUrl(await search(queryFor(r)));
    if (!url && !looksLikeRepo(r)) url = cleanUrl(await wiki(String(r.name).trim().slice(0, 100)));
    r.url = url;
  }
  return resources;
}
