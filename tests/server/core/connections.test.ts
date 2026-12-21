import test from 'node:test';
import assert from 'node:assert/strict';
import { mask, isValidKey, withEnvVar, openTerminal, downloadModel } from '../../../server/core/connections.ts';

test('mask shows only the start and the end', () => {
  assert.equal(mask(''), '');
  assert.equal(mask('AIzaSyABCDEFGHIJKLMNOPf3k2'), 'AIza…f3k2');
  assert.equal(mask('short'), '•••••');
});

test('isValidKey rejects line breaks, spaces and odd lengths', () => {
  assert.ok(isValidKey('AIzaSyABCDEFGHIJKLMNOPQRST_-12'));
  assert.ok(!isValidKey('AIzaSyABCDEFGHIJKLMNOP\nOTHER=1'));
  assert.ok(!isValidKey('with space with space with space'));
  assert.ok(!isValidKey('short'));
  assert.ok(!isValidKey(123));
});

test('withEnvVar replaces, appends and removes without touching the rest', () => {
  const env = 'PORT=1\nGEMINI_API_KEY=old\nOTHER=2\n';
  assert.equal(withEnvVar(env, 'GEMINI_API_KEY', 'new'), 'PORT=1\nOTHER=2\nGEMINI_API_KEY=new\n');
  assert.equal(withEnvVar('PORT=1', 'GEMINI_API_KEY', 'x'), 'PORT=1\nGEMINI_API_KEY=x\n');
  assert.equal(withEnvVar(env, 'GEMINI_API_KEY', ''), 'PORT=1\nOTHER=2\n');
  assert.equal(withEnvVar('', 'A', 'b'), '\nA=b\n'.slice(1));
});

test('terminal only opens for known subscriptions', async () => {
  await assert.rejects(openTerminal('powershell'), /Unknown/);
  await assert.rejects(openTerminal('toString'), /Unknown/);
});

test('Ollama download rejects suspicious model names', () => {
  assert.throws(() => downloadModel('../../etc'), /Invalid/);
  assert.throws(() => downloadModel('a b'), /Invalid/);
});
