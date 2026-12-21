import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTaskUsage } from '../../../server/ai/quota.ts';
import { nextBackoff } from '../../../server/ai/claudeUsage.ts';

test('a task sums calls and tokens per AI', () => {
  let u = addTaskUsage(undefined, 'claude', 1200);
  u = addTaskUsage(u, 'ollama', 300);
  u = addTaskUsage(u, 'claude', 800.4);
  assert.deepEqual(u, { chamadas: 3, tokens: 2300, por: { claude: { chamadas: 2, tokens: 2000 }, ollama: { chamadas: 1, tokens: 300 } } });
});

test('a 429 on the usage reading waits longer each time, up to an hour; success resets', () => {
  assert.equal(nextBackoff(429, null, 0), 6 * 60_000);
  assert.equal(nextBackoff(429, null, 6 * 60_000), 12 * 60_000);
  assert.equal(nextBackoff(429, null, 50 * 60_000), 60 * 60_000);
  assert.equal(nextBackoff(429, '120', 0), 120_000);
  assert.equal(nextBackoff(200, null, 12 * 60_000), 0);
});
