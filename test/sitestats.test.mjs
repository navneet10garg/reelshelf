import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillSite, SITE_URL } from '../server/repo.mjs';

const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');

test('the app never counts visits: /welcome gets an empty stats address', () => {
  assert.match(fillSite(page, { stats: false }), /<meta name="stats" content="">/);
});

test('site placeholders are all filled', () => {
  assert.ok(!fillSite(page).includes('{{'));
});

test('website address is the GitHub Pages one', () => {
  assert.match(SITE_URL, /^https:\/\/[a-z0-9-]+\.github\.io\/[^/]+\/$/);
});

test('the counter skips the app, localhost and Do Not Track', () => {
  const js = readFileSync(new URL('../site/stats.js', import.meta.url), 'utf8');
  for (const s of ["dataset.mode === 'app'", "'127.0.0.1'", "doNotTrack === '1'", 'globalPrivacyControl']) assert.ok(js.includes(s), s);
});

test('counted clicks are named and never start with "/"', () => {
  const names = [...page.matchAll(/data-stat="([^"]+)"/g)].map(m => m[1]);
  assert.ok(names.includes('copy-install') && names.includes('github-install'));
  for (const n of names) assert.ok(!n.startsWith('/'), n);
});
