import test from 'node:test';
import assert from 'node:assert/strict';
import { currentStage, stages, storyLine } from '../../../src/app/taskStage.ts';

const L = (...texts: string[]) => texts.map((text, i) => ({ text, at: i }));

test('stage comes from the timeline and the status', () => {
  assert.equal(currentStage({ status: 'pendente', log: [] }), 'fila');
  assert.equal(currentStage({ status: 'em_andamento', log: L('Ana started the task', 'Thinking with claude:sonnet') }), 'executando');
  assert.equal(currentStage({ status: 'em_andamento', log: L('Ana started the task', 'Reflection 1: Ana is reviewing her own draft') }), 'revisando');
  assert.equal(currentStage({ status: 'em_andamento', log: L('Ana started the task', 'QA: checking 2 file(s)') }), 'verificando');
  assert.equal(currentStage({ status: 'concluida', log: [] }), 'pronta');
  // on restart (change request, decision), only what came after the last start counts
  assert.equal(currentStage({ status: 'em_andamento', log: L('Ana started the task', 'QA: ok', 'Task done', 'Ana started the task') }), 'executando');
  assert.equal(currentStage({ status: 'pausada', log: L('Ana started the task', 'Thinking with claude', 'Paused: progress is kept') }), 'executando');
});

test('five stages with done, now and to do', () => {
  const s = stages({ status: 'em_andamento', log: L('Ana started the task', 'Reflection 1: reviewing') });
  assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'now', 'todo', 'todo']);
  assert.ok(stages({ status: 'concluida' }).every((x) => x.state === 'done'));
});

test('story line leaves out technical lines', () => {
  const log = L('Ana started the task', 'Thinking with claude:sonnet', 'claude:sonnet answered in 3 s', 'Delegated "Tests" to Leo', 'Saved docs/x.md', 'Task done');
  assert.deepEqual(storyLine(log).map((l) => l.text), ['Ana started the task', 'Delegated "Tests" to Leo', 'Saved docs/x.md', 'Task done']);
  assert.equal(storyLine(log, 2).length, 2);
});

test('logs written in Portuguese before the English switch still work', () => {
  assert.equal(currentStage({ status: 'em_andamento', log: L('Ana começou a tarefa', 'Reflexão 1: revisando') }), 'revisando');
  assert.deepEqual(storyLine(L('Ana começou a tarefa', 'Pensando com claude', 'Tarefa concluída')).map((l) => l.text), ['Ana começou a tarefa', 'Tarefa concluída']);
});
