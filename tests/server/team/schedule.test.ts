import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRun, agendaText, validAgenda } from '../../../server/team/schedule.ts';

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('the next run is strictly after the last one, in local time', () => {
  // Tue 22 Dec 2026, 10:00
  const now = at(2026, 12, 22, 10);
  assert.equal(nextRun({ repete: 'dia', hora: '08:00' }, now), at(2026, 12, 23, 8));
  assert.equal(nextRun({ repete: 'dia', hora: '23:00' }, now), at(2026, 12, 22, 23));
  assert.equal(nextRun({ repete: 'semana', dia: 5, hora: '17:00' }, now), at(2026, 12, 25, 17)); // Friday
  assert.equal(nextRun({ repete: 'semana', dia: 2, hora: '07:30' }, now), at(2026, 12, 29, 7, 30)); // Tuesday, already past today
  assert.equal(nextRun({ repete: 'mes', dia: 1, hora: '09:00' }, now), at(2027, 1, 1, 9));
  assert.equal(nextRun({ repete: 'mes', dia: 25, hora: '09:00' }, now), at(2026, 12, 25, 9));
});

test('bad schedules fall back to safe values; the text says it like the design', () => {
  assert.deepEqual(validAgenda({ repete: 'semana', dia: 9, hora: '25:00' }), { repete: 'semana', dia: 1, hora: '08:00' });
  assert.equal(agendaText({ repete: 'semana', dia: 1, hora: '07:30' }), 'Mondays, 07:30');
  assert.equal(agendaText({ repete: 'mes', dia: 1, hora: '09:00' }), '1st of the month, 09:00');
  assert.equal(agendaText({ repete: 'dia', hora: '08:00' }), 'Every day, 08:00');
});
