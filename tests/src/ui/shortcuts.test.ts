import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchShortcut } from '../../../src/ui/shortcuts.ts';

test('Alt+N opens a new task even while typing', () => {
  assert.equal(matchShortcut({ key: 'n', altKey: true }, true, true)?.id, 'new-task');
});
test('"?" only works outside text fields and with single keys on', () => {
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, false, true)?.id, 'show-shortcuts');
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, true, true), null);
  assert.equal(matchShortcut({ key: '?', shiftKey: true }, false, false), null);
});
test('AltGr (Ctrl+Alt) and bare letters trigger nothing', () => {
  assert.equal(matchShortcut({ key: 'n', altKey: true, ctrlKey: true }, false, true), null);
  assert.equal(matchShortcut({ key: 'n' }, false, true), null);
});
test('F6 and Shift+F6 go in opposite directions; Alt+3 goes to the Panel', () => {
  assert.equal(matchShortcut({ key: 'F6' }, true, true)?.id, 'next-region');
  assert.equal(matchShortcut({ key: 'F6', shiftKey: true }, true, true)?.id, 'prev-region');
  assert.equal(matchShortcut({ key: '3', altKey: true }, false, true)?.id, 'view-panel');
});
