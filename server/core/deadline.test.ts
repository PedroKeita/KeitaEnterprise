import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerPrazo, modoComPrazo } from './validation.ts';

const DIA = 86400000;

test('data sem hora vale até o fim do dia local (não um dia antes por fuso)', () => {
  const d = new Date(lerPrazo('2026-12-20'));
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 20);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 59);
});

test('data com hora é respeitada; vazio ou lixo dá NaN', () => {
  assert.equal(new Date(lerPrazo('2026-12-20T10:30')).getHours(), 10);
  assert.ok(Number.isNaN(lerPrazo('')));
  assert.ok(Number.isNaN(lerPrazo('amanhã')));
  assert.ok(Number.isNaN(lerPrazo(undefined)));
});

test('normal com prazo de 2 dias ou mais vira prazo (IA local)', () => {
  const agora = Date.now();
  assert.equal(modoComPrazo('normal', agora + 2 * DIA, agora), 'prazo');
  assert.equal(modoComPrazo('normal', agora + 2 * DIA - 1, agora), 'normal');
});

test('urgente e sem prazo não mudam', () => {
  const agora = Date.now();
  assert.equal(modoComPrazo('urgente', agora + 10 * DIA, agora), 'urgente');
  assert.equal(modoComPrazo('normal', NaN, agora), 'normal');
});
