// Forged requests: a hostile web page must not be able to read or change anything, including through
// DNS rebinding (its own name pointed at 127.0.0.1, which makes Origin and Host match).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4900 + Math.floor(Math.random() * 90);
const dir = mkdtempSync(join(tmpdir(), 'rs-sec-'));
let srv;
const call = (method, path, headers = {}, body) => new Promise((res, rej) => {
  const r = request({ host: '127.0.0.1', port: PORT, method, path, headers: { host: `127.0.0.1:${PORT}`, ...headers } }, x => { x.resume(); x.on('end', () => res(x.statusCode)); });
  r.on('error', rej); if (body) r.write(body); r.end();
});

before(async () => {
  srv = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), HOST: '127.0.0.1', ACCESS_TOKEN: '', ALLOWED_HOSTS: '', LLM: 'local', OLLAMA_URL: 'http://127.0.0.1:9' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await call('GET', '/api/settings'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
after(async () => {
  // Wait for the server to exit: Windows keeps its files locked until then.
  if (srv && srv.exitCode === null) await new Promise(r => { srv.once('exit', r); srv.kill(); });
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
});

const own = `http://127.0.0.1:${PORT}`;
const json = { 'content-type': 'application/json' };

test('own page can read and write', async () => {
  assert.equal(await call('GET', '/api/settings'), 200);
  assert.notEqual(await call('POST', '/api/queue', { ...json, origin: own, 'sec-fetch-site': 'same-origin' }, '{"paused":false}'), 403);
});
test('another site cannot write', async () => {
  assert.equal(await call('POST', '/api/queue', { ...json, origin: 'https://evil.example' }, '{"paused":true}'), 403);
});
test('a write with no Origin is refused', async () => {
  assert.equal(await call('POST', '/api/queue', json, '{"paused":true}'), 403);
});
test('the browser\'s own cross-site label is honoured', async () => {
  assert.equal(await call('POST', '/api/queue', { ...json, origin: own, 'sec-fetch-site': 'cross-site' }, '{"paused":true}'), 403);
});
test('DNS rebinding: a foreign name is refused, for reads and writes', async () => {
  const host = `evil.example:${PORT}`;
  assert.equal(await call('GET', '/api/settings', { host }), 421);
  assert.equal(await call('POST', '/api/queue', { ...json, host, origin: `http://${host}` }, '{"paused":true}'), 421);
});
test('localhost and [::1] names still work', async () => {
  assert.equal(await call('GET', '/api/settings', { host: `localhost:${PORT}` }), 200);
  assert.equal(await call('GET', '/api/settings', { host: `[::1]:${PORT}` }), 200);
});
