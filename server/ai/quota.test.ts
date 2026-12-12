import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { returnTime, alternative, outOfQuota, health } from './quota.ts';
import { providers } from './common.ts';

const HOUR = 3600000;

beforeEach(() => {
  // estado limpo em memória (não grava nada em disco)
  for (const k of Object.keys(health)) delete health[k];
  providers.claude.available = true;
  providers.agy.available = true;
  providers.agy.models = ['gemini-high', 'gemini-low'];
  providers.copilot.available = true;
  providers.ollama.models = [{ id: 'qwen3:8b' }];
});

test('horaDeVolta lê "resets in 2h30m"', () => {
  const t = returnTime('Limit reached, resets in 2h30m');
  assert.ok(Math.abs(t - (Date.now() + 2.5 * HOUR)) < 5000);
});

test('horaDeVolta lê só minutos', () => {
  const t = returnTime('resets in 45m');
  assert.ok(Math.abs(t - (Date.now() + 45 * 60000)) < 5000);
});

test('horaDeVolta lê epoch depois de barra', () => {
  assert.equal(returnTime('Claude AI usage limit reached|1765400000'), 1765400000 * 1000);
});

test('horaDeVolta lê "resets 11:50pm" como horário futuro', () => {
  const t = returnTime('resets 11:50pm');
  const d = new Date(t);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 50);
  assert.ok(t > Date.now());
});

test('horaDeVolta devolve null sem hora reconhecível', () => {
  assert.equal(returnTime('quota exceeded'), null);
});

test('alternativa segue a ordem Claude → Antigravity', () => {
  assert.equal(alternative([]), 'claude:sonnet');
  assert.equal(alternative(['claude']), 'agy:gemini-high');
});

test('alternativa pula quem está sem cota', () => {
  health.claude = { bloqueadoAte: Date.now() + HOUR };
  assert.equal(outOfQuota('claude'), true);
  assert.equal(alternative([]), 'agy:gemini-high');
});

test('alternativa com bloqueio vencido volta a usar o provedor', () => {
  health.claude = { bloqueadoAte: Date.now() - 1000 };
  assert.equal(alternative([]), 'claude:sonnet');
});

test('só gratuito nunca devolve provedor pago', () => {
  assert.equal(alternative(['gemini'], true), 'ollama:' + (process.env.OLLAMA_MODEL || 'qwen3:8b'));
});

test('sem nenhum cérebro disponível devolve null', () => {
  providers.ollama.models = [];
  assert.equal(alternative(['claude', 'agy', 'gemini', 'copilot']), null);
});

test('orçamento estourado deixa o provedor sem cota (selo amarelo) mesmo sem erro 429', async () => {
  const { usageInfo: usage } = await import('./quota.ts');
  const { state } = await import('../core/store.ts');
  const before = state.settings.orcamentos;
  const qty = usage.pedidos.length;
  state.settings.orcamentos = { 'agy:semana': 3 };
  for (let i = 0; i < 3; i++) usage.pedidos.push({ p: 'agy', t: Date.now() - 1000, k: 0 }); // direto no array: não grava em disco
  try {
    assert.equal(outOfQuota('agy'), true);
    assert.notEqual(alternative(['claude']), 'agy:gemini-high');
  } finally {
    usage.pedidos.splice(qty);
    state.settings.orcamentos = before;
  }
});
