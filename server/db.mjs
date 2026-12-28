// SQLite storage (node:sqlite, no extra dependency). One row per saved reel.
// Each post moves through stages: triage → download → perceive → analyze → done (or skipped / failed).
// media: 'video', 'images' (photo or carousel) or NULL (not known yet).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { config, paths } from './config.mjs';

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(paths.db);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS reels (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued',
  step        TEXT,
  error       TEXT,
  force       INTEGER NOT NULL DEFAULT 0,
  title       TEXT,
  creator     TEXT,
  upload_date TEXT,
  duration    REAL,
  caption     TEXT,
  added_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS reels_status ON reels(status);
`);
// Columns added after the first version.
const have = new Set(db.prepare('PRAGMA table_info(reels)').all().map(c => c.name));
for (const [col, type] of [['handle', 'TEXT'], ['kind', 'TEXT'], ['entry', 'TEXT'], ['skip_reason', 'TEXT'], ['attempts', 'INTEGER NOT NULL DEFAULT 0'], ['media', 'TEXT'], ['likes', 'INTEGER'],
  ['account', 'INTEGER'], ['code', 'TEXT'], ['prio', 'REAL'], ['collection', 'TEXT']]) {
  if (!have.has(col)) db.exec(`ALTER TABLE reels ADD COLUMN ${col} ${type}`);
}
// Each Instagram account has its own library: reels.account points here. status 'running' keeps its
// automation going (auto-sync and processing); 'draft' keeps the library as it is, with nothing running.
// ig_id is Instagram's numeric id for the handle: every sync checks the browser is logged in as that account.
db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  handle      TEXT NOT NULL UNIQUE,
  ig_id       TEXT,
  full_name   TEXT,
  browser     TEXT NOT NULL DEFAULT 'chrome',
  profile     TEXT,
  status      TEXT NOT NULL DEFAULT 'running',
  interests   TEXT,
  last_sync_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
-- The Saved list as last read, for picking posts by hand. sk: higher = saved more recently.
CREATE TABLE IF NOT EXISTS saved (
  account   INTEGER NOT NULL,
  code      TEXT NOT NULL,
  sk        REAL NOT NULL,
  url       TEXT NOT NULL,
  caption   TEXT,
  creator   TEXT,
  handle    TEXT,
  date      TEXT,
  media     TEXT,
  likes     INTEGER,
  thumb     TEXT,
  listed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (account, code)
);
CREATE INDEX IF NOT EXISTS reels_account ON reels(account, status);
`);
// Accounts on several sites: platform is 'instagram', 'x' or 'reddit', and a handle is unique per site (the same
// person often uses one name everywhere). Older databases had handle UNIQUE on its own: rebuild once, keeping ids.
// sources: what to read (X: bookmarks and chosen lists). feed: unused (kept so older databases need no change).
{
  const cols = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(c => c.name));
  if (!cols.has('platform')) {
    db.exec(`BEGIN;
      CREATE TABLE accounts_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL DEFAULT 'instagram', handle TEXT NOT NULL, ig_id TEXT, full_name TEXT,
        browser TEXT NOT NULL DEFAULT 'chrome', profile TEXT, status TEXT NOT NULL DEFAULT 'running', interests TEXT, last_sync_at TEXT,
        sources TEXT, feed TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), UNIQUE (platform, handle));
      INSERT INTO accounts_v2 (id, handle, ig_id, full_name, browser, profile, status, interests, last_sync_at, created_at)
        SELECT id, handle, ig_id, full_name, browser, profile, status, interests, last_sync_at, created_at FROM accounts;
      DROP TABLE accounts; ALTER TABLE accounts_v2 RENAME TO accounts; COMMIT;`);
  }
}
// One row per digest that was delivered; the latest period_end is where the next digest starts.
db.exec(`
CREATE TABLE IF NOT EXISTS digests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  sent_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  period_start TEXT,
  period_end   TEXT NOT NULL,
  channel      TEXT NOT NULL,
  reel_count   INTEGER NOT NULL,
  doc_path     TEXT
);
`);
// Anything interrupted mid-stage goes back to waiting for that stage. Called by the worker when it
// starts, so scripts that only read the library (the digest) don't touch reels another process is working on.
export const requeueInterrupted = () => db.exec(`UPDATE reels SET status = 'queued' WHERE status = 'processing'`);

