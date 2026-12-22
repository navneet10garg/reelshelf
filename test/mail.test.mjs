import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage } from '../server/mail.mjs';

test('buildMessage makes a multipart email with text and HTML, and keeps headers on one line', () => {
  const m = buildMessage({ from: 'me@example.com', to: ['a@example.com', 'b@example.com'], subject: 'Digest\r\nBcc: evil@example.com', text: 'héllo', html: '<p>hi</p>' });
  const [head, body] = m.split('\r\n\r\n');
  assert.match(head, /^From: ReelShelf <me@example\.com>/m);
  assert.match(head, /^To: a@example\.com, b@example\.com$/m);
  assert.doesNotMatch(head, /^Bcc:/m, 'no header injection through the subject');
  assert.match(head, /multipart\/alternative/);
  assert.ok(body.length > 0);
  assert.ok(m.includes(Buffer.from('héllo').toString('base64')));
  assert.ok(m.includes(Buffer.from('<p>hi</p>').toString('base64')));
});

test('non-ASCII subjects are encoded', () => {
  const m = buildMessage({ from: 'me@example.com', to: ['a@example.com'], subject: 'Digest — 3 posts', text: 'x', html: 'x' });
  assert.match(m, /^Subject: =\?UTF-8\?B\?/m);
});
