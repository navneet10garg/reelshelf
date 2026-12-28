// One report for launch numbers: website visits and clicks (GoatCounter), downloads, clones, stars and
// referrers (GitHub). Each run adds a snapshot to data/stats.jsonl, because GitHub keeps traffic for 14 days only.
//   npm run stats
// GitHub numbers use the GitHub CLI login (traffic needs push access). Website numbers need a GoatCounter
// API key in .env: GOATCOUNTER_API_KEY=...  (goatcounter.com > your name > API, read-only "Read statistics").
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { REPO, STATS_CODE } from '../server/repo.mjs';

const slug = REPO.replace('https://github.com/', '');
const gh = path => { try { return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; } };
const n = v => (v ?? 0).toLocaleString('en');
const snap = { at: new Date().toISOString() };
const line = (label, value) => console.log(`  ${label.padEnd(30)} ${value}`);

console.log(`\nGitHub · ${slug}`);
const repo = gh(`repos/${slug}`);
if (!repo) console.log('  Not readable. Is the GitHub CLI logged in, and is the repository pushed?');
else {
  Object.assign(snap, { stars: repo.stargazers_count, forks: repo.forks_count, watchers: repo.subscribers_count, issues: repo.open_issues_count });
  line('Stars', n(repo.stargazers_count)); line('Forks', n(repo.forks_count)); line('Watching', n(repo.subscribers_count)); line('Open issues', n(repo.open_issues_count));
  const releases = gh(`repos/${slug}/releases?per_page=100`) || [];
  const dl = releases.flatMap(r => r.assets.map(a => ({ tag: r.tag_name, name: a.name, count: a.download_count })));
  snap.downloads = dl.reduce((s, a) => s + a.count, 0);
  line('Installer downloads, all time', `${n(snap.downloads)}${dl.length ? '' : ' (no release yet: npm run release)'}`);
  for (const a of dl.slice(0, 5)) line(`  ${a.tag} ${a.name}`, n(a.count));
  const views = gh(`repos/${slug}/traffic/views`), clones = gh(`repos/${slug}/traffic/clones`);
  if (views) { snap.views14 = views.count; snap.viewers14 = views.uniques; line('Repo page views, 14 days', `${n(views.count)} (${n(views.uniques)} people)`); }
  if (clones) { snap.clones14 = clones.count; snap.cloners14 = clones.uniques; line('Clones, 14 days', `${n(clones.count)} (${n(clones.uniques)} people)`); }
  const refs = gh(`repos/${slug}/traffic/popular/referrers`) || [];
  if (refs.length) { console.log('  Sites sending people to the repo, 14 days'); for (const r of refs.slice(0, 8)) line(`  ${r.referrer}`, `${n(r.count)} (${n(r.uniques)} people)`); }
}

console.log(`\nWebsite · GoatCounter${STATS_CODE ? ` (${STATS_CODE})` : ''}`);
const key = process.env.GOATCOUNTER_API_KEY;
if (!STATS_CODE) console.log('  No site code yet. Put it in package.json "reelshelf": { "goatcounter": "<code>" }.');
else if (!key) console.log(`  Add GOATCOUNTER_API_KEY to .env to read numbers here, or open https://${STATS_CODE}.goatcounter.com`);
else {
  const base = `https://${STATS_CODE}.goatcounter.com/api/v0`;
  const start = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 13) + ':00:00Z';
  const gc = async path => {
    const r = await fetch(`${base}${path}${path.includes('?') ? '&' : '?'}start=${start}`, { headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error(`GoatCounter ${r.status} on ${path}`);
    return r.json();
  };
  try {
    const [total, hits, refs] = await Promise.all([gc('/stats/total'), gc('/stats/hits?limit=100'), gc('/stats/toprefs?limit=10')]);
    snap.visits30 = total.total; snap.events30 = total.total_events;
    line('Visits, 30 days', n(total.total));
    const events = (hits.hits || []).filter(h => h.event);
    snap.clicks = Object.fromEntries(events.map(h => [h.path, h.count]));
    if (events.length) { console.log('  Clicks, 30 days'); for (const h of events) line(`  ${h.path}`, n(h.count)); }
    if (refs.stats?.length) { console.log('  Where visitors came from (tagged links and sites), 30 days'); for (const r of refs.stats) line(`  ${r.name || '(direct)'}`, n(r.count)); }
  } catch (e) { console.log(`  ${e.message}. Check GOATCOUNTER_API_KEY.`); }
}

if (Object.keys(snap).length > 1) {
  mkdirSync('data', { recursive: true });
  appendFileSync('data/stats.jsonl', JSON.stringify(snap) + '\n');
  console.log('\nSaved this snapshot to data/stats.jsonl (stays on this computer).');
}
console.log('');
