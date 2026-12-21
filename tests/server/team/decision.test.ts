import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decisionFromTool } from '../../../server/core/decision.ts';

// the test task is saved in the state: use a temporary data folder so the real company is never touched
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-teste-'));
const { state } = await import('../../../server/core/store.ts');
const { createTask, answerDecision } = await import('../../../server/team/agents.ts');
// the task really resumes on answering: the employee uses the simulation so no AI is called
state.agents[0].model = 'simulacao';

function pausedTask() {
  const agent = state.agents[0];
  const t: any = createTask({ agentId: agent.id, title: 'Document payments', description: '' });
  t.status = 'precisa_dono';
  t.decisao = decisionFromTool({ pergunta: 'README or wiki?', opcoes: ['README', 'Wiki'], recomendada: 0 }, agent.id).decision;
  return t;
}

test('answering the decision stores the answer, clears the question and puts the task back in the queue', () => {
  const t = pausedTask();
  answerDecision(t.id, 1, 'with an index');
  assert.equal(t.decisao, undefined);
  assert.equal(t.decisoes.length, 1);
  assert.equal(t.decisoes[0].resposta, 'Wiki. Owner note: with an index');
  assert.ok(['pendente', 'em_andamento'].includes(t.status));
  assert.match(t.log.map((l) => l.text).join('\n'), /You decided: Wiki/);
});

test('an invalid answer or a task not waiting for a decision throws without touching the task', () => {
  const t = pausedTask();
  assert.throws(() => answerDecision(t.id, 9, ''), /Invalid option/);
  assert.equal(t.status, 'precisa_dono');
  assert.throws(() => answerDecision(t.id, null, ''), /Pick an option/);
  const other: any = createTask({ agentId: state.agents[0].id, title: 'x', description: '' });
  assert.throws(() => answerDecision(other.id, 0, ''), /not waiting/);
  assert.throws(() => answerDecision('tsk_nada', 0, ''), /not found/);
});
