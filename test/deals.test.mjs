// Deals keep the creator's own links and codes, so their tracking still counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'rs-deal-'));
const { captionLinks, promoCodes, saysLinkInBio, parsePageLinks, bestMatch, fillDealLinks } = await import('../server/creatorlinks.mjs');
const { adReason } = await import('../server/fit.mjs');

test('links and codes are read from the caption', () => {
  const cap = 'Obsessed with this serum 😍 grab it at amzn.to/3xYz9 or glowlab.com/serum-c — use code GLOW20 for 20% off! @glowlab #skincare';
  assert.deepEqual(captionLinks(cap), ['https://amzn.to/3xYz9', 'https://glowlab.com/serum-c']);
  assert.deepEqual(promoCodes(cap), ['GLOW20']);
  assert.deepEqual(promoCodes('link in bio for the code below'), []);
  assert.ok(saysLinkInBio('Everything is linked in bio ✨'));
});

test('a link-in-bio page gives its product links', () => {
  const html = `<script id="__NEXT_DATA__">{"links":[{"id":1,"title":"Glow Lab Vitamin C serum","url":"https:\\/\\/glowlab.com\\/c?ref=amy"}]}</script>
    <a href="https://shop.example.com/lamp?aff=amy">Arc floor lamp</a><a href="/about">About</a>`;
  const links = parsePageLinks(html, 'https://linktr.ee/amy');
  assert.equal(links.length, 2);
  assert.equal(bestMatch('Vitamin C Serum', links).url, 'https://glowlab.com/c?ref=amy');
  assert.equal(bestMatch('Arc lamp', links).url, 'https://shop.example.com/lamp?aff=amy');
});

test('products get the creator\'s link, never a searched one', async () => {
  const entry = { kind: 'deal', resources: [{ name: 'Arc floor lamp', kind: 'product', url: null }, { name: 'Glow Lab serum', kind: 'product', url: null, code: 'GLOW20' }] };
  const deps = { bioLinks: async () => [{ url: 'https://linktr.ee/amy', title: '' }],
    pageLinks: async () => [{ url: 'https://shop.example.com/lamp?aff=amy', title: 'Arc floor lamp' }] };
  await fillDealLinks(entry, { caption: 'Serum at glowlab.com/serum. Lamp link in bio!', handle: 'amy' }, deps);
  assert.equal(entry.resources[0].url, 'https://shop.example.com/lamp?aff=amy');
  assert.equal(entry.resources[0].from, 'bio');
  assert.equal(entry.resources[1].url, 'https://glowlab.com/serum');
  assert.equal(entry.resources[1].from, 'caption');
  assert.deepEqual(entry.codes, ['GLOW20']);
});

test('with nothing matching, the creator\'s bio page is offered', async () => {
  const entry = { kind: 'deal', resources: [{ name: 'Mystery gadget', kind: 'product', url: null }] };
  await fillDealLinks(entry, { caption: 'Link in bio', handle: 'amy' }, { bioLinks: async () => [{ url: 'https://beacons.ai/amy', title: '' }], pageLinks: async () => [] });
  assert.equal(entry.resources.at(-1).url, 'https://beacons.ai/amy');
});

test('ads are kept for someone who shops from reels', () => {
  assert.ok(adReason('Use code SAVE20 #ad', ['Tech & AI']));
  assert.equal(adReason('Use code SAVE20 #ad', ['Shopping & deals']), null);
  assert.equal(adReason('Paid partnership with Glossier', ['Fashion & beauty']), null);
});
