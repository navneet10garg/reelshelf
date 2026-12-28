// The digest from the command line (the app can also send it on a schedule: Settings → Daily digest).
//   npm run digest                 write data/digests/YYYY-MM-DD.md (+ .html) and send it
//   npm run digest -- --dry-run    print what would be sent; send nothing, record nothing
//   npm run digest -- --since 2026-12-01T00:00:00Z   start from a given time instead of the last digest
import { runDigest } from '../server/digest-run.mjs';
import { config } from '../server/config.mjs';
import { isDue, localDate } from '../server/digest.mjs';
import { getState, setState } from '../server/settings.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
if (args.includes('--since') && !(since && !Number.isNaN(Date.parse(since)))) {
  console.error('--since needs a date or time, e.g. --since 2026-12-01 or --since 2026-12-01T08:00:00Z');
  process.exit(2);
}
// The daily schedule runs this with --scheduled: a weekly or fortnightly digest only goes out when it is due.
if (args.includes('--scheduled')) {
  if (!isDue({ every: config.digestEvery, day: config.digestDay, time: '00:00', lastDay: getState('lastDigestDay') })) { console.log(`[digest] not due yet (${config.digestEvery})`); process.exit(0); }
  setState('lastDigestDay', localDate());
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
