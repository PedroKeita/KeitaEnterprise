import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vagas } from './slots.ts';

const tique = () => new Promise((r) => setImmediate(r));

test('deixa passar até o limite e segura o resto', async () => {
  const v = new Vagas(() => 2);
  await v.ocupar('claude');
  await v.ocupar('claude');
  let terceiro = false;
  v.ocupar('claude').then(() => (terceiro = true));
  await tique();
  assert.equal(terceiro, false);
  assert.deepEqual(v.situacao('claude'), { emUso: 2, esperando: 1 });
});

test('ao liberar, o primeiro da fila entra', async () => {
  const v = new Vagas(() => 1);
  const soltar = await v.ocupar('agy');
  const ordem: string[] = [];
  v.ocupar('agy').then(() => ordem.push('b'));
  v.ocupar('agy').then(() => ordem.push('c'));
  soltar();
  await tique();
  assert.deepEqual(ordem, ['b']);
  assert.deepEqual(v.situacao('agy'), { emUso: 1, esperando: 1 });
});

test('liberar duas vezes não abre vaga extra', async () => {
  const v = new Vagas(() => 1);
  const soltar = await v.ocupar('copilot');
  soltar();
  soltar();
  assert.deepEqual(v.situacao('copilot'), { emUso: 0, esperando: 0 });
});

test('provedores são independentes e limite 0 significa sem limite', async () => {
  const v = new Vagas((p) => (p === 'claude' ? 1 : 0));
  await v.ocupar('claude');
  let ollama = 0;
  for (let i = 0; i < 5; i++) { await v.ocupar('ollama'); ollama++; }
  assert.equal(ollama, 5);
  assert.deepEqual(v.situacao('claude'), { emUso: 1, esperando: 0 });
});
