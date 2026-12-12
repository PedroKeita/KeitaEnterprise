import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDifficulty, classificationPrompt } from './difficulty.ts';

test('entende FACIL e DIFICIL, com ou sem acento e caixa', () => {
  assert.equal(readDifficulty('FACIL'), 'facil');
  assert.equal(readDifficulty('fácil'), 'facil');
  assert.equal(readDifficulty('Resposta: DIFÍCIL.'), 'dificil');
});

test('ignora o raciocínio <think> do qwen3', () => {
  assert.equal(readDifficulty('<think>parece difícil? não, é simples</think>\nFACIL'), 'facil');
});

test('resposta ambígua ou vazia não decide', () => {
  assert.equal(readDifficulty(''), null);
  assert.equal(readDifficulty('talvez'), null);
  assert.equal(readDifficulty('FACIL ou DIFICIL, depende'), null);
});

test('o pedido leva título e descrição, cortando descrições enormes', () => {
  const p = classificationPrompt({ title: 'Resumo', description: 'x'.repeat(10000) });
  assert.match(p, /Resumo/);
  assert.ok(p.length < 3000);
});
