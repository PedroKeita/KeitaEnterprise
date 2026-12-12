import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addStep, progressSummary, MAX_STEPS } from './checkpoint.ts';

test('começa vazio e guarda cada passo com hora', () => {
  const c = addStep(undefined, 'ler_projeto', { caminho: 'src/a.ts' }, 'conteúdo');
  assert.equal(c.passos.length, 1);
  assert.equal(c.passos[0].ferramenta, 'ler_projeto');
  assert.ok(c.passos[0].em > 0);
});

test('não altera o checkpoint anterior', () => {
  const a = addStep(undefined, 'x', {}, 'r1');
  const b = addStep(a, 'y', {}, 'r2');
  assert.equal(a.passos.length, 1);
  assert.equal(b.passos.length, 2);
});

test('corta resultados e argumentos longos', () => {
  const c = addStep(undefined, 'ler', { conteudo: 'x'.repeat(5000) }, 'y'.repeat(5000));
  assert.ok(c.passos[0].resultado.length <= 600);
  assert.ok(c.passos[0].args.length <= 300);
});

test('guarda só os últimos passos', () => {
  let c;
  for (let i = 0; i < MAX_STEPS + 5; i++) c = addStep(c, `f${i}`, {}, 'ok');
  assert.equal(c.passos.length, MAX_STEPS);
  assert.equal(c.passos.at(-1).ferramenta, `f${MAX_STEPS + 4}`);
});

test('resumo vazio quando não há progresso', () => {
  assert.equal(progressSummary(undefined), '');
  assert.equal(progressSummary({ passos: [] }), '');
});

test('resumo lista os passos e avisa para não repetir', () => {
  let c = addStep(undefined, 'escrever_arquivo', { caminho: 'src/a.ts' }, 'Criado src/a.ts');
  c = addStep(c, 'delegar_tarefas', { tarefas: [{ titulo: 'Revisar' }] }, 'Delegado para Bruna');
  const r = progressSummary(c);
  assert.match(r, /escrever_arquivo/);
  assert.match(r, /Criado src\/a\.ts/);
  assert.match(r, /não repita/i);
});
