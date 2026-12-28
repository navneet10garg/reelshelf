import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDuckResults, isBotCheck, officialSite, cleanUrl, queryFor, resolveLinks } from '../server/freesearch.mjs';
import { repair, parseOcr, ocrForPrompt } from '../server/llm.mjs';

// Trimmed from real responses: html.duckduckgo.com (POST, direct links) and lite.duckduckgo.com (uddg redirects).
const HTML_PAGE = `
<div class="result results_links results_links_deep result--ad ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ads.example&amp;u3=x">Ad</a></h2>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title">
    <a rel="nofollow" class="result__a" href="https://www.ycombinator.com/rfs">Requests for Startups - Y Combinator</a>
  </h2>
  <a class="result__snippet" href="https://www.ycombinator.com/rfs">snippet</a>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://startupideasdb.com/blog/yc">YC RFS</a></h2>
</div>`;
const LITE_PAGE = `<table><tr><td>1.&nbsp;</td><td>
<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.ycombinator.com%2Fblog%2Fthe%2Drequest%2Dfor%2Dstartups&amp;rut=cd2367" class='result-link'>The Request for Startups</a>
</td></tr><tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=javascript%3Aalert(1)&amp;rut=1" class='result-link'>bad</a></td></tr></table>`;
const BOT_PAGE = '<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>';

test('parseDuckResults reads direct links and skips ads', () => {
  assert.deepEqual(parseDuckResults(HTML_PAGE), ['https://www.ycombinator.com/rfs', 'https://startupideasdb.com/blog/yc']);
});

test('parseDuckResults decodes uddg redirects and drops non-http targets', () => {
  assert.deepEqual(parseDuckResults(LITE_PAGE), ['https://www.ycombinator.com/blog/the-request-for-startups']);
});

test('parseDuckResults returns nothing for the bot check page', () => {
  assert.ok(isBotCheck(BOT_PAGE));
  assert.deepEqual(parseDuckResults(BOT_PAGE), []);
  assert.deepEqual(parseDuckResults(''), []);
});

test('officialSite picks the first candidate with a usable P856 website', () => {
  const claim = (value, rank = 'normal') => ({ rank, mainsnak: { datavalue: { value } } });
  const entities = {
    Q1: { claims: {} },
    Q2: { claims: { P856: [claim('https://old.example', 'deprecated'), claim('http://www.ycombinator.com')] } },
    Q3: { claims: { P856: [claim('https://q3.example')] } },
  };
  assert.equal(officialSite(entities, ['Q1', 'Q2', 'Q3']), 'http://www.ycombinator.com/');
  assert.equal(officialSite({ Q9: { claims: { P856: [claim('javascript:x')] } } }, ['Q9']), null);
});

test('cleanUrl accepts only http(s)', () => {
  assert.equal(cleanUrl('https://cursor.com'), 'https://cursor.com/');
  for (const u of ['javascript:alert(1)', 'ftp://x.org', 'not a url', null, 'https://duckduckgo.com/l/?uddg=x']) assert.equal(cleanUrl(u), null, String(u));
});

test('resolveLinks fills only missing urls, prefers GitHub for repos, and caps lookups', async () => {
  const asked = [];
  const search = async q => { asked.push(q); return q.startsWith('bad') ? 'javascript:x' : `https://found.example/${encodeURIComponent(q)}`; };
  const gh = async n => `https://github.com/${n}`;
  const wiki = async n => (n === 'bad one' ? 'https://wiki.example/bad' : null);
  const res = [
    { name: 'Cursor', kind: 'tool', url: null },
    { name: 'Kept', kind: 'website', url: 'https://kept.example/' },
    { name: 'openai/whisper', kind: 'repo', url: null },
    { name: 'bad one', kind: 'other', url: null },
    ...Array.from({ length: 10 }, (_, i) => ({ name: `n${i}`, kind: 'book', url: null })),
  ];
  await resolveLinks(res, { search, gh, wiki, max: 8 });
  assert.equal(res[0].url, 'https://found.example/Cursor%20official%20site');
  assert.equal(res[1].url, 'https://kept.example/');
  assert.equal(res[2].url, 'https://github.com/openai/whisper');
  assert.equal(res[3].url, 'https://wiki.example/bad'); // search gave a non-http link, Wikidata filled in
  assert.equal(res.filter(r => r.url).length, 1 + 8); // the kept link plus 8 lookups; the rest stay null
  assert.equal(queryFor({ name: ' Designing Data-Intensive Applications ', kind: 'book' }), 'Designing Data-Intensive Applications book');
});

test('repair turns a sloppy local answer into the entry schema shape', () => {
  const schema = JSON.parse(readFileSync(new URL('../prompts/entry.schema.json', import.meta.url), 'utf8'));
  const e = repair({ relevant: 'true', kind: 'AI', title: 7, takeaways: 'one', resources: [{ name: 'X', kind: 'framework' }, { name: 'Y', kind: 'Repo', url: 'https://y.dev' }] }, schema);
  assert.equal(e.relevant, true);
  assert.equal(e.kind, 'other', 'legacy or unknown kinds repair to other');
  assert.equal(e.field, '');
  assert.equal(e.title, '7');
  assert.equal(e.skip_reason, '');
  assert.deepEqual(e.takeaways, []);
  assert.deepEqual(e.inspiration, []);
  assert.deepEqual(e.key_frames, []);
  assert.deepEqual(e.creator, { name: '', handle: '' });
  assert.deepEqual(e.resources, [{ name: 'X', kind: 'other', url: null }, { name: 'Y', kind: 'repo', url: 'https://y.dev' }]);
  assert.equal(e.design, undefined);
  const triage = repair({ kind: 'cooking' }, { type: 'object', required: ['relevant', 'kind', 'reason'],
    properties: { relevant: { type: 'boolean' }, kind: { type: 'string', enum: ['ai', 'tech', 'off-topic'] }, reason: { type: 'string' } } });
  assert.deepEqual(triage, { relevant: false, kind: 'off-topic', reason: '' });
});

test('parseOcr and ocrForPrompt read sections and drop repeated lines', () => {
  const s = parseOcr('--- 00_t000.0.jpg ---\nHello\nWorld\n\n--- 01_t002.5.jpg ---\n\n--- 02_t005.0.jpg ---\nworld\nNew line\n');
  assert.deepEqual(s, [{ frame: '00_t000.0.jpg', text: 'Hello\nWorld' }, { frame: '02_t005.0.jpg', text: 'world\nNew line' }]);
  assert.equal(ocrForPrompt(s), 'Hello\nWorld\nNew line');
});