export const STAGES = ['triage', 'download', 'perceive', 'analyze'];
const COLUMNS = new Set(['url', 'status', 'step', 'error', 'force', 'title', 'creator', 'handle', 'upload_date', 'duration',
  'caption', 'kind', 'entry', 'skip_reason', 'attempts']);

export function update(id, fields) {
  const keys = Object.keys(fields).filter(k => COLUMNS.has(k));
  if (!keys.length) return;
  const vals = keys.map(k => { const v = fields[k]; return v && typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? +v : v ?? null; });
  db.prepare(`UPDATE reels SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`).run(...vals, id);
}

export const get = id => db.prepare('SELECT * FROM reels WHERE id = ?').get(id);
// Next reel waiting for a stage. Newest saves first (they were added in Saved-list order).
export const nextFor = stage => db.prepare(`SELECT * FROM reels WHERE status = 'queued' AND COALESCE(step, 'triage') = ? ORDER BY rowid LIMIT 1`).get(stage);
// The same post can be saved by two of your accounts, so the row id gets the account number when needed.
export const findCode = (account, code) => db.prepare('SELECT * FROM reels WHERE account = ? AND COALESCE(code, id) = ?').get(account, code);
const freeId = (account, code) => (db.prepare('SELECT 1 FROM reels WHERE id = ?').get(code) ? `${code}-a${account}` : code);
const topPrio = account => (db.prepare('SELECT MAX(prio) m FROM reels WHERE account = ?').get(account)?.m ?? 0);
// A link pasted by hand goes to the front of that account's queue.
export function insert(code, url, account) {
  if (findCode(account, code)) return false;
  db.prepare('INSERT INTO reels (id, url, step, account, code, prio) VALUES (?, ?, ?, ?, ?, ?)').run(freeId(account, code), url, 'triage', account, code, topPrio(account) + 1);
  return true;
}
// From the Saved-list import, which already knows the caption and creator.
export function insertSaved(r) {
  if (findCode(r.account, r.code)) return false;
  db.prepare(`INSERT INTO reels (id, url, step, caption, creator, handle, upload_date, media, likes, account, code, prio)
    VALUES (?, ?, 'triage', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(freeId(r.account, r.code), r.url, r.caption ?? '', r.creator || null, r.handle || null,
    r.upload_date || null, r.media || null, r.likes ?? null, r.account, r.code, r.prio ?? 0);
  return true;
}
// Like counts change; refresh them whenever the Saved list is read again.
export const setLikes = (account, code, likes) => db.prepare('UPDATE reels SET likes = ? WHERE account = ? AND COALESCE(code, id) = ?').run(likes, account, code);
export const remove = id => db.prepare('DELETE FROM reels WHERE id = ?').run(id).changes > 0;

const blank = () => ({ waiting: 0, working: 0, done: 0, skipped: 0, failed: 0 });
const label = s => ({ queued: 'waiting', processing: 'working' }[s] || s);
export function counts(account) {
  const out = blank();
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM reels WHERE account = ? GROUP BY status').all(account ?? -1)) out[label(r.status)] = r.n;
  return out;
}
export function countsByAccount() {
  const out = {};
  for (const r of db.prepare('SELECT account, status, COUNT(*) n FROM reels GROUP BY account, status').all()) (out[r.account] ||= blank())[label(r.status)] = r.n;
  return out;
}

export function publicRow(r) {
  if (!r) return r;
  return {
    id: r.id, account: r.account ?? null, code: r.code ?? r.id, caption: r.caption ? String(r.caption).slice(0, 240) : '', url: r.url, status: r.status, step: r.step, error: r.error, title: r.title, creator: r.creator, handle: r.handle,
    upload_date: r.upload_date, duration: r.duration, kind: r.kind, media: r.media, skip_reason: r.skip_reason, added_at: r.added_at, likes: r.likes ?? null, collection: r.collection ?? null,
    entry: r.entry ? JSON.parse(r.entry) : null,
  };
}
// One account's library, in the order it will be read: newest saves first.
export const list = account => db.prepare('SELECT * FROM reels WHERE account = ? ORDER BY prio DESC, rowid').all(account ?? -1).map(publicRow);
export const listAll = () => db.prepare('SELECT * FROM reels ORDER BY prio DESC, rowid').all().map(publicRow);
