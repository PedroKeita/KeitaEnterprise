import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vec } from '../app/layout.ts';
import { dirOf, makeWalker, stepWalker, toQueue, WALK_SPEED } from './walkers.ts';

const layout: any = { route: (_a, b) => [vec(b.x, b.y, b.z)], pantrySpots: {}, buildingOf: () => null };

test('anda pela rota na velocidade do 3D e para no fim', () => {
  const w = makeWalker('a', vec(0, 0, 0), '#fff', () => 0.5);
  w.queue = toQueue([{ walk: [vec(WALK_SPEED, 0, 0), vec(WALK_SPEED, 0, WALK_SPEED)] }], () => {});
  stepWalker(w, 1, layout, false);
  assert.ok(Math.abs(w.pos.x - WALK_SPEED) < 1e-9 && w.pos.z === 0);
  stepWalker(w, 2, layout, false);
  assert.equal(w.pos.z, WALK_SPEED);
  assert.equal(w.queue.length, 0);
});
test('espera, fala e volta para casa', () => {
  const said: string[] = [];
  const w = makeWalker('a', vec(0, 0, 0), '#fff');
  w.pos = vec(3, 0, 0);
  w.queue = toQueue([{ wait: 0.5 }, { say: 'oi', secs: 1, who: 'self' }, { walkHome: true }], (_who, t) => said.push(t));
  stepWalker(w, 0.4, layout, false);
  assert.deepEqual(said, []);
  stepWalker(w, 5, layout, false);
  assert.deepEqual(said, ['oi']);
  assert.equal(w.pos.x, 0);
});
test('olha para a direção em que anda (4 direções)', () => {
  assert.equal(dirOf(1, 0.2, 'down'), 'right');
  assert.equal(dirOf(0, -1, 'down'), 'up');
  assert.equal(dirOf(0, 0, 'left'), 'left');
});
