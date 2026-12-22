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
for (const [col, type] of [['handle', 'TEXT'], ['kind', 'TEXT'], ['entry', 'TEXT'], ['skip_reason', 'TEXT'], ['attempts', 'INTEGER NOT NULL DEFAULT 0'], ['media', 'TEXT']]) {
  if (!have.has(col)) db.exec(`ALTER TABLE reels ADD COLUMN ${col} ${type}`);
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
export const insert = (id, url) => db.prepare('INSERT OR IGNORE INTO reels (id, url, step) VALUES (?, ?, ?)').run(id, url, 'triage').changes > 0;
// From the Saved-list import, which already knows the caption and creator.
export const insertSaved = r => db.prepare(`INSERT OR IGNORE INTO reels (id, url, step, caption, creator, handle, upload_date, media)
  VALUES (?, ?, 'triage', ?, ?, ?, ?, ?)`).run(r.id, r.url, r.caption ?? '', r.creator || null, r.handle || null, r.upload_date || null, r.media || null).changes > 0;
export const remove = id => db.prepare('DELETE FROM reels WHERE id = ?').run(id).changes > 0;

export function counts() {
  const out = { waiting: 0, working: 0, done: 0, skipped: 0, failed: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM reels GROUP BY status').all()) {
    out[{ queued: 'waiting', processing: 'working' }[r.status] || r.status] = r.n;
  }
  return out;
}

export function publicRow(r) {
  if (!r) return r;
  return {
    id: r.id, url: r.url, status: r.status, step: r.step, error: r.error, title: r.title, creator: r.creator, handle: r.handle,
    upload_date: r.upload_date, duration: r.duration, kind: r.kind, media: r.media, skip_reason: r.skip_reason, added_at: r.added_at,
    entry: r.entry ? JSON.parse(r.entry) : null,
  };
}
export const list = () => db.prepare('SELECT * FROM reels ORDER BY rowid').all().map(publicRow);
