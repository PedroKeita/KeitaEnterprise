import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDeadline, modeWithDeadline } from '../../../server/core/validation.ts';

const DAY = 86400000;

test('date without time lasts until the end of the local day (not a day early due to timezone)', () => {
  const d = new Date(readDeadline('2026-12-20'));
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 20);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 59);
});

test('date with time is respected; empty or garbage gives NaN', () => {
  assert.equal(new Date(readDeadline('2026-12-20T10:30')).getHours(), 10);
  assert.ok(Number.isNaN(readDeadline('')));
  assert.ok(Number.isNaN(readDeadline('tomorrow')));
  assert.ok(Number.isNaN(readDeadline(undefined)));
});

test('normal with a deadline of 2 days or more becomes prazo (local AI)', () => {
  const now = Date.now();
  assert.equal(modeWithDeadline('normal', now + 2 * DAY, now), 'prazo');
  assert.equal(modeWithDeadline('normal', now + 2 * DAY - 1, now), 'normal');
});

test('urgente and no deadline do not change', () => {
  const nowTs = Date.now();
  assert.equal(modeWithDeadline('urgente', nowTs + 10 * DAY, nowTs), 'urgente');
  assert.equal(modeWithDeadline('normal', NaN, nowTs), 'normal');
});
