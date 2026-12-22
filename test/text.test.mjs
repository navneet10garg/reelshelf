import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReelUrl, srtToTimed, isoDate } from '../server/text.mjs';

test('parseReelUrl accepts the common link shapes', () => {
  for (const u of [
    'https://www.instagram.com/reel/DgpYH8MTUT2/',
    'https://instagram.com/reel/DgpYH8MTUT2/?igsh=abc123',
    'https://www.instagram.com/reels/DgpYH8MTUT2/',
    'https://www.instagram.com/some.creator/reel/DgpYH8MTUT2/',
    'Check this out https://www.instagram.com/reel/DgpYH8MTUT2/?utm_source=ig_web_copy_link',
  ]) assert.deepEqual(parseReelUrl(u), { id: 'DgpYH8MTUT2', url: 'https://www.instagram.com/reel/DgpYH8MTUT2/' }, u);
});

test('parseReelUrl keeps /p/ links, which may be photo or carousel posts', () => {
  for (const u of ['https://www.instagram.com/p/DgpYH8MTUT2/', 'https://www.instagram.com/some.creator/p/DgpYH8MTUT2/?img_index=2'])
    assert.deepEqual(parseReelUrl(u), { id: 'DgpYH8MTUT2', url: 'https://www.instagram.com/p/DgpYH8MTUT2/' }, u);
});

test('parseReelUrl rejects other links', () => {
  for (const u of ['https://www.instagram.com/some.creator/', 'https://example.com/reel/DgpYH8MTUT2/', 'hello', ''])
    assert.equal(parseReelUrl(u), null, u);
});

test('srtToTimed converts SRT blocks to timestamped lines', () => {
  const srt = '1\n00:00:00,000 --> 00:00:04,500\nHello there.\n\n2\n00:01:02,000 --> 00:01:05,900\nSecond line\ncontinues.\n\n3\n00:01:06,000 --> 00:01:07,000\n\n';
  assert.equal(srtToTimed(srt), '[00:00–00:04] Hello there.\n[01:02–01:05] Second line continues.');
});

test('isoDate formats yt-dlp dates', () => {
  assert.equal(isoDate('20261207'), '2026-12-07');
  assert.equal(isoDate('NA'), null);
  assert.equal(isoDate(undefined), null);
});
