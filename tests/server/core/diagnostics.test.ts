import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub } from '../../../server/core/diagnostics.ts';

test('scrub removes API keys and tokens', () => {
  const out = scrub('GEMINI_API_KEY=AIzaSyA1234567890abcdefXYZ and sk-proj-abcdefghijklmnop1234 Bearer abc.def');
  assert.ok(!out.includes('AIzaSy'));
  assert.ok(!out.includes('sk-proj'));
  assert.ok(!out.includes('abc.def'));
});

test('scrub keeps ordinary text', () => {
  assert.equal(scrub('server running on port 5179'), 'server running on port 5179');
});
