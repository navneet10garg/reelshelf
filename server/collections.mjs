// Collections: the whole library (every account, every site) sorted into a handful of named shelves, like
// "AI agents" or "Strength and mobility". One cheap AI call reads only the library's vocabulary (each note's
// field and topics, with counts, plus a few titles) and names 4-10 collections, each with the fields and topics
// that belong to it. Every note is then filed by matching its own field and topics: no AI call per post.
// New notes are filed the moment they finish; when too many land nowhere, the collections are drawn again.
// Without a working AI the collections come from the notes' own fields, so the shelf always works.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config, paths } from './config.mjs';
import { db } from './db.mjs';
import { getState, setState } from './settings.mjs';

export const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOP = new Set(['and', 'the', 'of', 'for', 'a', 'to', 'in', 'on', 'with', 'your', 'how']);
const words = s => norm(s).split(' ').filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ies)$/, 'y').replace(/(?<!s)s$/, ''));
export const slug = s => norm(s).replace(/ /g, '-').slice(0, 40) || 'misc';

// How well one note fits one collection: an exact field or topic counts most, shared words a little.
export function score(entry, c) {
  const field = norm(entry?.field), topics = (entry?.topics || []).map(norm);
  const cf = new Set((c.fields || []).map(norm)), ct = new Set((c.topics || []).map(norm));
  let s = 0;
  if (field && cf.has(field)) s += 3;
  for (const t of topics) if (ct.has(t)) s += 2;
  const bag = new Set([...cf, ...ct, norm(c.name)].flatMap(words));
  for (const w of new Set([...words(field), ...topics.flatMap(words)])) if (bag.has(w)) s += 0.5;
  return s;
}
export function fileNote(entry, cols) {
  let best = null, top = 0.99; // a single shared word is not enough
  for (const c of cols || []) { const s = score(entry, c); if (s > top) { top = s; best = c.id; } }
  return best;
}

export const current = () => getState('collections') || null;
const doneRows = () => db.prepare(`SELECT id, entry, collection FROM reels WHERE status = 'done' AND entry IS NOT NULL`).all()
  .map(r => ({ id: r.id, collection: r.collection, entry: (() => { try { return JSON.parse(r.entry); } catch { return null; } })() })).filter(r => r.entry);

// File every finished note again (after the collections change).
export function refile(cols = current()?.items) {
  const set = db.prepare('UPDATE reels SET collection = ? WHERE id = ?');
  for (const r of doneRows()) { const c = fileNote(r.entry, cols); if (c !== r.collection) set.run(c, r.id); }
}
// File one note that just finished. Returns its collection id (or null).
export function fileOne(id) {
  const r = db.prepare('SELECT entry FROM reels WHERE id = ?').get(id);
  if (!r?.entry) return null;
  const c = fileNote(JSON.parse(r.entry), current()?.items);
  db.prepare('UPDATE reels SET collection = ? WHERE id = ?').run(c, id);
  return c;
}

// The vocabulary the AI sees: fields and topics with how often each appears, and up to 40 titles.
export function vocabulary(rows) {
  const f = new Map(), t = new Map();
  for (const { entry: e } of rows) {
    if (e.field) f.set(e.field.trim(), (f.get(e.field.trim()) || 0) + 1);
    for (const x of e.topics || []) { const k = norm(x); if (k) t.set(k, (t.get(k) || 0) + 1); }
  }
  const sort = m => [...m].sort((a, b) => b[1] - a[1]);
  return { fields: sort(f), topics: sort(t).slice(0, 160), titles: rows.slice(-40).map(r => r.entry.title).filter(Boolean) };
}

export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['collections'],
  properties: { collections: { type: 'array', minItems: 2, maxItems: 10, items: {
    type: 'object', additionalProperties: false, required: ['name', 'blurb', 'fields', 'topics'],
    properties: { name: { type: 'string' }, blurb: { type: 'string' }, fields: { type: 'array', items: { type: 'string' } }, topics: { type: 'array', items: { type: 'string' } } } } } },
};
export function prompt(v, n) {
  return `You organise a personal reading library of ${n} short notes made from saved social posts.
Group it into collections someone would browse, like shelves in a bookshop.

Rules:
- 4 to 10 collections (fewer for a small library). Each should hold at least 3 notes when possible.
- Names: 1 to 3 plain words a person would use, sentence case, no emoji, no punctuation except "&". Examples: "AI agents", "Strength & mobility", "Startup ideas", "Home cooking".
- blurb: one short line (under 70 characters) saying what is inside, written to the reader.
- fields and topics: copy them exactly from the lists below. Every field and every topic that appears 2 or more times must go in exactly one collection. Put near-duplicates (like "Startups & business" and "Business & startups") together.
- Don't make a collection called "Other", "Misc" or "General".

Fields (with counts):
${v.fields.map(([k, c]) => `- ${k} (${c})`).join('\n') || '- none'}

Topics (with counts):
${v.topics.map(([k, c]) => `- ${k} (${c})`).join('\n') || '- none'}

Some note titles, for context:
${v.titles.map(t => `- ${t}`).join('\n')}

Reply with JSON only.`;
}

