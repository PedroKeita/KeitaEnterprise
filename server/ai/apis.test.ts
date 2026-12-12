import test from 'node:test';
import assert from 'node:assert/strict';
import { APIS, ehApi, cabecalhos, configurada } from './apis.ts';
import { modeloValido } from '../core/validation.ts';
import { salvarChaveApi } from '../core/connections.ts';

test('ehApi não aceita nomes herdados do objeto', () => {
  assert.ok(ehApi('openai'));
  assert.ok(!ehApi('toString'));
  assert.ok(!ehApi('anthropic')); // Claude só pela assinatura
});

test('cabeçalhos levam a chave do usuário só quando existe', () => {
  delete process.env.GROQ_API_KEY;
  assert.equal(cabecalhos('groq').Authorization, undefined);
  assert.ok(!configurada('groq'));
  process.env.GROQ_API_KEY = 'gsk_teste_1234567890abcdef';
  assert.equal(cabecalhos('groq').Authorization, 'Bearer gsk_teste_1234567890abcdef');
  assert.ok(configurada('groq'));
  delete process.env.GROQ_API_KEY;
  assert.ok(configurada('lmstudio')); // local não precisa de chave
});

test('specs das novas IAs passam na validação; inventadas não', () => {
  for (const id of Object.keys(APIS)) assert.equal(modeloValido(`${id}:modelo-x`), `${id}:modelo-x`);
  assert.equal(modeloValido('openrouter:meta-llama/llama-4:free'), 'openrouter:meta-llama/llama-4:free');
  assert.throws(() => modeloValido('anthropic:claude'), /inválido/);
});

test('salvarChaveApi recusa IA desconhecida, local e chave malformada antes de qualquer rede', async () => {
  await assert.rejects(salvarChaveApi('toString', 'x'.repeat(30)), /desconhecida/);
  await assert.rejects(salvarChaveApi('lmstudio', 'x'.repeat(30)), /desconhecida/);
  await assert.rejects(salvarChaveApi('openai', 'com espaço com espaço com espaço'), /inválido/);
});
