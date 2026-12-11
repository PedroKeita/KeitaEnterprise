import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerDificuldade, pedidoDeClassificacao } from './dificuldade.ts';

test('entende FACIL e DIFICIL, com ou sem acento e caixa', () => {
  assert.equal(lerDificuldade('FACIL'), 'facil');
  assert.equal(lerDificuldade('fácil'), 'facil');
  assert.equal(lerDificuldade('Resposta: DIFÍCIL.'), 'dificil');
});

test('ignora o raciocínio <think> do qwen3', () => {
  assert.equal(lerDificuldade('<think>parece difícil? não, é simples</think>\nFACIL'), 'facil');
});

test('resposta ambígua ou vazia não decide', () => {
  assert.equal(lerDificuldade(''), null);
  assert.equal(lerDificuldade('talvez'), null);
  assert.equal(lerDificuldade('FACIL ou DIFICIL, depende'), null);
});

test('o pedido leva título e descrição, cortando descrições enormes', () => {
  const p = pedidoDeClassificacao({ title: 'Resumo', description: 'x'.repeat(10000) });
  assert.match(p, /Resumo/);
  assert.ok(p.length < 3000);
});
