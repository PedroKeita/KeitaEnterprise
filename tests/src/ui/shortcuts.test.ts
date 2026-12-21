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
test('F6 and Shift+F6 go in opposite directions; Alt+Shift+3 goes to the Panel', () => {
  assert.equal(matchShortcut({ key: 'F6' }, true, true)?.id, 'next-region');
  assert.equal(matchShortcut({ key: 'F6', shiftKey: true }, true, true)?.id, 'prev-region');
  assert.equal(matchShortcut({ key: '#', code: 'Digit3', altKey: true, shiftKey: true }, false, true)?.id, 'view-panel');
});

test('Alt+1 to Alt+8 open the menu screens in order, on any keyboard layout', () => {
  assert.equal(matchShortcut({ key: '1', code: 'Digit1', altKey: true }, false, true)?.action, 'home');
  assert.equal(matchShortcut({ key: '8', code: 'Digit8', altKey: true }, false, true)?.action, 'quotas');
  assert.equal(matchShortcut({ key: '¡', code: 'Digit1', altKey: true }, false, true)?.action, 'home');
  assert.equal(matchShortcut({ key: '9', code: 'Digit9', altKey: true }, false, true), null);
});
