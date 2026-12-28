import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, chunk, capMessages, urlKey, SLACK_LIMIT, WHATSAPP_LIMIT } from '../server/digest.mjs';
import { parseTime, plist, cronLine, LABEL } from '../scripts/schedule.mjs';

const row = (id, kind, resources, extra = {}) => ({
  id, url: `https://www.instagram.com/reel/${id}/`, kind, handle: 'fallback',
  entry: { kind, title: `Reel ${id} <b>&</b>`, one_line: `Note for ${id}.`, creator: { name: 'Ada', handle: 'ada.codes', url: null },
    resources, inspiration: [], ...extra },
});
const rows = [
  row('AAAAA1', 'design', [{ name: 'Figma', kind: 'tool', url: 'https://www.figma.com/' }, { name: 'No link', kind: 'book', url: null }]),
  row('AAAAA2', 'ai', [{ name: 'Claude Code', kind: 'tool', url: 'https://claude.com/claude-code', note: 'agentic coding' },
    { name: 'Figma again', kind: 'tool', url: 'https://figma.com' }, { name: 'Bad', kind: 'other', url: 'javascript:alert(1)' }],
  { inspiration: [{ title: 'Studio site', url: 'https://example.com/work#top', by: 'Studio', borrow: 'grid' }] }),
];

test('buildDigest lists every reel with its note, creator, reel link and resource links', () => {
  const d = buildDigest(rows, { date: new Date(2026, 11, 22, 8) });
  assert.equal(d.day, '2026-12-22');
  assert.deepEqual(d.items.map(i => i.id), ['AAAAA2', 'AAAAA1'], 'grouped by kind: legacy ai shows as Tools, before Design');
  assert.match(d.markdown, /^# ReelShelf digest, 2026-12-22/);
  assert.match(d.markdown, /Note for AAAAA1\./);
  assert.match(d.markdown, /Ada @ada\.codes · \[Watch the reel\]\(https:\/\/www\.instagram\.com\/reel\/AAAAA1\/\)/);
  assert.match(d.markdown, /- \[Claude Code\]\(https:\/\/claude\.com\/claude-code\) — agentic coding/);
  assert.doesNotMatch(d.markdown + d.html, /javascript:/, 'only http(s) links');
  assert.doesNotMatch(d.markdown, /No link/);
});

test('the All links section is deduplicated across reels', () => {
  const d = buildDigest(rows);
  assert.equal(d.links.length, 3);
  assert.equal(urlKey(d.links[0].url), 'figma.com');
  assert.equal(d.links[0].reels, 2);
  const all = d.markdown.split('## All links')[1];
  assert.equal(all.match(/figma\.com/g).length, 1);
  assert.equal(urlKey('https://www.Example.com/a/#x'), urlKey('https://example.com/a'));
});

test('HTML is self-contained and escaped', () => {
  const { html } = buildDigest(rows);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /Reel AAAAA1 &lt;b&gt;&amp;&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<(script|link)\b/);
});

test('Slack and WhatsApp messages stay within their size limits', () => {
  const many = Array.from({ length: 60 }, (_, i) => row(`B${String(i).padStart(5, '0')}`, 'tech',
    Array.from({ length: 8 }, (_, j) => ({ name: `Tool ${i}-${j}`, kind: 'tool', url: `https://tools.example/${i}/${j}` }))));
  const d = buildDigest(many);
  assert.ok(d.slack.length > 1 && d.slack.every(m => m.length <= SLACK_LIMIT));
  assert.ok(d.whatsapp.length > 1 && d.whatsapp.every(m => m.length <= WHATSAPP_LIMIT));
  assert.match(d.slack[0], /<https:\/\/www\.instagram\.com\/reel\/B00000\/\|Reel B00000 &lt;b&gt;&amp;&lt;\/b&gt;>/);
  assert.match(d.whatsapp.join('\n'), /Reel: https:\/\/www\.instagram\.com\/reel\/B00059\//);
});

test('chunk splits an oversized block by lines', () => {
  const big = Array.from({ length: 50 }, (_, i) => `line ${i} ${'x'.repeat(60)}`).join('\n');
  const out = chunk(['head', big, 'tail'], 500);
  assert.ok(out.every(m => m.length <= 500));
  assert.equal(out.join('\n').match(/line \d+/g).length, 50);
});

test('capMessages keeps the first messages and says how many were left out', () => {
  assert.deepEqual(capMessages(['a', 'b'], 5, 'x'), ['a', 'b']);
  const capped = capMessages(['a', 'b', 'c', 'd', 'e'], 3, 'See the file.');
  assert.deepEqual(capped.slice(0, 2), ['a', 'b']);
  assert.match(capped[2], /3 more message\(s\) not sent\. See the file\./);
});

test('schedule: times are validated and the LaunchAgent runs the right script daily', () => {
  assert.deepEqual(parseTime('08:30', 'DIGEST_TIME'), { hour: 8, minute: 30 });
  assert.throws(() => parseTime('8am', 'DIGEST_TIME'), /HH:MM/);
  assert.throws(() => parseTime('24:00', 'DIGEST_TIME'), /HH:MM/);
  const job = { label: `${LABEL}.digest`, script: 'digest.mjs', time: { hour: 7, minute: 5 }, log: '/tmp/d.log' };
  const xml = plist(job);
  assert.match(xml, /<key>Label<\/key><string>com\.reelshelf\.daily\.digest<\/string>/);
  assert.match(xml, /<string>scripts\/digest\.mjs<\/string>/);
  assert.match(xml, /<key>Hour<\/key><integer>7<\/integer><key>Minute<\/key><integer>5<\/integer>/);
  assert.match(cronLine(job), /^5 7 \* \* \* cd .+ scripts\/digest\.mjs >> \/tmp\/d\.log 2>&1$/);
});
