// X and Reddit: listings parse into saved-list rows, and accounts on different sites can share a handle without
// mixing libraries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'rs-src-'));
const accounts = await import('../server/accounts.mjs');
const x = await import('../server/x.mjs');
const reddit = await import('../server/reddit.mjs');

test('X: one row per post, media type from its files, text posts read as text', () => {
  const rows = x.parseLines([
    'P\t1790000000000000001\t0\tdevnotes\t"Dev Notes"\t2026-12-20\t420\t"The 5 VS Code extensions I use daily: https://example.com/list"',
    'P\t1790000000000000002\t1\tchef\t"Chef"\t2026-12-19\t10\t"15-minute dinner"',
    'F\t1790000000000000002\tmp4',
    'P\t1790000000000000003\t2\tlisbonwalks\t"Lisbon Walks"\t2026-12-18\t5\t"Six viewpoints"',
    'F\t1790000000000000003\tjpg', 'F\t1790000000000000003\tjpg',
    'P\t1790000000000000001\t0\tdevnotes\t"Dev Notes"\t2026-12-20\t420\t"duplicate from a List"',
  ]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.media), ['text', 'video', 'images']);
  assert.equal(rows[0].id, 'x-1790000000000000001');
  assert.equal(rows[0].url, 'https://x.com/devnotes/status/1790000000000000001');
  assert.match(rows[0].caption, /VS Code extensions/);
  assert.equal(rows[0].likes, 420);
});

test('X: Lists are added by their address; junk is refused', () => {
  assert.deepEqual(x.normalizeSources(['bookmarks', 'https://x.com/i/lists/123456']), ['bookmarks', 'list:123456']);
  assert.deepEqual(x.normalizeSources([]), ['bookmarks']);
  assert.throws(() => x.normalizeSources(['https://evil.example/']), /lists/);
});

test('Reddit: saved posts parse into rows with title, subreddit, body and outbound link', () => {
  const rows = reddit.parseLines([
    'P\tabc123\tpersonalfinance\tsaver\t2026-12-20\t812\t"How I built a simple budget that finally stuck"\t"Step 1: list fixed costs..."\t"https://www.reddit.com/r/personalfinance/comments/abc123/how_i_built/"\t/r/personalfinance/comments/abc123/how_i_built/',
    'P\tqqq111\tbooks\t[deleted]\t2026-12-18\t40\t"Books that changed how you think about habits"\t""\t"https://example.com/reading-list"\t/r/books/comments/qqq111/books_that/',
    'P\tabc123\tpersonalfinance\tsaver\t2026-12-20\t812\t"dup"\t""\t""\t/r/personalfinance/comments/abc123/x/',
    'junk line',
  ]);
  assert.deepEqual(rows.map(r => r.id), ['rd-abc123', 'rd-qqq111']);
  assert.equal(rows[0].url, 'https://www.reddit.com/r/personalfinance/comments/abc123/how_i_built/');
  assert.match(rows[0].caption, /^How I built a simple budget that finally stuck\n\nr\/personalfinance · u\/saver\n\nStep 1/);
  assert.doesNotMatch(rows[0].caption, /Link:/); // a link to Reddit itself is not an outbound link
  assert.match(rows[1].caption, /Link: https:\/\/example\.com\/reading-list$/);
  assert.doesNotMatch(rows[1].caption, /deleted/);
  assert.equal(rows[0].likes, 812);
  assert.ok(rows.every(r => r.media === 'text'));
});

test('Reddit: a username is required in the right shape', async () => {
  assert.match((await reddit.check({ handle: 'a' })).error, /Reddit username/);
});

test('the same handle on two sites is two separate accounts, and each keeps its own site', () => {
  const ig = accounts.create({ platform: 'instagram', handle: 'samename', igId: '1' });
  const xa = accounts.create({ platform: 'x', handle: 'samename', igId: '2' });
  assert.notEqual(ig.id, xa.id);
  assert.equal(accounts.byHandle('samename', 'x').id, xa.id);
  const rd = accounts.create({ platform: 'reddit', handle: 'samename', igId: 'samename' });
  assert.equal(accounts.byHandle('samename', 'reddit').id, rd.id);
  assert.equal(accounts.cookieSpec({ ...xa, browser: 'chrome' }, true), 'chrome/.x.com');
});

test('Windows: an npm .cmd launcher is read to find the script it runs', async () => {
  const { shimScript } = await import('../server/bin.mjs');
  const npm9 = '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
  assert.match(shimScript('C:\\Users\\a\\AppData\\Roaming\\npm\\claude.cmd', npm9).replace(/\\/g, '/'), /npm\/node_modules\/@anthropic-ai\/claude-code\/cli\.js$/);
  assert.equal(shimScript('C:\\x\\tool.cmd', '@echo off\r\ntool.exe %*'), null);
});
