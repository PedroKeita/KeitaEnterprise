import test from 'node:test';
import assert from 'node:assert/strict';
import { mask, isValidKey, withEnvVar, openTerminal, downloadModel } from './connections.ts';

test('mascarar mostra só o começo e o fim', () => {
  assert.equal(mask(''), '');
  assert.equal(mask('AIzaSyABCDEFGHIJKLMNOPf3k2'), 'AIza…f3k2');
  assert.equal(mask('curta'), '•••••');
});

test('chaveValida recusa quebra de linha, espaço e tamanho estranho', () => {
  assert.ok(isValidKey('AIzaSyABCDEFGHIJKLMNOPQRST_-12'));
  assert.ok(!isValidKey('AIzaSyABCDEFGHIJKLMNOP\nOUTRA=1'));
  assert.ok(!isValidKey('com espaco com espaco com espaco'));
  assert.ok(!isValidKey('curta'));
  assert.ok(!isValidKey(123));
});

test('comVariavel troca, acrescenta e remove sem mexer no resto', () => {
  const env = 'PORT=1\nGEMINI_API_KEY=velha\nOUTRA=2\n';
  assert.equal(withEnvVar(env, 'GEMINI_API_KEY', 'nova'), 'PORT=1\nOUTRA=2\nGEMINI_API_KEY=nova\n');
  assert.equal(withEnvVar('PORT=1', 'GEMINI_API_KEY', 'x'), 'PORT=1\nGEMINI_API_KEY=x\n');
  assert.equal(withEnvVar(env, 'GEMINI_API_KEY', ''), 'PORT=1\nOUTRA=2\n');
  assert.equal(withEnvVar('', 'A', 'b'), '\nA=b\n'.slice(1));
});

test('terminal só abre para assinaturas conhecidas', async () => {
  await assert.rejects(openTerminal('powershell'), /desconhecido/);
  await assert.rejects(openTerminal('toString'), /desconhecido/);
});

test('download do Ollama recusa nome de modelo suspeito', () => {
  assert.throws(() => downloadModel('../../etc'), /inválido/);
  assert.throws(() => downloadModel('a b'), /inválido/);
});
