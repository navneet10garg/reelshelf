// Builds the example library into DATA_DIR (default .try/demo): made-up notes across cooking, fitness, travel and money,
// each with a cover frame drawn from demo/frame.html. Used by `npm run try:demo`; never touches a real library.
//   DATA_DIR=.try/demo node scripts/seed-demo.mjs
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

process.env.DATA_DIR ||= resolve(new URL('..', import.meta.url).pathname, '.try/demo');
const { paths } = await import('../server/config.mjs');
const store = await import('../server/db.mjs');
const accounts = await import('../server/accounts.mjs');
const { NOTES, SKIPPED } = await import('../demo/notes.mjs');

if (store.db.prepare('SELECT COUNT(*) n FROM reels').get().n) { console.log('Example library already built.'); process.exit(0); }
const a = accounts.create({ handle: 'example.library', fullName: 'Example library', browser: 'chrome' });
accounts.setInterests(a.id, ['Cooking & recipes', 'Fitness & health', 'Travel', 'Money & investing', 'Books & reading', 'Shopping & deals']);

// Covers: one 9:16 frame per note, rendered by headless Chrome from the template, saved as JPEG.
const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const tpl = readFileSync(new URL('../demo/frame.html', import.meta.url), 'utf8');
const tmp = join(tmpdir(), `rs-demo-${process.pid}`); mkdirSync(tmp, { recursive: true });
const esc = s => s.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
function cover(n) {
  if (!chrome) return [];
  const html = join(tmp, `${n.code}.html`), png = join(tmp, `${n.code}.png`), dir = join(paths.media, n.code), out = join(dir, '01_t2.0.jpg');
  writeFileSync(html, tpl.replace('HUE', n.hue).replace('HANDLE', esc(n.creator.handle)).replace('TEXT', esc(n.screen)).replace('FIELD', esc(n.field)));
  execFileSync(chrome, ['--headless=new', '--disable-gpu', `--user-data-dir=${join(tmp, 'profile')}`, '--hide-scrollbars', '--window-size=540,960',
    '--force-device-scale-factor=1', `--screenshot=${png}`, `file://${html}`], { stdio: 'ignore' });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', png, '--out', out], { stdio: 'ignore' });
  return ['01_t2.0.jpg'];
}

const day = i => new Date(Date.now() - (i * 2 + 1) * 864e5).toISOString().slice(0, 10);
const ins = store.db.prepare(`INSERT INTO reels (id, code, url, status, account, title, creator, handle, kind, caption, upload_date, entry, prio, media, skip_reason)
  VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'video', ?)`);
NOTES.forEach((n, i) => {
  const entry = { relevant: true, skip_reason: '', kind: n.kind, field: n.field, title: n.title, one_line: n.one_line, creator: n.creator,
    takeaways: n.takeaways, resources: n.resources.map(r => ({ code: null, note: '', ...r })), inspiration: [], key_frames: cover(n), topics: n.topics, example: true };
  ins.run(n.code, n.code, 'done', a.id, n.title, n.creator.name, n.creator.handle, n.kind, `${n.screen.replace(/\n/g, ' ')} · example post`, day(i), JSON.stringify(entry), 1000 - i, null);
  process.stdout.write('.');
});
SKIPPED.forEach(([code, caption, why], i) => ins.run(code, code, 'skipped', a.id, null, 'Example creator', 'example.creator', null, caption, day(i + 3), null, 500 - i, why));
rmSync(tmp, { recursive: true, force: true });
console.log(`\nExample library: ${NOTES.length} notes, ${SKIPPED.length} skipped saves.`);
