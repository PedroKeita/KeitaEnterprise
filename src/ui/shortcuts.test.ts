import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchShortcut } from './shortcuts.ts';

test('Alt+N abre nova tarefa mesmo digitando', () => {
  assert.equal(matchShortcut({ key: 'n', altKey: true }, true, true)?.id, 'new-task');
});
test('"?" só vale fora de campo de texto e com teclas únicas ligadas', () => {
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, false, true)?.id, 'show-shortcuts');
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, true, true), null);
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, false, false), null);
});
test('AltGr (Ctrl+Alt) e letras soltas não disparam nada', () => {
  assert.equal(matchShortcut({ key: 'n', altKey: true, ctrlKey: true }, false, true), null);
  assert.equal(matchShortcut({ key: 'n' }, false, true), null);
});
test('F6 e Shift+F6 andam em sentidos opostos; Alt+3 vai ao Painel', () => {
  assert.equal(matchShortcut({ key: 'F6' }, true, true)?.id, 'next-region');
  assert.equal(matchShortcut({ key: 'F6', shiftKey: true }, true, true)?.id, 'prev-region');
  assert.equal(matchShortcut({ key: '3', altKey: true }, false, true)?.id, 'view-panel');
});
