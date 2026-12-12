import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { taskBrain } from './agents.ts';
import { providers } from '../ai/providers.ts';

const leader = { id: 'a1', name: 'Vera', rank: 'chefe', departmentId: 'dep_pesquisa' };
const member = { id: 'a2', name: 'Bia', rank: 'agente', departmentId: 'dep_docs' };
const taskItem = (extra = {}) => ({ id: 't', modo: 'normal', model: '', ...extra });

beforeEach(() => {
  providers.claude.available = true;
  providers.ollama.models = [{ id: 'qwen3:8b' }];
});

test('IA escolhida à mão vale acima de tudo', () => {
  const m = taskBrain(member, taskItem({ model: 'copilot:default', modo: 'urgente' }));
  assert.equal(m.ag.model, 'copilot:default');
  assert.equal(m.effort, 'low');
});

test('urgente usa Claude Sonnet em esforço baixo, sem reflexão', () => {
  const m = taskBrain(leader, taskItem({ modo: 'urgente' }));
  assert.equal(m.ag.model, 'claude:sonnet');
  assert.equal(m.effort, 'low');
  assert.equal(m.refletir, false);
});

test('prazo roda grátis na IA local, e a Pesquisa fica sem web', () => {
  const m = taskBrain(leader, taskItem({ modo: 'prazo' }));
  assert.equal(m.ag.model, 'ollama:' + (process.env.OLLAMA_MODEL || 'qwen3:8b'));
  assert.equal(m.ag._soGratis, true);
  assert.equal(m.semWeb, true);
});

test('normal: chefe pensa em esforço médio, agente em baixo', () => {
  assert.equal(taskBrain(leader, taskItem()).effort, 'medium');
  assert.equal(taskBrain(member, taskItem()).effort, 'low');
});

test('IA grátis escolhida à mão numa tarefa com prazo mantém os pagos de fora', () => {
  assert.equal(taskBrain(member, taskItem({ modo: 'prazo', model: 'gemini:x' })).ag._soGratis, true);
  assert.equal(taskBrain(member, taskItem({ modo: 'prazo', model: 'claude:opus' })).ag._soGratis, false);
});
