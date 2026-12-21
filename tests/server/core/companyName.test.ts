import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installerCompanyName } from '../../../server/core/store.ts';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'keita-name-'));

test('reads the name written by the installer (UTF-16 with BOM, accents)', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, 'company-name.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Café & Co', 'utf16le')]));
  assert.equal(installerCompanyName(d), 'Café & Co');
});

test('accepts UTF-8, strips line breaks and caps the length', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, 'company-name.txt'), 'My\r\nCompany ' + 'x'.repeat(60));
  const n = installerCompanyName(d)!;
  assert.ok(n.startsWith('My Company'));
  assert.equal(n.length, 40);
});

test('no file or empty: null', () => {
  const d = dir();
  assert.equal(installerCompanyName(d), null);
  fs.writeFileSync(path.join(d, 'company-name.txt'), '   ');
  assert.equal(installerCompanyName(d), null);
});
