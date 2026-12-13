import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub } from './diagnostics.ts';

test('scrub remove chaves de API e tokens', () => {
  const out = scrub('GEMINI_API_KEY=AIzaSyA1234567890abcdefXYZ e sk-proj-abcdefghijklmnop1234 Bearer abc.def');
  assert.ok(!out.includes('AIzaSy'));
  assert.ok(!out.includes('sk-proj'));
  assert.ok(!out.includes('abc.def'));
});

test('scrub mantém texto comum', () => {
  assert.equal(scrub('servidor rodando na porta 5179'), 'servidor rodando na porta 5179');
});
