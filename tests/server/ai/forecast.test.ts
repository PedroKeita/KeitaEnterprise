import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastEnd } from '../../../server/ai/forecast.ts';

const H = 3600000, now = 1_800_000_000_000;

test('50% in 2 h: at the same pace it runs out in 2 more h', () => {
  assert.equal(forecastEnd({ pct: 50, inicio: now - 2 * H, volta: now + 3 * H, agora: now }), now + 2 * H);
});

test('if the window renews before running out, there is no warning', () => {
  assert.equal(forecastEnd({ pct: 20, inicio: now - 4 * H, volta: now + 1 * H, agora: now }), null);
});

test('without enough data or already full, no forecast', () => {
  assert.equal(forecastEnd({ pct: null, inicio: now - H, volta: null, agora: now }), null);
  assert.equal(forecastEnd({ pct: 1, inicio: now - H, volta: null, agora: now }), null);
  assert.equal(forecastEnd({ pct: 40, inicio: now - 60000, volta: null, agora: now }), null);
  assert.equal(forecastEnd({ pct: 100, inicio: now - H, volta: null, agora: now }), null);
});
