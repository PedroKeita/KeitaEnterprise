import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capabilitiesOf, cleanCapabilities, canReadCode, hasCapability, instructionsOf, UX_RULES } from '../../../server/team/capabilities.ts';

test('seed departments keep their v1 powers until edited', () => {
  assert.deepEqual(capabilitiesOf({ id: 'dep_pesquisa' }), ['web']);
  assert.deepEqual(capabilitiesOf({ id: 'dep_docs' }).sort(), ['notes', 'skills']);
  assert.ok(canReadCode({ id: 'dep_ux' }));
  assert.ok(!hasCapability({ id: 'dep_ux' }, 'write_code'));
  assert.deepEqual(capabilitiesOf({ id: 'dep_novo' }), []);
});

test('ticked capabilities win, and the v1 code-writer list only applies before that', () => {
  assert.deepEqual(capabilitiesOf({ id: 'dep_pesquisa', capabilities: ['notes'] }), ['notes']);
  assert.ok(!hasCapability({ id: 'dep_projetos' }, 'write_code', { escritoresCodigo: ['dep_arquitetura'] }));
  assert.ok(hasCapability({ id: 'dep_x' }, 'write_code', { escritoresCodigo: ['dep_x'] }));
  assert.ok(!hasCapability({ id: 'dep_x', capabilities: [] }, 'write_code', { escritoresCodigo: ['dep_x'] }));
  assert.ok(canReadCode({ id: 'dep_x', capabilities: ['write_code'] }), 'writing code includes reading it');
});

test('only known capabilities are kept, without repeats', () => {
  assert.deepEqual(cleanCapabilities(['web', 'web', 'fly', 3, 'diagrams']), ['web', 'diagrams']);
  assert.deepEqual(cleanCapabilities('web'), []);
});

test('instructions: owner text, else the v1 rules', () => {
  assert.equal(instructionsOf({ id: 'dep_ux' }), UX_RULES);
  assert.equal(instructionsOf({ id: 'dep_ux', instructions: '' }), '');
  assert.equal(instructionsOf({ id: 'dep_x', instructions: 'Be brief.' }), 'Be brief.');
});
