import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entriesFrom, search } from '../../../src/app/palette.ts';

const state = {
  agents: [{ id: 'ag_marina', name: 'Marina', role: 'Right hand', departmentId: 'dep_fac' }, { id: 'ag_mario', name: 'Mário', role: 'Agent', departmentId: 'dep_fac' }],
  departments: [{ id: 'dep_fac', name: 'Faculdade', description: 'College work' }],
  rooms: [], tasks: [{ id: 't1', title: 'Document the payments module', agentId: 'ag_marina', updatedAt: 1 }],
};

test('accents and case are ignored, every word must match, names beat details', () => {
  const all = entriesFrom(state, [{ path: 'docs/payments-readme.md' }]);
  assert.deepEqual(search(all, 'mario').map((e) => e.id), ['ag_mario']);
  assert.deepEqual(search(all, 'payments').map((e) => e.kind), ['deliverable', 'task'], 'a name that starts with the word ranks first');
  assert.deepEqual(search(all, 'payments zebra'), []);
  assert.equal(search(all, 'faculdade')[0].id, 'dep_fac', 'the department name ranks above employees whose detail mentions it');
});

test('an empty box shows the actions; a query can find an action', () => {
  const all = entriesFrom(state);
  assert.ok(search(all, '').every((e) => e.kind === 'action'));
  assert.equal(search(all, 'new task')[0].id, 'new-task');
});
