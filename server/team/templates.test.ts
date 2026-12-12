import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTemplate } from './templates.ts';

const base = {
  departments: [{ id: 'dep_diretoria' }, { id: 'dep_estudos' }, { id: 'dep_qa' }],
  rooms: [{ departmentId: 'dep_estudos' }, { departmentId: 'dep_qa' }],
  agents: [{ id: 'a1', departmentId: 'dep_estudos' }, { id: 'a2', departmentId: 'dep_qa' }],
};

test('modelo Estudos mantém só os departamentos dele', () => {
  const r = applyTemplate(base, 'estudos');
  assert.deepEqual(r.departments.map((d) => d.id), ['dep_diretoria', 'dep_estudos']);
  assert.deepEqual(r.agents.map((a) => a.id), ['a1']);
  assert.equal(r.rooms.length, 1);
});

test('modelo Completa devolve tudo e não altera a original', () => {
  assert.equal(applyTemplate(base, 'completa').agents.length, 2);
  applyTemplate(base, 'estudos');
  assert.equal(base.agents.length, 2);
});

test('modelo desconhecido gera erro', () => {
  assert.throws(() => applyTemplate(base, 'toString'));
});
