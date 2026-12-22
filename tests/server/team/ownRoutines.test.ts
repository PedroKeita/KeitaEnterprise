import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-rot-'));
const { state } = await import('../../../server/core/store.ts');
const { saveRoutine, deleteRoutine, routinesInfo, isDue, backupNow, BACKUP_DIR } = await import('../../../server/team/routines.ts');

test('the owner creates, edits and deletes a routine; ready-made ones only change schedule and on/off', () => {
  const who = state.agents[1];
  const key = saveRoutine(null, { texto: 'Read the merged branches and write the release notes.', agentId: who.id, agenda: { repete: 'semana', dia: 5, hora: '17:00' } });
  let mine = routinesInfo().find((r) => r.chave === key)!;
  assert.equal(mine.pronta, false);
  assert.equal(mine.agendaTexto, 'Fridays, 17:00');
  saveRoutine(key, { ligada: false });
  mine = routinesInfo().find((r) => r.chave === key)!;
  assert.equal(mine.ligada, false);
  assert.equal(mine.proxima, null);
  assert.throws(() => saveRoutine(null, { texto: 'x', agentId: 'nobody' }), /Employee not found/);
  saveRoutine('radar', { agenda: { repete: 'dia', hora: '06:15' }, ligada: false });
  const radar = routinesInfo().find((r) => r.chave === 'radar')!;
  assert.equal(radar.agendaTexto, 'Every day, 06:15');
  assert.equal(radar.ligada, false);
  assert.throws(() => deleteRoutine('radar'), /turned off, not deleted/);
  deleteRoutine(key);
  assert.equal(routinesInfo().some((r) => r.chave === key), false);
  // the internal reviews are not listed for the owner
  assert.deepEqual(routinesInfo().filter((r) => r.pronta).map((r) => r.chave), ['radar', 'backup', 'semana']);
});

test('a routine is due once its scheduled moment after the last run has passed', () => {
  const day = { repete: 'dia' as const, hora: '08:00' };
  const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
  assert.equal(isDue(day, at(21, 8), 0, at(22, 7)), false);
  assert.equal(isDue(day, at(21, 8), 0, at(22, 9)), true);
  assert.equal(isDue(day, null, at(22, 9), at(22, 10)), false); // created after today's 08:00
});

test('backup copies the data and keeps the last 7', () => {
  fs.writeFileSync(path.join(process.env.KEITA_DATA_DIR!, 'empresa.json'), '{}');
  for (let i = 0; i < 9; i++) backupNow(new Date(2026, 0, 1 + i, 23));
  const kept = fs.readdirSync(BACKUP_DIR()).sort();
  assert.equal(kept.length, 7);
  assert.ok(fs.existsSync(path.join(BACKUP_DIR(), kept.at(-1)!, 'empresa.json')));
});
