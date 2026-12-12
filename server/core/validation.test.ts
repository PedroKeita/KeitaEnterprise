// Testes das validações e da proteção da API. Rodar com: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeloValido, nomeValido, corValida, escaparRegex, guardaLocal, segundos, textoValido } from './validation.ts';

test('modeloValido aceita specs simples e recusa injeção', () => {
  assert.equal(modeloValido(''), '');
  assert.equal(modeloValido(' claude:sonnet '), 'claude:sonnet');
  assert.equal(modeloValido('ollama:qwen3:8b'), 'ollama:qwen3:8b');
  for (const ruim of ['claude:x" & calc', 'rm -rf', 'claude:', 'nada:x', 'gemini:a b']) assert.throws(() => modeloValido(ruim), /Cérebro inválido/);
});

test('nomeValido, corValida, segundos e textoValido', () => {
  assert.equal(nomeValido('  Ana ', 'ao funcionário'), 'Ana');
  assert.throws(() => nomeValido('', 'ao funcionário'));
  assert.throws(() => nomeValido(123, 'ao funcionário'));
  assert.throws(() => nomeValido('x'.repeat(61), 'à sala'));
  assert.equal(nomeValido('x'.repeat(100), 'ao cargo', 120).length, 100);
  assert.equal(corValida('#ABCDEF'), '#abcdef');
  assert.throws(() => corValida('red'));
  assert.equal(segundos(-5), 0);
  assert.equal(segundos(9999), 600);
  assert.equal(textoValido(null), '');
  assert.equal(textoValido('abc', 2), 'ab');
});

test('escaparRegex deixa nomes com símbolos seguros', () => {
  assert.ok(new RegExp(`\\b${escaparRegex('C++')}`).test('fala C++ Bot'));
  assert.doesNotThrow(() => new RegExp(escaparRegex('(a[b')));
});

function chamar(mw, { method = 'POST', headers = {} }) {
  let status = 200;
  let passou = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  mw({ method, headers }, res, () => { passou = true; });
  return passou ? 'ok' : status;
}

test('guardaLocal: só a tela do próprio app muda o estado', () => {
  const mw = guardaLocal(5173);
  const okHeaders = { host: 'localhost:5173', origin: 'http://localhost:5173', 'x-keita': '1' };
  assert.equal(chamar(mw, { headers: okHeaders }), 'ok');
  assert.equal(chamar(mw, { method: 'GET', headers: { host: '127.0.0.1:5173' } }), 'ok');
  // DNS rebinding: Host de outro domínio
  assert.equal(chamar(mw, { method: 'GET', headers: { host: 'evil.com:5173' } }), 403);
  // site externo (form ou fetch no-cors)
  assert.equal(chamar(mw, { headers: { ...okHeaders, origin: 'https://evil.com' } }), 403);
  assert.equal(chamar(mw, { headers: { ...okHeaders, origin: 'null' } }), 403);
  assert.equal(chamar(mw, { headers: { host: 'localhost:5173', referer: 'https://evil.com/x', 'x-keita': '1' } }), 403);
  // sem o cabeçalho do app
  assert.equal(chamar(mw, { headers: { host: 'localhost:5173', origin: 'http://localhost:5173' } }), 403);
  // outra porta
  assert.equal(chamar(mw, { headers: { ...okHeaders, origin: 'http://localhost:3000' } }), 403);
});
