import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateResponse } from '../../../server/core/response.ts';

test('a normal answer is accepted', () => {
  const r = evaluateResponse('I did the requested survey. I found three hosting options, with the pros and cons of each below.');
  assert.equal(r.ok, true);
});

test('an empty or whitespace-only answer is suspicious', () => {
  assert.equal(evaluateResponse('').ok, false);
  assert.equal(evaluateResponse('   \n ').ok, false);
  assert.equal(evaluateResponse(undefined).ok, false);
});

test('a too-short answer is suspicious', () => {
  const r = evaluateResponse('ok');
  assert.equal(r.ok, false);
  assert.match(r.motivo, /too short/);
});

test('the step limit is suspicious', () => {
  const r = evaluateResponse('I stopped here because I hit the step limit for this task.');
  assert.equal(r.ok, false);
  assert.match(r.motivo, /step limit/);
});

test('error and quota messages disguised as answers are suspicious', () => {
  for (const t of [
    'Error: failed to connect',
    'You have hit your usage limit. Resets in 3h.',
    'Rate limit exceeded, try again later',
    'Desculpe, não consegui concluir a tarefa.',
    "I'm sorry, but I can't help with that request right now.",
  ]) assert.equal(evaluateResponse(t).ok, false, t);
});

test('a long answer that only mentions an error in the middle is still accepted', () => {
  const t = 'I reviewed the payments module. ' + 'Relevant technical detail. '.repeat(10) + 'One of the tests showed "Error: timeout", which I fixed by raising the timeout.';
  assert.equal(evaluateResponse(t).ok, true);
});
