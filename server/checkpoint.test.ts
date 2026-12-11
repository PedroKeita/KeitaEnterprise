import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionarPasso, resumoDoProgresso, MAX_PASSOS } from './checkpoint.ts';

test('começa vazio e guarda cada passo com hora', () => {
  const c = adicionarPasso(undefined, 'ler_projeto', { caminho: 'src/a.ts' }, 'conteúdo');
  assert.equal(c.passos.length, 1);
  assert.equal(c.passos[0].ferramenta, 'ler_projeto');
  assert.ok(c.passos[0].em > 0);
});

test('não altera o checkpoint anterior', () => {
  const a = adicionarPasso(undefined, 'x', {}, 'r1');
  const b = adicionarPasso(a, 'y', {}, 'r2');
  assert.equal(a.passos.length, 1);
  assert.equal(b.passos.length, 2);
});

test('corta resultados e argumentos longos', () => {
  const c = adicionarPasso(undefined, 'ler', { conteudo: 'x'.repeat(5000) }, 'y'.repeat(5000));
  assert.ok(c.passos[0].resultado.length <= 600);
  assert.ok(c.passos[0].args.length <= 300);
});

test('guarda só os últimos passos', () => {
  let c;
  for (let i = 0; i < MAX_PASSOS + 5; i++) c = adicionarPasso(c, `f${i}`, {}, 'ok');
  assert.equal(c.passos.length, MAX_PASSOS);
  assert.equal(c.passos.at(-1).ferramenta, `f${MAX_PASSOS + 4}`);
});

test('resumo vazio quando não há progresso', () => {
  assert.equal(resumoDoProgresso(undefined), '');
  assert.equal(resumoDoProgresso({ passos: [] }), '');
});

test('resumo lista os passos e avisa para não repetir', () => {
  let c = adicionarPasso(undefined, 'escrever_arquivo', { caminho: 'src/a.ts' }, 'Criado src/a.ts');
  c = adicionarPasso(c, 'delegar_tarefas', { tarefas: [{ titulo: 'Revisar' }] }, 'Delegado para Bruna');
  const r = resumoDoProgresso(c);
  assert.match(r, /escrever_arquivo/);
  assert.match(r, /Criado src\/a\.ts/);
  assert.match(r, /não repita/i);
});
