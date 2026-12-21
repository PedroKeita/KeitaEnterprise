import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// saves to the state: temporary data folder, and the employee uses the simulation (no AI is called)
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-teste-'));
const { state } = await import('../../../server/core/store.ts');
const { createTask, pauseTask, resumeTask, approveTask, requestAdjustment, runTaskNow } = await import('../../../server/team/agents.ts');
const agent = state.agents[0];
agent.model = 'simulacao';
const newTask = (status = 'pendente') => Object.assign(createTask({ agentId: agent.id, title: 'Document payments', description: '' }) as any, { status });

test('pausing a queued task stops it at once; a running one is only flagged; a finished one throws', () => {
  const queued = newTask('pendente');
  pauseTask(queued.id);
  assert.equal(queued.status, 'pausada');
  const running = newTask('em_andamento');
  pauseTask(running.id);
  assert.equal(running.status, 'em_andamento');
  assert.equal(running.pausar, true);
  assert.throws(() => pauseTask(newTask('concluida').id), /can be paused/);
});

test('a paused queued task does not start when its turn comes', async () => {
  const t = newTask('pausada');
  await runTaskNow(t.id);
  assert.equal(t.status, 'pausada');
});

test('resuming puts a paused task back in the queue; any other status throws', () => {
  const t = newTask('pausada');
  t.pausar = true;
  resumeTask(t.id);
  assert.ok(['pendente', 'em_andamento'].includes(t.status));
  assert.equal(t.pausar, undefined);
  assert.throws(() => resumeTask(newTask('concluida').id), /not paused/);
});

test('a finished deliverable awaits review; approving marks it approved', async () => {
  const t = newTask('pendente');
  await runTaskNow(t.id);
  assert.equal(t.status, 'concluida');
  assert.equal(t.revisao, 'pendente');
  await approveTask(t.id);
  assert.equal(t.revisao, 'aprovada');
  await assert.rejects(() => approveTask(newTask('erro').id), /finished task/);
});

test('requesting a change stores the request and the previous deliverable and runs again', () => {
  const t = newTask('concluida');
  t.result = 'README v1';
  t.revisao = 'pendente';
  requestAdjustment(t.id, 'Include refunds');
  assert.equal(t.ajustes.length, 1);
  assert.equal(t.ajustes[0].anterior, 'README v1');
  assert.equal(t.revisao, undefined);
  assert.ok(['pendente', 'em_andamento'].includes(t.status));
  assert.throws(() => requestAdjustment(newTask('concluida').id, ' '), /Write what needs to change/);
});
