import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryByAi, timelineHtml } from './timeline.ts';

const log = [
  { at: 1, text: 'Pensando com claude:sonnet', tipo: 'ia', ia: 'claude:sonnet' },
  { at: 2, text: 'claude:sonnet respondeu em 40 s', tipo: 'ia', ia: 'claude:sonnet', ms: 40000 },
  { at: 3, text: 'Claude sem cota: trocando para agy:x', tipo: 'troca', ia: 'agy:x' },
  { at: 4, text: 'agy:x respondeu em 10 s', tipo: 'ia', ia: 'agy:x', ms: 10000 },
  { at: 5, text: 'claude:sonnet respondeu em 20 s', tipo: 'ia', ia: 'claude:sonnet', ms: 20000 },
  { at: 6, text: 'Tarefa concluída' },
];

test('soma respostas e tempo por IA, a que mais trabalhou primeiro', () => {
  assert.deepEqual(summaryByAi(log), [
    { ia: 'claude:sonnet', respostas: 2, ms: 60000 },
    { ia: 'agy:x', respostas: 1, ms: 10000 },
  ]);
});

test('registros antigos sem tipo continuam aparecendo', () => {
  const html = timelineHtml(log);
  assert.match(html, /Tarefa concluída/);
  assert.match(html, /tl-troca/);
  assert.match(html, /1 min 0 s/);
});

test('escapa o texto do registro', () => {
  assert.doesNotMatch(timelineHtml([{ at: 1, text: '<img src=x>' }]), /<img/);
});