// Clean up what the AI returned: real names, unique ids, only fields/topics that exist.
export function check(raw, v) {
  const known = new Set([...v.fields.map(([k]) => norm(k)), ...v.topics.map(([k]) => norm(k))]);
  const out = [], ids = new Set();
  for (const c of raw?.collections || []) {
    const name = String(c.name || '').replace(/[^\p{L}\p{N}&' -]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 32);
    if (!name || /^(other|misc|miscellaneous|general|everything else)$/i.test(name)) continue;
    let id = slug(name); while (ids.has(id)) id += '-2'; ids.add(id);
    const fields = (c.fields || []).map(String).filter(x => known.has(norm(x))).slice(0, 20);
    const topics = (c.topics || []).map(norm).filter(x => known.has(x)).slice(0, 60);
    if (!fields.length && !topics.length) continue;
    out.push({ id, name: name[0].toUpperCase() + name.slice(1), blurb: String(c.blurb || '').trim().slice(0, 90), fields, topics });
  }
  return out.length >= 2 ? out : null;
}

// Without AI: one collection per family of fields (fields sharing a main word are one family).
export function fallback(v) {
  const fam = [];
  for (const [f, n] of v.fields) {
    const w = words(f);
    const g = fam.find(x => w.some(y => x.words.has(y)));
    if (g) { g.fields.push(f); g.n += n; w.forEach(y => g.words.add(y)); } else fam.push({ name: f, fields: [f], n, words: new Set(w) });
  }
  const ids = new Set();
  return fam.filter(g => g.n >= 2).sort((a, b) => b.n - a.n).slice(0, 8).map(g => {
    let id = slug(g.name); while (ids.has(id)) id += '-2'; ids.add(id);
    return { id, name: g.name, blurb: '', fields: g.fields, topics: [] };
  });
}

let busy = false;
export const isBusy = () => busy;
// Draw the collections again from the whole library. ask: llm.ask. Renames the owner made are kept.
export async function organize(ask, { log = () => {} } = {}) {
  if (busy) return current();
  busy = true;
  try {
    const rows = doneRows();
    if (rows.length < 3) return current();
    const v = vocabulary(rows);
    let items = null, by = 'ai';
    try {
      const dir = join(paths.work, '_collections'); mkdirSync(dir, { recursive: true, mode: 0o700 });
      const raw = await ask({ task: 'triage', prompt: prompt(v, rows.length), schema: SCHEMA, model: config.triageModel, cwd: dir, timeoutMs: 3 * 60 * 1000 });
      items = check(raw, v);
    } catch (e) { log(`[collections] AI unavailable: ${e.message.slice(0, 120)}`); }
    if (!items) { items = fallback(v); by = 'fields'; }
    const names = current()?.names || {};
    const saved = { at: new Date().toISOString(), by, basis: rows.length, items, names };
    setState('collections', saved);
    refile(items);
    log(`[collections] ${items.length} collections from ${rows.length} notes (${by})`);
    return saved;
  } finally { busy = false; }
}

// Should the collections be drawn again? None yet (and enough notes), or many notes filed nowhere,
// or the library has grown by half since they were drawn.
export function stale() {
  const rows = doneRows(), c = current();
  if (rows.length < 6) return false;
  if (!c) return true;
  const loose = rows.filter(r => !r.collection).length;
  return loose >= Math.max(6, rows.length * 0.2) || rows.length >= c.basis * 1.5 + 4;
}

export function rename(id, name) {
  const c = current();
  if (!c?.items.some(x => x.id === id)) return null;
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 32);
  const names = { ...(c.names || {}) };
  if (clean) names[id] = clean; else delete names[id];
  setState('collections', { ...c, names });
  return clean;
}

// What the app shows: each collection with its note count, newest first in each, and which accounts fill it.
export function overview() {
  const c = current();
  if (!c) return { items: [], at: null, busy };
  const rows = db.prepare(`SELECT collection, account, COUNT(*) n FROM reels WHERE status = 'done' AND entry IS NOT NULL GROUP BY collection, account`).all();
  const items = c.items.map(x => {
    const mine = rows.filter(r => r.collection === x.id);
    return { id: x.id, name: c.names?.[x.id] || x.name, blurb: x.blurb, count: mine.reduce((s, r) => s + r.n, 0), accounts: mine.map(r => r.account) };
  }).filter(x => x.count).sort((a, b) => b.count - a.count);
  const loose = rows.filter(r => !r.collection).reduce((s, r) => s + r.n, 0);
  return { items, loose, at: c.at, by: c.by, busy };
}
