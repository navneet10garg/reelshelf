// Daily digest from the command line (the app can also send it on a schedule: Settings → Daily digest).
//   npm run digest                 write data/digests/YYYY-MM-DD.md (+ .html) and send it
//   npm run digest -- --dry-run    print what would be sent; send nothing, record nothing
//   npm run digest -- --since 2026-12-01T00:00:00Z   start from a given time instead of the last digest
import { runDigest } from '../server/digest-run.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
if (args.includes('--since') && !(since && !Number.isNaN(Date.parse(since)))) {
  console.error('--since needs a date or time, e.g. --since 2026-12-01 or --since 2026-12-01T08:00:00Z');
  process.exit(2);
}
const r = await runDigest({ dryRun, since });
if (dryRun && r.preview) {
  for (const ch of ['slack', 'whatsapp']) {
    const msgs = r.preview[ch];
    console.log(`\n===== ${ch}${r.channels.includes(ch) ? '' : ' (not configured)'}: ${msgs.length} message(s) =====`);
    msgs.forEach((m, i) => console.log(`--- ${ch} ${i + 1}/${msgs.length} (${m.length} chars) ---\n${m}`));
  }
  console.log(`\n===== email${r.channels.includes('email') ? '' : ' (not configured)'}: the full document, subject "${r.preview.email[0]}" =====`);
  console.log('\n[digest] dry run: nothing sent, nothing recorded');
}
process.exit(Object.keys(r.errors).length ? 1 : 0);
