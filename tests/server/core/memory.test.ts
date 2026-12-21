import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFact, memoryForPrompt } from '../../../server/core/memory.ts';

test('a new fact goes on top; the same fact again moves up instead of repeating', () => {
  let m = addFact('', 'Owner prefers short reports', '2026-12-20', 'Weekly plan');
  m = addFact(m, 'Project X uses pnpm', '2026-12-21');
  m = addFact(m, 'owner prefers SHORT reports', '2026-12-22', 'Chat');
  assert.equal(m, '- 2026-12-22 owner prefers SHORT reports · from: Chat\n- 2026-12-21 Project X uses pnpm\n');
  assert.equal(addFact(m, '   ', '2026-12-22'), m);
});

test('only the first lines reach the prompt', () => {
  const text = Array.from({ length: 5 }, (_, i) => `- fact ${i}`).join('\n');
  const p = memoryForPrompt(text, 3);
  assert.match(p, /- fact 2\n\(2 older lines not loaded\)/);
  assert.doesNotMatch(p, /fact 3/);
  assert.equal(memoryForPrompt(''), '');
});
