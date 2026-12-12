import { test } from 'node:test';
import assert from 'node:assert/strict';
import { podar, MANTER_RESULTADOS, CORTE } from './common.ts';

const resultado = (n: number) => `[RESULTADO DE ler_projeto]\n${'linha de código\n'.repeat(Math.ceil((CORTE + 100) / 16))}fim ${n}`;

test('resume os resultados antigos e mantém os últimos inteiros', async () => {
  const t = Array.from({ length: MANTER_RESULTADOS + 2 }, (_, i) => resultado(i));
  await podar(t, async () => 'resumo curto');
  assert.match(t[0], /^\[RESULTADO DE ler_projeto\]\n\(resumo do resultado antigo/);
  assert.match(t[0], /resumo curto/);
  assert.match(t[1], /resumo curto/);
  assert.equal(t.at(-1), resultado(MANTER_RESULTADOS + 1));
});

test('sem IA local (ou se ela falhar) corta o texto como antes', async () => {
  const t = Array.from({ length: MANTER_RESULTADOS + 2 }, (_, i) => resultado(i));
  await podar(t, async () => { throw new Error('ollama desligado'); });
  assert.match(t[0], /resultado antigo cortado/);
  await podar(t, async () => null);
  assert.match(t[1], /resultado antigo cortado/);
});

test('não resume de novo o que já foi resumido nem textos curtos', async () => {
  let chamadas = 0;
  const t = ['[RESULTADO DE x]\ncurto', ...Array.from({ length: MANTER_RESULTADOS + 1 }, (_, i) => resultado(i))];
  await podar(t, async () => { chamadas++; return 'r'; });
  await podar(t, async () => { chamadas++; return 'r'; });
  assert.equal(chamadas, 1);
  assert.equal(t[0], '[RESULTADO DE x]\ncurto');
});
