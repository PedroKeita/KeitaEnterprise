import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previsaoDeFim } from './forecast.ts';

const H = 3600000, agora = 1_800_000_000_000;

test('50% em 2 h: no mesmo ritmo acaba em mais 2 h', () => {
  assert.equal(previsaoDeFim({ pct: 50, inicio: agora - 2 * H, volta: agora + 3 * H, agora }), agora + 2 * H);
});

test('se a janela renova antes de acabar, não há aviso', () => {
  assert.equal(previsaoDeFim({ pct: 20, inicio: agora - 4 * H, volta: agora + 1 * H, agora }), null);
});

test('sem dado suficiente ou já cheia, não prevê', () => {
  assert.equal(previsaoDeFim({ pct: null, inicio: agora - H, volta: null, agora }), null);
  assert.equal(previsaoDeFim({ pct: 1, inicio: agora - H, volta: null, agora }), null);
  assert.equal(previsaoDeFim({ pct: 40, inicio: agora - 60000, volta: null, agora }), null);
  assert.equal(previsaoDeFim({ pct: 100, inicio: agora - H, volta: null, agora }), null);
});
