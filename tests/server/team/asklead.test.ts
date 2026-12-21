import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// a subtask asks whoever delegated it (V2 / O3); simulation only, no AI is called
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-teste-'));
const { state } = await import('../../../server/core/store.ts');
const { createTask, askLead } = await import('../../../server/team/agents.ts');
const [lead, worker] = state.agents;
lead.model = 'simulacao';
worker.model = 'simulacao';

test('the question and the answer land on both timelines', async () => {
  const parent = createTask({ agentId: lead.id, title: 'Plan the launch', description: 'Two channels only' });
  const sub = createTask({ agentId: worker.id, title: 'Draft the post', description: '', parentId: parent.id, createdBy: lead.id });
  const answer = await askLead(sub, worker, 'Instagram or LinkedIn first?');
  assert.ok(answer.startsWith(`${lead.name} answered:`) || answer.startsWith(`${lead.name} could not answer`), answer);
  assert.ok(sub.log.some((l) => l.text === `Asked ${lead.name}: Instagram or LinkedIn first?`));
  assert.ok(parent.log.some((l) => l.text === `${worker.name} asked: Instagram or LinkedIn first?`));
});

test('an empty question is refused', async () => {
  const sub = createTask({ agentId: worker.id, title: 'x', description: '' });
  assert.match(await askLead(sub, worker, '   '), /^Erro:/);
});
