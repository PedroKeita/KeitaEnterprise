import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-trig-'));
const { state } = await import('../../../server/core/store.ts');
const { shouldTrigger, triggerOf, setTrigger, TRIGGER_GAP_MS } = await import('../../../server/team/routines.ts');

test('an event starts a routine tied to it, at most once per window', () => {
  assert.equal(shouldTrigger('code_merged', 'code_merged', undefined, 1000), true);
  assert.equal(shouldTrigger('code_merged', 'code_merged', 1000, 1000 + TRIGGER_GAP_MS - 1), false);
  assert.equal(shouldTrigger('code_merged', 'code_merged', 1000, 1000 + TRIGGER_GAP_MS), true);
  assert.equal(shouldTrigger('code_merged', 'deliverable_approved', undefined, 1000), false);
  assert.equal(shouldTrigger('', 'code_merged', undefined, 1000), false);
});

test('QA runs after a merge by default; the owner can turn it off or change it', () => {
  assert.equal(triggerOf('qa'), 'code_merged');
  assert.equal(triggerOf('radar'), '');
  setTrigger('qa', '');
  assert.equal(triggerOf('qa'), '');
  setTrigger('radar', 'deliverable_approved');
  assert.equal(state.settings.gatilhos.radar, 'deliverable_approved');
  assert.throws(() => setTrigger('radar', 'whenever'), /Unknown trigger/);
});
