import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-sec-'));
const { seal, unseal, isSealed } = await import('../../../server/core/secrets.ts');

test('a sealed secret is not readable in the file and opens back (non-Windows: AES with a local key)', () => {
  const s = seal('ghp_secret123', 'linux');
  assert.ok(isSealed(s));
  assert.ok(!s.includes('ghp_secret123'));
  assert.equal(unseal(s), 'ghp_secret123');
  assert.notEqual(seal('ghp_secret123', 'linux'), s, 'a fresh IV each time');
});

test('placeholders and old plain values pass through; a tampered value opens as empty', () => {
  assert.equal(seal(''), '');
  assert.equal(seal('Bearer '), 'Bearer ');
  assert.equal(unseal('plain-old-token'), 'plain-old-token');
  const s = seal('abc', 'linux');
  const tampered = s.slice(0, -4) + (s.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.equal(unseal(tampered), '');
});
