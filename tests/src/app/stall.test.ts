import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stalledTasks, quietMinutes } from '../../../src/app/stall.ts';

test('only running tasks quiet for 10 minutes or more count, oldest first', () => {
  const now = 100 * 60000;
  const tasks = [
    { id: 'a', status: 'em_andamento', lastLogAt: now - 9 * 60000 },
    { id: 'b', status: 'em_andamento', lastLogAt: now - 30 * 60000 },
    { id: 'c', status: 'em_andamento', lastLogAt: now - 12 * 60000 },
    { id: 'd', status: 'aguardando', lastLogAt: now - 60 * 60000 },
    { id: 'e', status: 'em_andamento', lastLogAt: now - 60 * 60000, pausar: true },
  ];
  assert.deepEqual(stalledTasks(tasks, now).map((t) => t.id), ['b', 'c']);
  assert.equal(quietMinutes(tasks[1], now), 30);
});
