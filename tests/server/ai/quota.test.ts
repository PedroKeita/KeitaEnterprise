import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { returnTime, alternative, outOfQuota, health } from '../../../server/ai/quota.ts';
import { providers } from '../../../server/ai/common.ts';

const HOUR = 3600000;

beforeEach(() => {
  // clean in-memory state (writes nothing to disk)
  for (const k of Object.keys(health)) delete health[k];
  providers.claude.available = true;
  providers.agy.available = true;
  providers.agy.models = ['gemini-high', 'gemini-low'];
  providers.copilot.available = true;
  providers.ollama.models = [{ id: 'qwen3:8b' }];
});

test('returnTime reads "resets in 2h30m"', () => {
  const t = returnTime('Limit reached, resets in 2h30m');
  assert.ok(Math.abs(t - (Date.now() + 2.5 * HOUR)) < 5000);
});

test('returnTime reads minutes only', () => {
  const t = returnTime('resets in 45m');
  assert.ok(Math.abs(t - (Date.now() + 45 * 60000)) < 5000);
});

test('returnTime reads epoch after a pipe', () => {
  assert.equal(returnTime('Claude AI usage limit reached|1765400000'), 1765400000 * 1000);
});

test('returnTime reads "resets 11:50pm" as a future time', () => {
  const t = returnTime('resets 11:50pm');
  const d = new Date(t);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 50);
  assert.ok(t > Date.now());
});

test('returnTime returns null without a recognizable time', () => {
  assert.equal(returnTime('quota exceeded'), null);
});

test('alternative follows the order Claude → Antigravity', () => {
  assert.equal(alternative([]), 'claude:sonnet');
  assert.equal(alternative(['claude']), 'agy:gemini-high');
});

test('alternative skips providers out of quota', () => {
  health.claude = { bloqueadoAte: Date.now() + HOUR };
  assert.equal(outOfQuota('claude'), true);
  assert.equal(alternative([]), 'agy:gemini-high');
});

test('alternative with an expired block uses the provider again', () => {
  health.claude = { bloqueadoAte: Date.now() - 1000 };
  assert.equal(alternative([]), 'claude:sonnet');
});

test('free-only never returns a paid provider', () => {
  assert.equal(alternative(['gemini'], true), 'ollama:' + (process.env.OLLAMA_MODEL || 'qwen3:8b'));
});

test('with no brain available returns null', () => {
  providers.ollama.models = [];
  assert.equal(alternative(['claude', 'agy', 'gemini', 'copilot']), null);
});

test('exceeded budget leaves the provider out of quota (yellow badge) even without a 429 error', async () => {
  const { usageInfo: usage } = await import('../../../server/ai/quota.ts');
  const { state } = await import('../../../server/core/store.ts');
  const before = state.settings.orcamentos;
  const qty = usage.pedidos.length;
  state.settings.orcamentos = { 'agy:semana': 3 };
  for (let i = 0; i < 3; i++) usage.pedidos.push({ p: 'agy', t: Date.now() - 1000, k: 0 }); // straight into the array: does not write to disk
  try {
    assert.equal(outOfQuota('agy'), true);
    assert.notEqual(alternative(['claude']), 'agy:gemini-high');
  } finally {
    usage.pedidos.splice(qty);
    state.settings.orcamentos = before;
  }
});
