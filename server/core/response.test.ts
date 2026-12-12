import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateResponse } from './response.ts';

test('resposta normal é aceita', () => {
  const r = evaluateResponse('Fiz o levantamento pedido. Encontrei três opções de hospedagem, com prós e contras de cada uma abaixo.');
  assert.equal(r.ok, true);
});

test('resposta vazia ou só espaços é suspeita', () => {
  assert.equal(evaluateResponse('').ok, false);
  assert.equal(evaluateResponse('   \n ').ok, false);
  assert.equal(evaluateResponse(undefined).ok, false);
});

test('resposta curta demais é suspeita', () => {
  const r = evaluateResponse('ok');
  assert.equal(r.ok, false);
  assert.match(r.motivo, /curta/);
});

test('limite de passos é suspeito', () => {
  const r = evaluateResponse('Parei aqui porque atingi o limite de passos para esta tarefa.');
  assert.equal(r.ok, false);
  assert.match(r.motivo, /limite de passos/);
});

test('mensagens de erro e de cota disfarçadas de resposta são suspeitas', () => {
  for (const t of [
    'Erro: falha ao conectar',
    'You have hit your usage limit. Resets in 3h.',
    'Rate limit exceeded, try again later',
    'Desculpe, não consegui concluir a tarefa.',
    "I'm sorry, but I can't help with that request right now.",
  ]) assert.equal(evaluateResponse(t).ok, false, t);
});

test('resposta longa que só menciona erro no meio continua aceita', () => {
  const t = 'Revisei o módulo de pagamentos. ' + 'Detalhe técnico relevante. '.repeat(10) + 'Um dos testes mostrava "Erro: timeout", que corrigi aumentando o prazo.';
  assert.equal(evaluateResponse(t).ok, true);
});
