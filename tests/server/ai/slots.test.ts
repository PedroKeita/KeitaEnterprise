import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Slots } from '../../../server/ai/slots.ts';

const tickCount = () => new Promise((r) => setImmediate(r));

test('lets through up to the limit and holds the rest', async () => {
  const v = new Slots(() => 2);
  await v.acquire('claude');
  await v.acquire('claude');
  let third = false;
  v.acquire('claude').then(() => (third = true));
  await tickCount();
  assert.equal(third, false);
  assert.deepEqual(v.snapshot('claude'), { emUso: 2, esperando: 1 });
});

test('on release, the first in the queue gets in', async () => {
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

test('releasing twice does not open an extra slot', async () => {
  const v = new Slots(() => 1);
  const releaseSlot = await v.acquire('copilot');
  releaseSlot();
  releaseSlot();
  assert.deepEqual(v.snapshot('copilot'), { emUso: 0, esperando: 0 });
});

test('providers are independent and limit 0 means no limit', async () => {
  const v = new Slots((p) => (p === 'claude' ? 1 : 0));
  await v.acquire('claude');
  let ollama = 0;
  for (let i = 0; i < 5; i++) { await v.acquire('ollama'); ollama++; }
  assert.equal(ollama, 5);
  assert.deepEqual(v.snapshot('claude'), { emUso: 1, esperando: 0 });
});
