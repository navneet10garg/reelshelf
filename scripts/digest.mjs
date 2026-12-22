// Daily digest: every reel that finished since the last digest, as a document with all its links,
// delivered to Slack and/or WhatsApp when configured.
//   npm run digest                 write data/digests/YYYY-MM-DD.md (+ .html) and send it
//   npm run digest -- --dry-run    print what would be sent; send nothing, record nothing
//   npm run digest -- --since 2026-12-01T00:00:00Z   start from a given time instead of the last digest
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { config, paths, ROOT } from '../server/config.mjs';
import { db, publicRow } from '../server/db.mjs';
import { buildDigest, capMessages } from '../server/digest.mjs';
import { channels, sendSlack, sendWhatsApp } from '../server/deliver.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const sinceArg = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
if (args.includes('--since') && !(sinceArg && !Number.isNaN(Date.parse(sinceArg)))) {
  console.error('--since needs a date or time, e.g. --since 2026-12-01 or --since 2026-12-01T08:00:00Z');
  process.exit(2);
}
const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z'); // same format as updated_at

const last = db.prepare('SELECT MAX(period_end) AS t FROM digests').get().t;
const periodStart = sinceArg ? iso(new Date(sinceArg)) : last || '';
const periodEnd = iso(new Date());
const rows = db.prepare(`SELECT * FROM reels WHERE status = 'done' AND entry IS NOT NULL AND updated_at > ? AND updated_at <= ?
  ORDER BY updated_at`).all(periodStart, periodEnd).map(publicRow);

console.log(`[digest] ${rows.length} reel(s) finished ${periodStart ? `since ${periodStart}` : '(first digest: whole library)'}`);
if (!rows.length) { console.log('[digest] nothing new; no document written'); process.exit(0); }

const d = buildDigest(rows);
mkdirSync(paths.digests, { recursive: true, mode: 0o700 });
let base = join(paths.digests, dryRun ? `${d.day}.preview` : d.day);
for (let n = 2; !dryRun && existsSync(`${base}.md`); n++) base = join(paths.digests, `${d.day}-${n}`);
writeFileSync(`${base}.md`, d.markdown);
writeFileSync(`${base}.html`, d.html);
const doc = `${base}.md`;
console.log(`[digest] ${d.items.length} reels, ${d.links.length} unique links → ${doc} (and .html)`);

const where = `Full digest: ${relative(ROOT, doc)} on your ReelShelf machine.`;
const plan = { slack: d.slack, whatsapp: capMessages(d.whatsapp, config.whatsappMaxMessages, where) };
const active = channels();

if (dryRun) {
  for (const ch of ['slack', 'whatsapp']) {
    const msgs = plan[ch];
    console.log(`\n===== ${ch}${active.includes(ch) ? '' : ' (not configured)'}: ${msgs.length} message(s), longest ${Math.max(...msgs.map(m => m.length))} chars =====`);
    msgs.forEach((m, i) => console.log(`--- ${ch} ${i + 1}/${msgs.length} (${m.length} chars) ---\n${m}`));
  }
  console.log('\n[digest] dry run: nothing sent, nothing recorded');
  process.exit(0);
}

if (!active.length) console.log('[digest] no channel configured (SLACK_WEBHOOK_URL or Twilio WhatsApp); document only');
const sent = [];
let failed = false;
for (const ch of active) {
  try {
    await (ch === 'slack' ? sendSlack : sendWhatsApp)(plan[ch]);
    sent.push(ch);
    console.log(`[digest] sent to ${ch}: ${plan[ch].length} message(s)`);
  } catch (e) {
    failed = true;
    console.error(`[digest] ${ch} failed: ${e.message}`);
  }
}
// Record the digest unless every configured channel failed, so the next run picks these reels up again.
if (!active.length || sent.length) {
  db.prepare('INSERT INTO digests (period_start, period_end, channel, reel_count, doc_path) VALUES (?, ?, ?, ?, ?)')
    .run(periodStart || null, periodEnd, sent.length ? sent.join(',') : 'file', d.items.length, doc);
}
process.exit(failed ? 1 : 0);
