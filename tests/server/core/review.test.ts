import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustmentFrom, adjustmentsSummary, costKind, typicalMinutes } from '../../../server/core/review.ts';

test('adjustment: stores the text and the previous deliverable; empty is an error', () => {
  const { adjustment } = adjustmentFrom('Include the refund flow', '# README\nPayments', 7);
  assert.deepEqual(adjustment, { texto: 'Include the refund flow', anterior: '# README\nPayments', em: 7 });
  assert.ok(adjustmentFrom('  ', 'x').error);
});

test('adjustment summary has the request, the previous ones and the previous deliverable', () => {
  assert.equal(adjustmentsSummary([]), '');
  const s = adjustmentsSummary([
    { texto: 'Shorter', anterior: 'v1', em: 1 },
    { texto: 'Include refund', anterior: 'v2 of README', em: 2 },
  ]);
  assert.match(s, /Adjustment: Include refund/);
  assert.match(s, /1\. Shorter/);
  assert.match(s, /v2 of README/);
  assert.doesNotMatch(s, /\bv1\b/);
});

test('cost kind per AI: subscription, local, API and simulated', () => {
  assert.equal(costKind('claude'), 'assinatura');
  assert.equal(costKind('copilot'), 'assinatura');
  assert.equal(costKind('ollama'), 'local');
  assert.equal(costKind('gemini'), 'api');
  assert.equal(costKind('openai'), 'api');
  assert.equal(costKind('mock'), 'simulado');
  assert.equal(costKind(null), 'simulado');
});

test('typical duration: median of finished top-level tasks, preferring the employee own', () => {
  const t = (agentId, min, extra = {}) => ({ agentId, status: 'concluida', parentId: null, createdAt: 0, updatedAt: min * 60000, ...extra });
  const tasks = [t('a', 10), t('a', 20), t('a', 30), t('b', 100), t('b', 1, { parentId: 'x' }), t('b', 5, { status: 'erro' })];
  assert.equal(typicalMinutes(tasks, 'a'), 20);
  assert.equal(typicalMinutes(tasks, 'b'), 30); // too few from b: uses all finished top-level tasks (10, 20, 30, 100)
  assert.equal(typicalMinutes([], 'a'), null);
});
