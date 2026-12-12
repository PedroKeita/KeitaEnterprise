import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installerCompanyName } from './store.ts';

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'keita-nome-'));

test('lê o nome gravado pelo instalador (UTF-16 com BOM, acentos)', () => {
  const d = pasta();
  fs.writeFileSync(path.join(d, 'company-name.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Ação & Cia', 'utf16le')]));
  assert.equal(installerCompanyName(d), 'Ação & Cia');
});

test('aceita UTF-8, corta quebras de linha e limita o tamanho', () => {
  const d = pasta();
  fs.writeFileSync(path.join(d, 'company-name.txt'), 'Minha\r\nEmpresa ' + 'x'.repeat(60));
  const n = installerCompanyName(d)!;
  assert.ok(n.startsWith('Minha Empresa'));
  assert.equal(n.length, 40);
});

test('sem arquivo ou vazio: null', () => {
  const d = pasta();
  assert.equal(installerCompanyName(d), null);
  fs.writeFileSync(path.join(d, 'company-name.txt'), '   ');
  assert.equal(installerCompanyName(d), null);
});
