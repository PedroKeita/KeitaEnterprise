import test from 'node:test';
import assert from 'node:assert/strict';
import { usageWindows } from './claudeUsage.ts';

test('janelasDoUso pega 5 horas e semana em porcentagem', () => {
  const r = usageWindows({ five_hour: { utilization: 23, utilization_precise: 22.8, resets_at: '2026-12-13T02:30:00Z' }, seven_day: { utilization: 56, resets_at: null }, seven_day_opus: null });
  assert.deepEqual(r, { five_hour: { used_percentage: 22.8, resets_at: '2026-12-13T02:30:00Z' }, seven_day: { used_percentage: 56, resets_at: null } });
});

test('janelasDoUso: uso abaixo de 1% não vira 100x', () => {
  assert.equal(usageWindows({ five_hour: { utilization: 0.5 } })!.five_hour.used_percentage, 0.5);
});

test('janelasDoUso: resposta vazia ou estranha dá null', () => {
  assert.equal(usageWindows({}), null);
  assert.equal(usageWindows(null), null);
  assert.equal(usageWindows({ five_hour: { utilization: 'x' } }), null);
});
