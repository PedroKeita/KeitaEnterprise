import test from 'node:test';
import assert from 'node:assert/strict';
import { mascarar, chaveValida, comVariavel, abrirTerminal, baixarModelo } from './connections.ts';

test('mascarar mostra só o começo e o fim', () => {
  assert.equal(mascarar(''), '');
  assert.equal(mascarar('AIzaSyABCDEFGHIJKLMNOPf3k2'), 'AIza…f3k2');
  assert.equal(mascarar('curta'), '•••••');
});

test('chaveValida recusa quebra de linha, espaço e tamanho estranho', () => {
  assert.ok(chaveValida('AIzaSyABCDEFGHIJKLMNOPQRST_-12'));
  assert.ok(!chaveValida('AIzaSyABCDEFGHIJKLMNOP\nOUTRA=1'));
  assert.ok(!chaveValida('com espaco com espaco com espaco'));
  assert.ok(!chaveValida('curta'));
  assert.ok(!chaveValida(123));
});

test('comVariavel troca, acrescenta e remove sem mexer no resto', () => {
  const env = 'PORT=1\nGEMINI_API_KEY=velha\nOUTRA=2\n';
  assert.equal(comVariavel(env, 'GEMINI_API_KEY', 'nova'), 'PORT=1\nOUTRA=2\nGEMINI_API_KEY=nova\n');
  assert.equal(comVariavel('PORT=1', 'GEMINI_API_KEY', 'x'), 'PORT=1\nGEMINI_API_KEY=x\n');
  assert.equal(comVariavel(env, 'GEMINI_API_KEY', ''), 'PORT=1\nOUTRA=2\n');
  assert.equal(comVariavel('', 'A', 'b'), '\nA=b\n'.slice(1));
});

test('terminal só abre para assinaturas conhecidas', async () => {
  await assert.rejects(abrirTerminal('powershell'), /desconhecido/);
  await assert.rejects(abrirTerminal('toString'), /desconhecido/);
});

test('download do Ollama recusa nome de modelo suspeito', () => {
  assert.throws(() => baixarModelo('../../etc'), /inválido/);
  assert.throws(() => baixarModelo('a b'), /inválido/);
});
