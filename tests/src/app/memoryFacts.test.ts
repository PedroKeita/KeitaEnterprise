import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFacts, factsText } from '../../../src/app/memoryFacts.ts';

test('memory lines round-trip: date, fact and source survive an edit', () => {
  const text = '- 2026-12-21 The database uses PostgreSQL 16 · from: Migrate\n- Never run migrations on Fridays\n';
  const facts = parseFacts(text);
  assert.deepEqual(facts[0], { date: '2026-12-21', text: 'The database uses PostgreSQL 16', from: 'Migrate' });
  assert.deepEqual(facts[1], { date: '', text: 'Never run migrations on Fridays', from: '' });
  assert.equal(factsText(facts), text);
  assert.equal(factsText([]), '');
});
