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
test('AltGr (Ctrl+Alt) triggers nothing; single keys N, D, O only outside text fields and when on', () => {
  assert.equal(matchShortcut({ key: 'n', altKey: true, ctrlKey: true }, false, true), null);
  assert.equal(matchShortcut({ key: 'n' }, false, true)?.action, 'new-task');
  assert.equal(matchShortcut({ key: 'o' }, false, true)?.action, 'office');
  assert.equal(matchShortcut({ key: 'd' }, true, true), null);
  assert.equal(matchShortcut({ key: 'd' }, false, false), null);
});

test('the design shortcuts: Ctrl M meeting, Ctrl , settings, F1 help; 2D has no shortcut while hidden', () => {
  assert.equal(matchShortcut({ key: 'm', ctrlKey: true }, true, true)?.action, 'meeting');
  assert.equal(matchShortcut({ key: ',', ctrlKey: true }, false, true)?.action, 'settings');
  assert.equal(matchShortcut({ key: 'F1' }, true, true)?.action, 'help');
  assert.equal(matchShortcut({ key: '@', code: 'Digit2', altKey: true, shiftKey: true }, false, true), null);
});
test('F6 and Shift+F6 go in opposite directions; Alt+Shift+3 goes to the Panel', () => {
  assert.equal(matchShortcut({ key: 'F6' }, true, true)?.id, 'next-region');
  assert.equal(matchShortcut({ key: 'F6', shiftKey: true }, true, true)?.id, 'prev-region');
  assert.equal(matchShortcut({ key: '#', code: 'Digit3', altKey: true, shiftKey: true }, false, true)?.id, 'view-panel');
});

test('Alt+1 to Alt+9 open the nine menu places in order, on any keyboard layout', () => {
  assert.equal(matchShortcut({ key: '1', code: 'Digit1', altKey: true }, false, true)?.action, 'home');
  assert.equal(matchShortcut({ key: '8', code: 'Digit8', altKey: true }, false, true)?.action, 'quotas');
  assert.equal(matchShortcut({ key: '9', code: 'Digit9', altKey: true }, false, true)?.action, 'connectors');
  assert.equal(matchShortcut({ key: '¡', code: 'Digit1', altKey: true }, false, true)?.action, 'home');
  assert.equal(matchShortcut({ key: '0', code: 'Digit0', altKey: true }, false, true), null);
});
