import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDifficulty, classificationPrompt } from '../../../server/core/difficulty.ts';

test('understands EASY and HARD, plus the old FACIL and DIFICIL with or without accents and case', () => {
  assert.equal(readDifficulty('EASY'), 'facil');
  assert.equal(readDifficulty('Answer: hard.'), 'dificil');
  assert.equal(readDifficulty('FACIL'), 'facil');
  assert.equal(readDifficulty('fácil'), 'facil');
  assert.equal(readDifficulty('Resposta: DIFÍCIL.'), 'dificil');
});

test('ignores the qwen3 <think> reasoning', () => {
  assert.equal(readDifficulty('<think>looks hard? no, it is simple</think>\nEASY'), 'facil');
});

test('an ambiguous or empty answer decides nothing', () => {
  assert.equal(readDifficulty(''), null);
  assert.equal(readDifficulty('maybe'), null);
  assert.equal(readDifficulty('EASY or HARD, it depends'), null);
});

test('the prompt carries the title and description, cutting huge descriptions', () => {
  const p = classificationPrompt({ title: 'Summary', description: 'x'.repeat(10000) });
  assert.match(p, /Summary/);
  assert.ok(p.length < 3000);
});
