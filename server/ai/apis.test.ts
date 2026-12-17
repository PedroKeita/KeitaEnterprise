import test from 'node:test';
import assert from 'node:assert/strict';
import { APIS, isApi, buildHeaders, isConfigured } from './apis.ts';
import { validModel } from '../core/validation.ts';
import { saveApiKey } from '../core/connections.ts';

test('ehApi não aceita nomes herdados do objeto', () => {
  assert.ok(isApi('openai'));
  assert.ok(!isApi('toString'));
  assert.ok(!isApi('anthropic')); // Claude só pela assinatura
});

test('cabeçalhos levam a chave do usuário só quando existe', () => {
  delete process.env.GROQ_API_KEY;
  assert.equal(buildHeaders('groq').Authorization, undefined);
  assert.ok(!isConfigured('groq'));
  process.env.GROQ_API_KEY = 'gsk_teste_1234567890abcdef';
  assert.equal(buildHeaders('groq').Authorization, 'Bearer gsk_teste_1234567890abcdef');
  assert.ok(isConfigured('groq'));
  delete process.env.GROQ_API_KEY;
  assert.ok(isConfigured('lmstudio')); // local não precisa de chave
});

test('specs das novas IAs passam na validação; inventadas não', () => {
  for (const id of Object.keys(APIS)) assert.equal(validModel(`${id}:modelo-x`), `${id}:modelo-x`);
  assert.equal(validModel('openrouter:meta-llama/llama-4:free'), 'openrouter:meta-llama/llama-4:free');
  assert.throws(() => validModel('anthropic:claude'), /inválido/);
});

test('salvarChaveApi recusa IA desconhecida, local e chave malformada antes de qualquer rede', async () => {
  await assert.rejects(saveApiKey('toString', 'x'.repeat(30)), /desconhecida/);
  await assert.rejects(saveApiKey('lmstudio', 'x'.repeat(30)), /desconhecida/);
  await assert.rejects(saveApiKey('openai', 'com espaço com espaço com espaço'), /inválido/);
});

test('IAs novas entram na validação de cérebro e recusam nomes estranhos', async () => {
  const { validModel } = await import('../core/validation.ts');
  for (const m of ['xai:grok-4', 'cerebras:llama-3.3-70b', 'nvidia:meta/llama-3.1-8b-instruct', 'qwen:qwen-plus', 'moonshot:kimi-k2', 'together:meta-llama/Llama-3-70b', 'fireworks:accounts/fireworks/models/x']) {
    assert.equal(validModel(m), m);
  }
  assert.throws(() => validModel('xai:grok; rm -rf /'));
  assert.throws(() => validModel('naoexiste:modelo'));
});
