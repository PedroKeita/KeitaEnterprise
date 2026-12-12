import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cerebroDaTarefa } from './agents.ts';
import { providers } from '../ai/providers.ts';

const chefe = { id: 'a1', name: 'Vera', rank: 'chefe', departmentId: 'dep_pesquisa' };
const agente = { id: 'a2', name: 'Bia', rank: 'agente', departmentId: 'dep_docs' };
const tarefa = (extra = {}) => ({ id: 't', modo: 'normal', model: '', ...extra });

beforeEach(() => {
  providers.claude.available = true;
  providers.ollama.models = [{ id: 'qwen3:8b' }];
});

test('IA escolhida à mão vale acima de tudo', () => {
  const m = cerebroDaTarefa(agente, tarefa({ model: 'copilot:default', modo: 'urgente' }));
  assert.equal(m.ag.model, 'copilot:default');
  assert.equal(m.effort, 'low');
});

test('urgente usa Claude Sonnet em esforço baixo, sem reflexão', () => {
  const m = cerebroDaTarefa(chefe, tarefa({ modo: 'urgente' }));
  assert.equal(m.ag.model, 'claude:sonnet');
  assert.equal(m.effort, 'low');
  assert.equal(m.refletir, false);
});

test('prazo roda grátis na IA local, e a Pesquisa fica sem web', () => {
  const m = cerebroDaTarefa(chefe, tarefa({ modo: 'prazo' }));
  assert.equal(m.ag.model, 'ollama:' + (process.env.OLLAMA_MODEL || 'qwen3:8b'));
  assert.equal(m.ag._soGratis, true);
  assert.equal(m.semWeb, true);
});

test('normal: chefe pensa em esforço médio, agente em baixo', () => {
  assert.equal(cerebroDaTarefa(chefe, tarefa()).effort, 'medium');
  assert.equal(cerebroDaTarefa(agente, tarefa()).effort, 'low');
});

test('IA grátis escolhida à mão numa tarefa com prazo mantém os pagos de fora', () => {
  assert.equal(cerebroDaTarefa(agente, tarefa({ modo: 'prazo', model: 'gemini:x' })).ag._soGratis, true);
  assert.equal(cerebroDaTarefa(agente, tarefa({ modo: 'prazo', model: 'claude:opus' })).ag._soGratis, false);
});
