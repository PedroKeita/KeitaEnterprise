import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskState, DONE_FOR_MS, DESK_STATES, DESK_STATE_TEXT } from '../../../src/app/deskState.ts';

const A = { id: 'ag1', status: 'livre' };
const T = (status, extra = {}) => ({ id: Math.random().toString(36), agentId: 'ag1', status, updatedAt: 1000, ...extra });

test('free agent without tasks has no desk state', () => {
  assert.equal(deskState(A, []), null);
  assert.equal(deskState(null, []), null);
});

test('each task status maps to its desk state', () => {
  const now = 2000;
  assert.equal(deskState(A, [T('pendente')], now), 'pending');
  assert.equal(deskState(A, [T('aguardando')], now), 'pending');
  assert.equal(deskState(A, [T('em_andamento')], now), 'in-progress');
  assert.equal(deskState(A, [T('precisa_dono')], now), 'needs-decision');
  assert.equal(deskState(A, [T('concluida', { revisao: 'pendente' })], now), 'ready-for-review');
  assert.equal(deskState(A, [T('concluida')], now), 'done');
  assert.equal(deskState(A, [T('erro')], now), 'error');
  assert.equal(deskState(A, [T('pausada')], now), 'interrupted');
  assert.equal(deskState(A, [T('interrompida')], now), 'interrupted');
  assert.equal(deskState({ ...A, status: 'aguardando' }, [T('em_andamento')], now), 'waiting');
});

test('needs-decision wins, old errors and old done tasks fade', () => {
  assert.equal(deskState(A, [T('em_andamento'), T('precisa_dono')], 2000), 'needs-decision');
  assert.equal(deskState(A, [T('erro', { updatedAt: 1 }), T('concluida', { updatedAt: 5 })], 10), 'done');
  assert.equal(deskState(A, [T('concluida', { updatedAt: 0 })], DONE_FOR_MS + 1), null);
  assert.equal(deskState(A, [T('em_andamento', { agentId: 'other' })], 2000), null);
});

test('every state has a label', () => {
  for (const s of DESK_STATES) assert.ok(DESK_STATE_TEXT[s]);
});
