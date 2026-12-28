import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSafe, safeNotes, taste, backlog, checkPersona, fallbackPersona, monthName } from '../server/profile.mjs';

const note = (id, title, field, topics = [], extra = {}) => ({ id, status: 'done', media: 'video', upload_date: '2025-11-03',
  entry: { title, one_line: title, field, kind: 'fun', topics, resources: [], takeaways: [] }, ...extra });

test('sensitive topics never reach the profile', () => {
  for (const s of ['gun violence', 'erotica', 'cancer survivor story', 'self-harm', 'murder mystery', 'hospital vlog', 'Depression tips']) assert.equal(isSafe(s), false, s);
  for (const s of ['Funny cats', 'Sourdough', 'Painting', 'Startup pitch decks', 'Morning mobility']) assert.equal(isSafe(s), true, s);
  const rows = [note('a', 'Cat steals pizza', 'Funny cats', ['cats']), note('b', 'War footage', 'News', ['war']), note('c', 'Cat nap', 'Funny cats', ['cats', 'anxiety'])];
  assert.deepEqual(safeNotes(rows).map(r => r.id), ['a']);
  const t = taste(rows);
  assert.equal(t.notes, 1);
  assert.ok(!t.topics.some(x => /war|anxiety/.test(x.name)));
});

test('backlog names the month most waiting posts are from', () => {
  const rows = [
    ...Array.from({ length: 4 }, (_, i) => ({ id: `q${i}`, status: 'queued', upload_date: '2025-11-1' + i })),
    { id: 'x', status: 'queued', upload_date: '2025-10-01' }, { id: 's', status: 'skipped' }];
  const b = backlog(rows);
  assert.equal(b.waiting, 5); assert.equal(b.skipped, 1);
  assert.equal(b.topMonth.n, 4); assert.match(b.topMonth.label, /^November/);
  assert.equal(monthName('2025-02'), 'February 2025');
});

test('persona output is length-limited and rejected if it says something off', () => {
  const good = { title: 'Chief Cat Meme Officer', bio: 'You collect cat memes like rare stamps.', prompts: [{ a: 'Naps' }, { a: 'Send a meme' }, { a: 'Shares snacks' }], vibes: ['Cats', 'Chaos', 'Cozy'] };
  const ok = checkPersona(good);
  assert.equal(ok.prompts[0].q, 'My ideal Sunday');
  assert.equal(checkPersona({ ...good, bio: 'You love violence.' }), null);
  assert.equal(checkPersona({ ...good, bio: 'Follow @someone' }), null);
  assert.equal(checkPersona({ ...good, prompts: [] }), null);
  assert.ok(checkPersona({ ...good, bio: 'x'.repeat(500) }).bio.length <= 220);
  const f = fallbackPersona(taste([note('a', 'Cat', 'Funny cats', ['cats'])]));
  assert.ok(checkPersona(f));
});
