// Collections: the AI's answer is cleaned up, notes are filed by their own field and topics, and without AI the
// fields themselves become collections.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'rs-coll-'));
const c = await import('../server/collections.mjs');

const v = { fields: [['Tech & AI', 15], ['Startups & business', 2], ['Business & startups', 2], ['Fitness & health', 8]],
  topics: [['ai agents', 8], ['claude code', 3], ['knee strength', 3], ['y combinator', 4], ['mobility', 4]], titles: [] };

test('the AI answer keeps only real fields and topics, drops "Other", and gives unique ids', () => {
  const out = c.check({ collections: [
    { name: 'AI agents!', blurb: 'Agents and tools', fields: ['Tech & AI', 'Made up'], topics: ['ai agents', 'claude code', 'nonsense'] },
    { name: 'Other', blurb: '', fields: ['Fitness & health'], topics: [] },
    { name: 'Startup ideas', blurb: '', fields: ['Startups & business', 'Business & startups'], topics: ['y combinator'] },
  ] }, v);
  assert.deepEqual(out.map(x => x.id), ['ai-agents', 'startup-ideas']);
  assert.deepEqual(out[0].fields, ['Tech & AI']);
  assert.deepEqual(out[0].topics, ['ai agents', 'claude code']);
});

test('a note is filed where its field and topics fit best, and nowhere on one shared word', () => {
  const cols = [{ id: 'ai', name: 'AI agents', fields: ['Tech & AI'], topics: ['ai agents'] }, { id: 'fit', name: 'Strength', fields: ['Fitness & health'], topics: ['mobility'] }];
  assert.equal(c.fileNote({ field: 'Tech & AI', topics: ['claude code'] }, cols), 'ai');
  assert.equal(c.fileNote({ field: 'Pet care', topics: ['mobility', 'dogs'] }, cols), 'fit');
  assert.equal(c.fileNote({ field: 'Cooking', topics: ['pasta'] }, cols), null);
});

test('without AI, fields that share a main word become one collection', () => {
  const out = c.fallback(v);
  const biz = out.find(x => x.fields.includes('Startups & business'));
  assert.ok(biz.fields.includes('Business & startups'));
  assert.ok(out.some(x => x.fields.includes('Tech & AI')));
});
