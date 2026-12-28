import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineTrouble } from '../server/llm.mjs';
import { soften, softenEntry } from '../server/clean.mjs';

test('an unavailable AI is told apart from a bad post', () => {
  assert.equal(engineTrouble('claude: Claude AI usage limit reached|1700000000').kind, 'limit');
  assert.equal(engineTrouble('api.openai.com answered 429: insufficient_quota').kind, 'limit');
  assert.equal(engineTrouble('Ollama is not reachable at http://127.0.0.1:11434 (start it with: brew services start ollama)').kind, 'down');
  assert.equal(engineTrouble('could not reach api.groq.com (is the server running, and is the address right?)').kind, 'down');
  assert.equal(engineTrouble('api.groq.com did not accept the API key').kind, 'auth');
  assert.equal(engineTrouble('claude returned no structured output: hmm'), null);
  assert.equal(engineTrouble('local model timed out after 600s'), null);
});

test('a usage-limit reset time is used when it is sensible', () => {
  const soon = Math.floor(Date.now() / 1000) + 3600;
  assert.equal(engineTrouble(`Claude AI usage limit reached|${soon}`).until, soon * 1000);
  assert.equal(engineTrouble('Claude AI usage limit reached|9999999999').until, null); // years away: ignore, retry on our schedule
});

test('strong swearing is masked, URLs and ordinary words are not', () => {
  assert.equal(soften('This is fucking great, no bullshit.'), 'This is f**** great, no b****.');
  assert.equal(soften('Scunthorpe classic, shitake-free'), 'Scunthorpe classic, shitake-free');
  const e = softenEntry({ title: 'Shit that works', resources: [{ name: 'Fuckup Nights', url: 'https://example.com/fuck' }] });
  assert.equal(e.title, 'S*** that works');
  assert.equal(e.resources[0].url, 'https://example.com/fuck');
});
