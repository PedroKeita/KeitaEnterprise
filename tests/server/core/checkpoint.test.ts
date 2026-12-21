import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addStep, progressSummary, MAX_STEPS } from '../../../server/core/checkpoint.ts';

test('starts empty and stores each step with a timestamp', () => {
  const c = addStep(undefined, 'ler_projeto', { caminho: 'src/a.ts' }, 'content');
  assert.equal(c.passos.length, 1);
  assert.equal(c.passos[0].ferramenta, 'ler_projeto');
  assert.ok(c.passos[0].em > 0);
});

test('does not change the previous checkpoint', () => {
  const a = addStep(undefined, 'x', {}, 'r1');
  const b = addStep(a, 'y', {}, 'r2');
  assert.equal(a.passos.length, 1);
  assert.equal(b.passos.length, 2);
});

test('trims long results and arguments', () => {
  const c = addStep(undefined, 'ler', { conteudo: 'x'.repeat(5000) }, 'y'.repeat(5000));
  assert.ok(c.passos[0].resultado.length <= 600);
  assert.ok(c.passos[0].args.length <= 300);
});

test('keeps only the latest steps', () => {
  let c;
  for (let i = 0; i < MAX_STEPS + 5; i++) c = addStep(c, `f${i}`, {}, 'ok');
  assert.equal(c.passos.length, MAX_STEPS);
  assert.equal(c.passos.at(-1).ferramenta, `f${MAX_STEPS + 4}`);
});

test('empty summary when there is no progress', () => {
  assert.equal(progressSummary(undefined), '');
  assert.equal(progressSummary({ passos: [] }), '');
});

test('summary lists the steps and warns not to repeat them', () => {
  let c = addStep(undefined, 'escrever_arquivo', { caminho: 'src/a.ts' }, 'Created src/a.ts');
  c = addStep(c, 'delegar_tarefas', { tarefas: [{ titulo: 'Review' }] }, 'Delegated to Bruna');
  const r = progressSummary(c);
  assert.match(r, /escrever_arquivo/);
  assert.match(r, /Created src\/a\.ts/);
  assert.match(r, /do not repeat/i);
});
