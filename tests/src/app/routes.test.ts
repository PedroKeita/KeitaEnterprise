import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRoute, pathOf, restorable, startRoute } from '../../../src/app/routes.ts';

test('fixed segments win over parameters, and parameters are decoded', () => {
  assert.equal(matchRoute('/tasks/new')?.def.name, 'new-task');
  assert.deepEqual(matchRoute('/tasks/t_12')?.params, { id: 't_12' });
  assert.equal(matchRoute('/office/board')?.def.name, 'office-board');
  assert.deepEqual(matchRoute('#/office/b%201/2')?.params, { building: 'b 1', floor: '2' });
  assert.equal(matchRoute('/nowhere'), null);
  assert.equal(pathOf('task', { id: 'a/b' }), '/tasks/a%2Fb');
});

test('the app reopens at the last office, page or panel, never at a modal or a detail', () => {
  assert.equal(restorable('/tasks'), true);
  assert.equal(restorable('/office/b1'), true);
  assert.equal(restorable('/tasks/t_1'), false);
  assert.equal(restorable('/tasks/new'), false);
});

test('where the app opens: setup first, then the notification, then Home when something changed, then the last place', () => {
  const base = { onboarded: true, hash: '', changed: false, last: null };
  assert.equal(startRoute({ ...base, onboarded: false }), null);
  assert.equal(startRoute({ ...base, hash: '/decisions/t_9', changed: true }), '/decisions/t_9');
  assert.equal(startRoute({ ...base, changed: true, last: '/tasks' }), '/home');
  assert.equal(startRoute({ ...base, last: '/tasks' }), '/tasks');
  assert.equal(startRoute({ ...base, last: '/home' }), '/office');
  assert.equal(startRoute(base), '/office');
});
