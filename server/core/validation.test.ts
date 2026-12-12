// Testes das validações e da proteção da API. Rodar com: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validModel, isValidName, isValidColor, escapeRegex, localGuard, seconds, isValidText } from './validation.ts';

test('modeloValido aceita specs simples e recusa injeção', () => {
  assert.equal(validModel(''), '');
  assert.equal(validModel(' claude:sonnet '), 'claude:sonnet');
  assert.equal(validModel('ollama:qwen3:8b'), 'ollama:qwen3:8b');
  for (const bad of ['claude:x" & calc', 'rm -rf', 'claude:', 'nada:x', 'gemini:a b']) assert.throws(() => validModel(bad), /Cérebro inválido/);
});

test('nomeValido, corValida, segundos e textoValido', () => {
  assert.equal(isValidName('  Ana ', 'ao funcionário'), 'Ana');
  assert.throws(() => isValidName('', 'ao funcionário'));
  assert.throws(() => isValidName(123, 'ao funcionário'));
  assert.throws(() => isValidName('x'.repeat(61), 'à sala'));
  assert.equal(isValidName('x'.repeat(100), 'ao cargo', 120).length, 100);
  assert.equal(isValidColor('#ABCDEF'), '#abcdef');
  assert.throws(() => isValidColor('red'));
  assert.equal(seconds(-5), 0);
  assert.equal(seconds(9999), 600);
  assert.equal(isValidText(null), '');
  assert.equal(isValidText('abc', 2), 'ab');
});

test('escaparRegex deixa nomes com símbolos seguros', () => {
  assert.ok(new RegExp(`\\b${escapeRegex('C++')}`).test('fala C++ Bot'));
  assert.doesNotThrow(() => new RegExp(escapeRegex('(a[b')));
});

function invoke(mw, { method = 'POST', headers = {} }) {
  let status = 200;
  let passed = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  mw({ method, headers }, res, () => { passed = true; });
  return passed ? 'ok' : status;
}

test('guardaLocal: só a tela do próprio app muda o estado', () => {
  const mw = localGuard(5173);
  const okHeaders = { host: 'localhost:5173', origin: 'http://localhost:5173', 'x-keita': '1' };
  assert.equal(invoke(mw, { headers: okHeaders }), 'ok');
  assert.equal(invoke(mw, { method: 'GET', headers: { host: '127.0.0.1:5173' } }), 'ok');
  // DNS rebinding: Host de outro domínio
  assert.equal(invoke(mw, { method: 'GET', headers: { host: 'evil.com:5173' } }), 403);
  // site externo (form ou fetch no-cors)
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'https://evil.com' } }), 403);
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'null' } }), 403);
  assert.equal(invoke(mw, { headers: { host: 'localhost:5173', referer: 'https://evil.com/x', 'x-keita': '1' } }), 403);
  // sem o cabeçalho do app
  assert.equal(invoke(mw, { headers: { host: 'localhost:5173', origin: 'http://localhost:5173' } }), 403);
  // outra porta
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'http://localhost:3000' } }), 403);
});
