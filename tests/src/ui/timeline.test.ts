import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryByAi, timelineHtml } from '../../../src/ui/timeline.ts';

const log = [
  { at: 1, text: 'Thinking with claude:sonnet', tipo: 'ia', ia: 'claude:sonnet' },
  { at: 2, text: 'claude:sonnet answered in 40 s', tipo: 'ia', ia: 'claude:sonnet', ms: 40000 },
  { at: 3, text: 'Claude out of quota: switching to agy:x', tipo: 'troca', ia: 'agy:x' },
  { at: 4, text: 'agy:x answered in 10 s', tipo: 'ia', ia: 'agy:x', ms: 10000 },
  { at: 5, text: 'claude:sonnet answered in 20 s', tipo: 'ia', ia: 'claude:sonnet', ms: 20000 },
  { at: 6, text: 'Task done' },
];

test('adds answers and time per AI, the busiest first', () => {
  assert.deepEqual(summaryByAi(log), [
    { ia: 'claude:sonnet', answers: 2, ms: 60000 },
    { ia: 'agy:x', answers: 1, ms: 10000 },
  ]);
});

test('old entries without a type still show', () => {
  const html = timelineHtml(log);
  assert.match(html, /Task done/);
  assert.match(html, /tl-troca/);
  assert.match(html, /1 min 0 s/);
});

test('escapes the entry text', () => {
  assert.doesNotMatch(timelineHtml([{ at: 1, text: '<img src=x>' }]), /<img/);
});
