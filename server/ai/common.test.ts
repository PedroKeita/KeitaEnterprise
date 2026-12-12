import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prune, KEEP_RESULTS, TRIM_AT } from './common.ts';

const outcome = (n: number) => `[RESULTADO DE ler_projeto]\n${'linha de código\n'.repeat(Math.ceil((TRIM_AT + 100) / 16))}fim ${n}`;

test('resume os resultados antigos e mantém os últimos inteiros', async () => {
  const t = Array.from({ length: KEEP_RESULTS + 2 }, (_, i) => outcome(i));
  await prune(t, async () => 'resumo curto');
  assert.match(t[0], /^\[RESULTADO DE ler_projeto\]\n\(resumo do resultado antigo/);
  assert.match(t[0], /resumo curto/);
  assert.match(t[1], /resumo curto/);
  assert.equal(t.at(-1), outcome(KEEP_RESULTS + 1));
});

test('sem IA local (ou se ela falhar) corta o texto como antes', async () => {
  const t = Array.from({ length: KEEP_RESULTS + 2 }, (_, i) => outcome(i));
  await prune(t, async () => { throw new Error('ollama desligado'); });
  assert.match(t[0], /resultado antigo cortado/);
  await prune(t, async () => null);
  assert.match(t[1], /resultado antigo cortado/);
});

test('não resume de novo o que já foi resumido nem textos curtos', async () => {
  let callCount = 0;
  const t = ['[RESULTADO DE x]\ncurto', ...Array.from({ length: KEEP_RESULTS + 1 }, (_, i) => outcome(i))];
  await prune(t, async () => { callCount++; return 'r'; });
  await prune(t, async () => { callCount++; return 'r'; });
  assert.equal(callCount, 1);
  assert.equal(t[0], '[RESULTADO DE x]\ncurto');
});
