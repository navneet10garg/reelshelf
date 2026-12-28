import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewTopics } from '../server/preview.mjs';

const posts = [
  { code: 'a1', caption: 'One-pan lemon pasta recipe, dinner in 15 minutes' },
  { code: 'a2', caption: 'My 3-day Lisbon itinerary: hidden cafes and the best beach' },
  { code: 'a3', caption: 'when the cat knocks it off the table 😂 #meme' },
  { code: 'a4', caption: 'Use code SAVE20 for 20% off #ad' },
  { code: 'a5', caption: '' },
  { code: 'a6', caption: 'Full body mobility workout, 3 sets of 40 seconds' },
];

test('the preview estimates kept and skipped posts from captions, with reasons', () => {
  const p = previewTopics(posts, ['Cooking & recipes', 'Travel']);
  assert.equal(p.checked, 6);
  assert.equal(p.keep, 2);
  assert.deepEqual(p.byTopic, { 'Cooking & recipes': 1, Travel: 1 });
  const why = Object.fromEntries(p.skipSample.map(r => [r.code, r.reason]));
  assert.equal(why.a3, 'Meme or joke');
  assert.equal(why.a4, 'Ad or sponsored post');
});

test('a custom topic matches its own words, and memes count when asked for', () => {
  const p = previewTopics(posts, ['Pasta', 'Memes & humour']);
  assert.equal(p.byTopic.Pasta, 1);
  assert.equal(p.byTopic['Memes & humour'], 1);
});
