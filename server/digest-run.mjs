// Builds the digest (every post that finished since the last one), writes it to data/digests/ and sends it
// to each configured channel. Used by the app's daily schedule, its "Send test" button and `npm run digest`.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { config, paths, ROOT } from './config.mjs';
import { db, publicRow } from './db.mjs';
import { buildDigest, capMessages } from './digest.mjs';
import * as collections from './collections.mjs';
import * as accounts from './accounts.mjs';
import { channels, sendSlack, sendWhatsApp, sendEmail } from './deliver.mjs';

const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z'); // same format as updated_at

// options: dryRun (write a preview, send nothing), since (ISO time), test (latest 5 entries, not recorded),
// only (one channel name, for a test send), log (function)
export async function runDigest({ dryRun = false, since = null, test = false, only = null, log = console.log } = {}) {
  const last = db.prepare('SELECT MAX(period_end) AS t FROM digests').get().t;
  const periodStart = since ? iso(new Date(since)) : last || '';
  const periodEnd = iso(new Date());
  const rows = test
    ? db.prepare(`SELECT * FROM reels WHERE status = 'done' AND entry IS NOT NULL ORDER BY updated_at DESC LIMIT 5`).all().map(publicRow)
    : db.prepare(`SELECT * FROM reels WHERE status = 'done' AND entry IS NOT NULL AND updated_at > ? AND updated_at <= ?
        ORDER BY updated_at`).all(periodStart, periodEnd).map(publicRow);
  const result = { count: rows.length, links: 0, doc: null, sent: [], errors: {}, channels: channels(), dryRun, test };
  log(`[digest] ${rows.length} post(s) ${test ? '(test: latest entries)' : periodStart ? `finished since ${periodStart}` : '(first digest: whole library)'}`);
  if (!rows.length) return result;

  const c = collections.current();
  const shelves = c ? Object.fromEntries(c.items.map(x => [x.id, c.names?.[x.id] || x.name])) : null;
  const sources = Object.fromEntries(accounts.all().map(a => [a.id, `${a.platform === 'x' ? 'X' : a.platform === 'reddit' ? 'Reddit' : 'Instagram'} (@${a.handle})`]));
  const d = buildDigest(rows, { every: config.digestEvery, shelves, sources });
  result.links = d.links.length;
  mkdirSync(paths.digests, { recursive: true, mode: 0o700 });
  let base = join(paths.digests, dryRun || test ? `${d.day}.${test ? 'test' : 'preview'}` : d.day);
  for (let n = 2; !dryRun && !test && existsSync(`${base}.md`); n++) base = join(paths.digests, `${d.day}-${n}`);
  writeFileSync(`${base}.md`, d.markdown);
  writeFileSync(`${base}.html`, d.html);
  result.doc = `${base}.md`;
  log(`[digest] ${d.items.length} posts, ${d.links.length} unique links → ${result.doc} (and .html)`);

  const where = `Full digest: ${relative(ROOT, result.doc)} on your Unsavely computer.`;
  const subject = `${test ? '[Test] ' : ''}${d.title}: ${d.items.length} saved post${d.items.length === 1 ? '' : 's'}`;
  const plan = { slack: d.slack, whatsapp: capMessages(d.whatsapp, config.whatsappMaxMessages, where), email: [subject] };
  result.plan = Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, v.length]));
  if (dryRun) { result.preview = plan; return result; }

  const active = result.channels.filter(c => !only || c === only);
  if (!active.length) log('[digest] no channel configured; document only');
  for (const ch of active) {
    try {
      if (ch === 'slack') await sendSlack(plan.slack);
      if (ch === 'whatsapp') await sendWhatsApp(plan.whatsapp);
      if (ch === 'email') await sendEmail({ subject, text: d.markdown, html: d.html });
      result.sent.push(ch);
      log(`[digest] sent to ${ch}`);
    } catch (e) {
      result.errors[ch] = e.message;
      log(`[digest] ${ch} failed: ${e.message}`);
    }
  }
  // Recorded unless every configured channel failed, so the next run picks these posts up again.
  if (!test && (!active.length || result.sent.length)) {
    db.prepare('INSERT INTO digests (period_start, period_end, channel, reel_count, doc_path) VALUES (?, ?, ?, ?, ?)')
      .run(periodStart || null, periodEnd, result.sent.length ? result.sent.join(',') : 'file', d.items.length, result.doc);
  }
  return result;
}
