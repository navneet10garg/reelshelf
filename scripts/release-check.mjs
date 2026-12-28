// Run before making the repository public or pushing: npm run check:release
// Checks what a stranger would get from the install line, and that nothing personal ships with the code.
// Read-only: it never commits, pushes or changes a file.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { REPO, STATS_URL } from '../server/repo.mjs';

const root = new URL('..', import.meta.url).pathname;
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// 1. Everything the installer needs is committed.
const dirty = git('status', '--porcelain').split('\n').filter(Boolean);
check('Every change is committed', !dirty.length, dirty.length ? `${dirty.length} files are changed or new (git status)` : '');

// 2. The repository can be cloned by someone who isn't logged in.
const ls = spawnSync('git', ['-c', 'credential.helper=', 'ls-remote', `${REPO}.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', timeout: 20000 });
check('The repository is public', ls.status === 0, ls.status === 0 ? REPO : `${REPO} can't be read without logging in (private, or not pushed yet)`);

// 3. Nothing personal in the files that would be published.
const files = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(f => f && existsSync(join(root, f)) && statSync(join(root, f)).size < 2e6);
const handles = new Set();
for (const dir of ['data', ...(existsSync(join(root, '.try')) ? readdirSync(join(root, '.try')).map(d => `.try/${d}`) : [])]) {
  const db = join(root, dir, 'reelshelf.db');
  if (!existsSync(db)) continue;
  try { for (const r of new DatabaseSync(db, { readOnly: true }).prepare('SELECT handle, ig_id FROM accounts').all()) { if (!/^example\./.test(r.handle)) handles.add(r.handle); if (r.ig_id) handles.add(r.ig_id); } } catch {}
}
const SECRET = /(sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const EMAIL = /[A-Za-z0-9._%+-]+@(?!example\.|anthropic\.com|users\.noreply)[A-Za-z0-9.-]+\.[a-z]{2,}/;
const hits = [];
for (const f of files) {
  if (/(^|\/)(\.env|settings\.json|.*\.db(-.*)?)$/.test(f)) { hits.push(`${f}: a private file would be published`); continue; }
  let t; try { t = readFileSync(join(root, f), 'utf8'); } catch { continue; }
  if (t.includes('\u0000')) continue;
  if (SECRET.test(t)) hits.push(`${f}: looks like an API key or token`);
  const m = t.match(EMAIL); if (m && !/noreply|example|^you@|^name@/.test(m[0])) hits.push(`${f}: email address ${m[0]}`);
  for (const h of handles) if (h.length > 3 && new RegExp(`\\b${h.replace(/[.]/g, '\\.')}\\b`, 'i').test(t)) hits.push(`${f}: your account ${h}`);
}
check('No personal data, keys or private files', !hits.length, hits.slice(0, 12).join('\n      '));

// 3b. Everything ever committed, not just the current files: a removed file stays readable in the history.
const history = execFileSync('git', ['log', '--all', '-p', '--no-color'], { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const past = [];
if (SECRET.test(history)) past.push('an API key or token appears in an earlier commit');
for (const h of handles) if (h.length > 3 && new RegExp(`\\b${h.replace(/[.]/g, '\\.')}\\b`, 'i').test(history)) past.push(`your account ${h} appears in an earlier commit`);
const everFiles = git('log', '--all', '--name-only', '--format=').split('\n').filter(f => /(^|\/)(\.env|settings\.json|[^/]*\.db(-.*)?)$|^(data|\.try|media|thumbs|work)\//.test(f));
if (everFiles.length) past.push(`private files were committed once: ${[...new Set(everFiles)].slice(0, 5).join(', ')}`);
check('No personal data in the git history', !past.length, past.join('\n      '));

// 4. The website is built and complete.
const docs = existsSync(join(root, 'docs/index.html')) ? readFileSync(join(root, 'docs/index.html'), 'utf8') : '';
check('Website built into docs/', !!docs && !docs.includes('{{'), docs ? '' : 'run npm run site');

// 5. Tests pass.
const t = spawnSync('node', ['--test'], { cwd: root, encoding: 'utf8' });
check('Website counts visits (GoatCounter)', !!STATS_URL && !!docs && docs.includes(STATS_URL), STATS_URL ? (docs?.includes(STATS_URL) ? STATS_URL : 'run npm run site') : 'set package.json "reelshelf": { "goatcounter": "<site code>" }, then npm run site');
check('Tests pass', t.status === 0, (t.stdout.match(/ℹ (pass|fail) \d+/g) || []).join(', '));

for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `\n      ${r.detail}` : ''}`);
const bad = results.filter(r => !r.ok).length;
console.log(bad ? `\n${bad} to fix before the install line works for other people.` : '\nReady to publish.');
process.exit(bad ? 1 : 0);
