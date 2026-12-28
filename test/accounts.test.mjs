// Accounts keep libraries apart, saves are read newest first, and the free fit checks skip what can't become a note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'rs-acct-'));
const store = await import('../server/db.mjs');
const accounts = await import('../server/accounts.mjs');
const { remember } = await import('../server/instagram.mjs');
const { adReason, nothingToRead, shopLinks } = await import('../server/fit.mjs');
const { paths } = await import('../server/config.mjs');

const post = (id, extra = {}) => ({ id, items: 1, videos: 1, type: 'reel', username: 'c', fullname: 'C', date: '2026-12-01', caption: 'x', likes: null, thumb: null, ...extra });
const order = a => store.db.prepare('SELECT code FROM saved WHERE account = ? ORDER BY sk DESC').all(a).map(r => r.code);

test('a newer save goes above everything known; older ones below', () => {
  const a = accounts.create({ handle: 'one', igId: '1' });
  remember(a, [post('BBBBB'), post('CCCCC')]);
  remember(a, [post('AAAAA'), post('BBBBB')]);                       // saved something new since
  remember(a, [post('AAAAA'), post('BBBBB'), post('CCCCC'), post('DDDDD')]); // read further back
  assert.deepEqual(order(a.id), ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD']);
});

test('the queue reads an account newest first, and the same post can live in two libraries', () => {
  const a = accounts.byHandle('one'), b = accounts.create({ handle: 'two', igId: '2' });
  for (const r of store.db.prepare('SELECT * FROM saved WHERE account = ?').all(a.id))
    store.insertSaved({ account: a.id, code: r.code, url: r.url, prio: r.sk });
  assert.deepEqual(store.list(a.id).map(r => r.id), ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD']);
  assert.equal(store.insertSaved({ account: b.id, code: 'AAAAA', url: 'u', prio: 1 }), true);
  assert.equal(store.insertSaved({ account: b.id, code: 'AAAAA', url: 'u', prio: 1 }), false);
  assert.deepEqual(store.list(b.id).map(r => r.id), [`AAAAA-a${b.id}`]);
  assert.equal(store.list(a.id).length, 4, "the other account's library is untouched");
});

test('clearing one account removes only its library', () => {
  const a = accounts.byHandle('one'), b = accounts.byHandle('two');
  mkdirSync(join(paths.media, 'AAAAA'), { recursive: true });
  accounts.wipe(a.id);
  assert.equal(store.list(a.id).length, 0);
  assert.equal(order(a.id).length, 0);
  assert.equal(existsSync(join(paths.media, 'AAAAA')), false);
  assert.equal(store.list(b.id).length, 1);
  accounts.setStatus(b.id, 'draft');
  assert.deepEqual(accounts.running(), [a.id]);
});

test('ads are skipped before any AI call', () => {
  assert.ok(adReason('New drop! Use code SAVE20 #ad'));
  assert.ok(adReason('Paid partnership with Notion'));
  assert.equal(adReason('3 books that changed how I think about startups'), null);
});

test('a reel with nothing said or written is skipped before the entry is written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rs-fit-'));
  writeFileSync(join(dir, 'transcript.txt'), '[00:00–00:20] (upbeat music)\n');
  assert.ok(nothingToRead(dir, { textOnly: true, kind: 'workout', caption: '#gym #legday' }));
  assert.ok(nothingToRead(dir, { textOnly: false, kind: 'workout', caption: '#gym' }));
  assert.equal(nothingToRead(dir, { textOnly: false, kind: 'design', caption: '' }), null, 'Claude can still read a design from its frames');
  writeFileSync(join(dir, 'transcript.txt'), '[00:00–00:20] Three habits that fixed my sleep: no screens after ten, same wake time every day, and morning light for ten minutes.\n');
  assert.equal(nothingToRead(dir, { textOnly: true, kind: 'workout', caption: '' }), null);
});

test('books get a link to buy them', () => {
  const e = shopLinks({ resources: [{ name: 'Atomic Habits', kind: 'book', url: null, note: 'by James Clear' },
    { name: 'Zero to One', kind: 'book', url: 'https://www.goodreads.com/book/show/18050143' }, { name: 'Figma', kind: 'tool', url: null }] });
  assert.match(e.resources[0].url, /^https:\/\/www\.amazon\.com\/s\?k=Atomic%20Habits%20James%20Clear/);
  assert.match(e.resources[1].buy, /amazon\.com\/s\?k=Zero%20to%20One/);
  assert.equal(e.resources[2].url, null);
});
