import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { check } from '../server/settings.mjs';
import { config } from '../server/config.mjs';
import { apiChat, apiState } from '../server/llm.mjs';

test('api address must be https, or http only on this computer', () => {
  assert.equal(check('apiBaseUrl', 'https://openrouter.ai/api/v1'), null);
  assert.equal(check('apiBaseUrl', 'http://127.0.0.1:1234/v1'), null);
  assert.ok(check('apiBaseUrl', 'http://example.com/v1'));
  assert.ok(check('apiBaseUrl', 'file:///etc/passwd'));
  assert.equal(check('llm', 'api'), null);
  assert.ok(check('llm', 'gpt'));
});

test('apiChat falls back from json_schema to json mode and parses fenced JSON', async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
      if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'tiny' }] })); return; }
      const body = JSON.parse(b); seen.push({ fmt: body.response_format?.type, auth: req.headers.authorization });
      if (body.response_format?.type === 'json_schema') { res.statusCode = 400; res.end('{"error":"unsupported"}'); return; }
      res.end(JSON.stringify({ choices: [{ message: { content: 'Sure:\n```json\n{"relevant": true}\n```' } }] }));
    });
  }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  Object.assign(config, { llm: 'api', apiBaseUrl: `http://127.0.0.1:${srv.address().port}/v1`, apiModel: 'tiny', apiKey: 'sk-test-12345' });
  const out = await apiChat({ prompt: 'x', schema: { type: 'object', properties: { relevant: { type: 'boolean' } } }, timeoutMs: 5000 });
  assert.deepEqual(out, { relevant: true });
  assert.deepEqual(seen.map(s => s.fmt), ['json_schema', 'json_object']);
  assert.equal(seen[0].auth, 'Bearer sk-test-12345');
  assert.equal((await apiState()).model, true);
  config.apiModel = 'missing';
  assert.equal((await apiState()).model, false);
  srv.close();
});
