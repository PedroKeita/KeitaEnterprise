import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldNotify, attentionTitle, COOLDOWN_MS } from '../../../src/app/notifyGate.ts';

test('the same notification within the cooldown shows once; looking at the app shows none', () => {
  const recent = new Map<string, number>();
  assert.equal(shouldNotify(recent, 'decisao-t1', 1000, false), true);
  assert.equal(shouldNotify(recent, 'decisao-t1', 1000 + COOLDOWN_MS - 1, false), false);
  assert.equal(shouldNotify(recent, 'decisao-t1', 1000 + COOLDOWN_MS, false), true);
  assert.equal(shouldNotify(recent, 'decisao-t2', 2000, true), false);
});

test('the title counts what is waiting', () => {
  assert.equal(attentionTitle('Keita Enterprise', 2), '(2) Keita Enterprise');
  assert.equal(attentionTitle('Keita Enterprise', 0), 'Keita Enterprise');
});
