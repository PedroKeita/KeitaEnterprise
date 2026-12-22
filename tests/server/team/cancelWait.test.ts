import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-cw-'));
const { state } = await import('../../../server/core/store.ts');
const { createTask, cancelTask, waitUntil, resumeTask } = await import('../../../server/team/agents.ts');

test('a canceled task ends for good: it cannot be resumed or canceled again', () => {
  const t: any = createTask({ agentId: state.agents[1].id, title: 'Cancel me', description: '' });
  t.status = 'pausada';
  cancelTask(t.id);
  assert.equal(t.status, 'interrompida');
  assert.equal(t.cancelada, true);
  assert.throws(() => resumeTask(t.id), /not paused/);
  assert.throws(() => cancelTask(t.id), /already ended/);
});

test('a running task is canceled after its current step; waiting puts a stopped task back in the queue at a time', () => {
  const run: any = createTask({ agentId: state.agents[1].id, title: 'Running', description: '' });
  run.status = 'em_andamento';
  cancelTask(run.id);
  assert.equal(run.pausar, true);
  assert.equal(run.cancelar, true);
  const failed: any = createTask({ agentId: state.agents[1].id, title: 'Out of quota', description: '' });
  failed.status = 'erro';
  assert.throws(() => waitUntil(failed.id, Date.now() - 1000), /future/);
  const at = Date.now() + 3600e3;
  waitUntil(failed.id, at);
  assert.equal(failed.status, 'pendente');
  assert.equal(failed.esperarAte, at);
  assert.throws(() => waitUntil(failed.id, at), /stopped task/);
});
