import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Slots } from './slots.ts';

const tickCount = () => new Promise((r) => setImmediate(r));

test('deixa passar até o limite e segura o resto', async () => {
  const v = new Slots(() => 2);
  await v.acquire('claude');
  await v.acquire('claude');
  let third = false;
  v.acquire('claude').then(() => (third = true));
  await tickCount();
  assert.equal(third, false);
  assert.deepEqual(v.snapshot('claude'), { emUso: 2, esperando: 1 });
});

test('ao liberar, o primeiro da fila entra', async () => {
  const v = new Slots(() => 1);
  const release = await v.acquire('agy');
  const sequence: string[] = [];
  v.acquire('agy').then(() => sequence.push('b'));
  v.acquire('agy').then(() => sequence.push('c'));
  release();
  await tickCount();
  assert.deepEqual(sequence, ['b']);
  assert.deepEqual(v.snapshot('agy'), { emUso: 1, esperando: 1 });
});

test('liberar duas vezes não abre vaga extra', async () => {
  const v = new Slots(() => 1);
  const releaseSlot = await v.acquire('copilot');
  releaseSlot();
  releaseSlot();
  assert.deepEqual(v.snapshot('copilot'), { emUso: 0, esperando: 0 });
});

test('provedores são independentes e limite 0 significa sem limite', async () => {
  const v = new Slots((p) => (p === 'claude' ? 1 : 0));
  await v.acquire('claude');
  let ollama = 0;
  for (let i = 0; i < 5; i++) { await v.acquire('ollama'); ollama++; }
  assert.equal(ollama, 5);
  assert.deepEqual(v.snapshot('claude'), { emUso: 1, esperando: 0 });
});
