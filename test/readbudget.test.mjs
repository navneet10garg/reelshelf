import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fitReadBudget, MAX_IMAGES, MAX_TEXT } from '../server/readbudget.mjs';

test('a long reel is trimmed to the reading budget, evenly, with the cut marked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rs-budget-'));
  mkdirSync(join(dir, 'frames'));
  for (let i = 0; i < 48; i++) writeFileSync(join(dir, 'frames', `${String(i).padStart(2, '0')}_t${i}.0.jpg`), 'x');
  writeFileSync(join(dir, 'frames', '99_huge.jpg'), Buffer.alloc(4 * 1024 * 1024));
  writeFileSync(join(dir, 'transcript.txt'), 'word '.repeat(20000));
  const r = fitReadBudget(dir);
  const left = readdirSync(join(dir, 'frames')).sort();
  assert.equal(left.length, MAX_IMAGES);
  assert.equal(left[0], '00_t0.0.jpg');           // the start is kept
  assert.equal(left.at(-1), '47_t47.0.jpg');      // and the end
  assert.ok(!left.includes('99_huge.jpg'));       // oversized images never reach the AI
  const t = readFileSync(join(dir, 'transcript.txt'), 'utf8');
  assert.ok(t.length < MAX_TEXT + 300 && /cut here/.test(t));
  assert.deepEqual(r.truncated, ['transcript.txt']);
});

test('a short post is left alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rs-budget-'));
  mkdirSync(join(dir, 'frames'));
  for (let i = 0; i < 5; i++) writeFileSync(join(dir, 'frames', `${i}.jpg`), 'x');
  writeFileSync(join(dir, 'transcript.txt'), 'short');
  const r = fitReadBudget(dir);
  assert.deepEqual(r, { images: 5, dropped: 0, truncated: [] });
});
