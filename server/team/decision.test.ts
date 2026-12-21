import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decisionFromTool } from '../core/decision.ts';

// a tarefa de teste é salva no estado: usa uma pasta de dados temporária para não tocar na empresa de verdade
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-teste-'));
const { state } = await import('../core/store.ts');
const { createTask, answerDecision } = await import('./agents.ts');

function pausedTask() {
  const agent = state.agents[0];
  const t: any = createTask({ agentId: agent.id, title: 'Documentar pagamentos', description: '' });
  t.status = 'precisa_dono';
  t.decisao = decisionFromTool({ pergunta: 'README ou wiki?', opcoes: ['README', 'Wiki'], recomendada: 0 }, agent.id).decision;
  return t;
}

test('responder a decisão guarda a resposta, limpa a pergunta e devolve a tarefa à fila', () => {
  const t = pausedTask();
  answerDecision(t.id, 1, 'com índice');
  assert.equal(t.decisao, undefined);
  assert.equal(t.decisoes.length, 1);
  assert.equal(t.decisoes[0].resposta, 'Wiki. Observação do dono: com índice');
  assert.ok(['pendente', 'em_andamento'].includes(t.status));
  assert.match(t.log.map((l) => l.text).join('\n'), /Você decidiu: Wiki/);
});

test('resposta inválida ou tarefa que não espera decisão dão erro sem mexer na tarefa', () => {
  const t = pausedTask();
  assert.throws(() => answerDecision(t.id, 9, ''), /Opção inválida/);
  assert.equal(t.status, 'precisa_dono');
  assert.throws(() => answerDecision(t.id, null, ''), /Escolha uma opção/);
  const other: any = createTask({ agentId: state.agents[0].id, title: 'x', description: '' });
  assert.throws(() => answerDecision(other.id, 0, ''), /não está esperando/);
  assert.throws(() => answerDecision('tsk_nada', 0, ''), /não encontrada/);
});
