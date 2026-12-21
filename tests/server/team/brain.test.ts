import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { taskBrain } from '../../../server/team/agents.ts';
import { providers } from '../../../server/ai/providers.ts';

const leader = { id: 'a1', name: 'Vera', rank: 'chefe', departmentId: 'dep_pesquisa' };
const member = { id: 'a2', name: 'Bia', rank: 'agente', departmentId: 'dep_docs' };
const taskItem = (extra = {}) => ({ id: 't', modo: 'normal', model: '', ...extra });

beforeEach(() => {
  providers.claude.available = true;
  providers.ollama.models = [{ id: 'qwen3:8b' }];
});

test('a hand-picked AI overrides everything', () => {
  const m = taskBrain(member, taskItem({ model: 'copilot:default', modo: 'urgente' }));
  assert.equal(m.ag.model, 'copilot:default');
  assert.equal(m.effort, 'low');
});

test('urgent uses Claude Sonnet at low effort, without reflection', () => {
  const m = taskBrain(leader, taskItem({ modo: 'urgente' }));
  assert.equal(m.ag.model, 'claude:sonnet');
  assert.equal(m.effort, 'low');
  assert.equal(m.refletir, false);
});

test('deadline runs free on the local AI, and Research gets no web', () => {
  const m = taskBrain(leader, taskItem({ modo: 'prazo' }));
  assert.equal(m.ag.model, 'ollama:' + (process.env.OLLAMA_MODEL || 'qwen3:8b'));
  assert.equal(m.ag._soGratis, true);
  assert.equal(m.semWeb, true);
});

test('normal: a chief thinks at medium effort, an agent at low', () => {
  assert.equal(taskBrain(leader, taskItem()).effort, 'medium');
  assert.equal(taskBrain(member, taskItem()).effort, 'low');
});

test('a hand-picked free AI on a deadline task keeps the paid ones out', () => {
  assert.equal(taskBrain(member, taskItem({ modo: 'prazo', model: 'gemini:x' })).ag._soGratis, true);
  assert.equal(taskBrain(member, taskItem({ modo: 'prazo', model: 'claude:opus' })).ag._soGratis, false);
});
