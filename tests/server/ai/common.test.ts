import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prune, KEEP_RESULTS, TRIM_AT } from '../../../server/ai/common.ts';

const outcome = (n: number) => `[RESULT OF ler_projeto]\n${'line of code xx\n'.repeat(Math.ceil((TRIM_AT + 100) / 16))}end ${n}`;

test('summarizes old results and keeps the latest ones whole', async () => {
  const t = Array.from({ length: KEEP_RESULTS + 2 }, (_, i) => outcome(i));
  await prune(t, async () => 'short summary');
  assert.match(t[0], /^\[RESULT OF ler_projeto\]\n\(summary of old result/);
  assert.match(t[0], /short summary/);
  assert.match(t[1], /short summary/);
  assert.equal(t.at(-1), outcome(KEEP_RESULTS + 1));
});

test('without local AI (or if it fails) trims the text as before', async () => {
  const t = Array.from({ length: KEEP_RESULTS + 2 }, (_, i) => outcome(i));
  await prune(t, async () => { throw new Error('ollama off'); });
  assert.match(t[0], /old result trimmed/);
  await prune(t, async () => null);
  assert.match(t[1], /old result trimmed/);
});

test('does not re-summarize what was already summarized nor short texts', async () => {
  let callCount = 0;
  const t = ['[RESULT OF x]\nshort', ...Array.from({ length: KEEP_RESULTS + 1 }, (_, i) => outcome(i))];
  await prune(t, async () => { callCount++; return 'r'; });
  await prune(t, async () => { callCount++; return 'r'; });
  assert.equal(callCount, 1);
  assert.equal(t[0], '[RESULT OF x]\nshort');
});
