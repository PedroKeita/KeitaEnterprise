import test from 'node:test';
import assert from 'node:assert/strict';
import { APIS, isApi, buildHeaders, isConfigured } from '../../../server/ai/apis.ts';
import { validModel } from '../../../server/core/validation.ts';
import { saveApiKey } from '../../../server/core/connections.ts';

test('isApi rejects names inherited from the object', () => {
  assert.ok(isApi('openai'));
  assert.ok(!isApi('toString'));
  assert.ok(isApi('anthropic')); // the Anthropic API is allowed since 22/12
});

test('headers carry the user key only when it exists', () => {
  delete process.env.GROQ_API_KEY;
  assert.equal(buildHeaders('groq').Authorization, undefined);
  assert.ok(!isConfigured('groq'));
  process.env.GROQ_API_KEY = 'gsk_teste_1234567890abcdef';
  assert.equal(buildHeaders('groq').Authorization, 'Bearer gsk_teste_1234567890abcdef');
  assert.ok(isConfigured('groq'));
  delete process.env.GROQ_API_KEY;
  assert.ok(isConfigured('lmstudio')); // local needs no key
});

test('specs of the new AIs pass validation; made-up ones do not', () => {
  for (const id of Object.keys(APIS)) assert.equal(validModel(`${id}:modelo-x`), `${id}:modelo-x`);
  assert.equal(validModel('openrouter:meta-llama/llama-4:free'), 'openrouter:meta-llama/llama-4:free');
  assert.throws(() => validModel('madeup:claude'), /Invalid brain/);
});

test('saveApiKey rejects unknown AI, local and malformed key before any network call', async () => {
  await assert.rejects(saveApiKey('toString', 'x'.repeat(30)), /Unknown AI/);
  await assert.rejects(saveApiKey('lmstudio', 'x'.repeat(30)), /Unknown AI/);
  await assert.rejects(saveApiKey('openai', 'with space with space with space'), /Invalid key/);
  // Azure and a custom API need a safe address before anything is sent
  await assert.rejects(saveApiKey('azure', 'k'.repeat(30), 'http://evil.example.com'), /full address/);
  await assert.rejects(saveApiKey('custom', 'k'.repeat(30), ''), /full address/);
});

test('new AIs pass brain validation and reject odd names', async () => {
  const { validModel } = await import('../../../server/core/validation.ts');
  for (const m of ['xai:grok-4', 'cerebras:llama-3.3-70b', 'nvidia:meta/llama-3.1-8b-instruct', 'qwen:qwen-plus', 'moonshot:kimi-k2', 'together:meta-llama/Llama-3-70b', 'fireworks:accounts/fireworks/models/x']) {
    assert.equal(validModel(m), m);
  }
  assert.throws(() => validModel('xai:grok; rm -rf /'));
  assert.throws(() => validModel('naoexiste:modelo'));
});
