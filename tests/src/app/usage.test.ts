import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeUsage, usageText } from '../../../src/app/usage.ts';

test('the cost of a task includes its delegated parts', () => {
  const tasks = [
    { id: 'a', uso: { chamadas: 2, tokens: 1500 } },
    { id: 'b', parentId: 'a', uso: { chamadas: 3, tokens: 22000 } },
    { id: 'c', parentId: 'b' },
    { id: 'x', uso: { chamadas: 9, tokens: 1 } },
  ];
  assert.deepEqual(treeUsage(tasks[0], tasks), { chamadas: 5, tokens: 23500 });
  assert.equal(usageText(treeUsage(tasks[0], tasks)), '5 AI calls · 23.5k tokens');
  assert.equal(usageText({ chamadas: 0, tokens: 0 }), '');
});
