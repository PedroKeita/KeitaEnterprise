// Tests for validation and API protection. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validModel, isValidName, isValidColor, escapeRegex, localGuard, seconds, isValidText } from '../../../server/core/validation.ts';

test('validModel accepts simple specs and rejects injection', () => {
  assert.equal(validModel(''), '');
  assert.equal(validModel(' claude:sonnet '), 'claude:sonnet');
  assert.equal(validModel('ollama:qwen3:8b'), 'ollama:qwen3:8b');
  for (const bad of ['claude:x" & calc', 'rm -rf', 'claude:', 'nada:x', 'gemini:a b']) assert.throws(() => validModel(bad), /Invalid brain/);
});

test('isValidName, isValidColor, seconds and isValidText', () => {
  assert.equal(isValidName('  Ana ', 'the employee'), 'Ana');
  assert.throws(() => isValidName('', 'the employee'));
  assert.throws(() => isValidName(123, 'the employee'));
  assert.throws(() => isValidName('x'.repeat(61), 'the room'));
  assert.equal(isValidName('x'.repeat(100), 'the role', 120).length, 100);
  assert.equal(isValidColor('#ABCDEF'), '#abcdef');
  assert.throws(() => isValidColor('red'));
  assert.equal(seconds(-5), 0);
  assert.equal(seconds(9999), 600);
  assert.equal(isValidText(null), '');
  assert.equal(isValidText('abc', 2), 'ab');
});

test('escapeRegex makes names with symbols safe', () => {
  assert.ok(new RegExp(`\\b${escapeRegex('C++')}`).test('talk C++ Bot'));
  assert.doesNotThrow(() => new RegExp(escapeRegex('(a[b')));
});

function invoke(mw, { method = 'POST', headers = {} }) {
  let status = 200;
  let passed = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  mw({ method, headers }, res, () => { passed = true; });
  return passed ? 'ok' : status;
}

test('localGuard: only the app own screen can change state', () => {
  const mw = localGuard(5173);
  const okHeaders = { host: 'localhost:5173', origin: 'http://localhost:5173', 'x-keita': '1' };
  assert.equal(invoke(mw, { headers: okHeaders }), 'ok');
  assert.equal(invoke(mw, { method: 'GET', headers: { host: '127.0.0.1:5173' } }), 'ok');
  // DNS rebinding: Host from another domain
  assert.equal(invoke(mw, { method: 'GET', headers: { host: 'evil.com:5173' } }), 403);
  // external site (form or no-cors fetch)
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'https://evil.com' } }), 403);
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'null' } }), 403);
  assert.equal(invoke(mw, { headers: { host: 'localhost:5173', referer: 'https://evil.com/x', 'x-keita': '1' } }), 403);
  // without the app header
  assert.equal(invoke(mw, { headers: { host: 'localhost:5173', origin: 'http://localhost:5173' } }), 403);
  // another port
  assert.equal(invoke(mw, { headers: { ...okHeaders, origin: 'http://localhost:3000' } }), 403);
});
