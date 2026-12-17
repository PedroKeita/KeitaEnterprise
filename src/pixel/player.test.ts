import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxWalls, moveWithCollision, inputVector, DOOR, WALL } from './player.ts';
import { charGrid, detailGrid, lookFor, HAIR_STYLES } from './sprites.ts';

const C = 10;
const room = { x: 0, z: 0, side: 's' };
const walls = boxWalls(room, C);
const bounds = { x: -5, z: -5, w: 30, d: 30 };

test('a parede da porta tem um vão no meio; as outras são inteiras', () => {
  const south = walls.filter((w) => w.z === C - WALL);
  assert.equal(south.length, 2);
  assert.ok(Math.abs(south[1].x - (south[0].x + south[0].w) - DOOR) < 1e-9);
  assert.equal(walls.length, 5);
});

test('não atravessa parede, mas passa pela porta', () => {
  const walk = (x: number) => { let p = { x, z: C + 1 }; for (let i = 0; i < 20; i++) p = moveWithCollision(p, 0, -0.1, walls, bounds); return p; };
  assert.ok(walk(2).z > C, 'parou na parede');
  assert.ok(walk(C / 2).z < C - 0.5, 'entrou pela porta');
});

test('desliza encostado na parede quando anda na diagonal', () => {
  const p = moveWithCollision({ x: 2, z: C + 0.7 }, 0.5, -0.5, walls, bounds);
  assert.deepEqual(p, { x: 2.5, z: C + 0.7 });
});

test('teclas viram direção normalizada (WASD e setas)', () => {
  const v = inputVector(new Set(['w', 'arrowright']));
  assert.ok(Math.abs(Math.hypot(v.x, v.z) - 1) < 1e-9 && v.x > 0 && v.z < 0);
  assert.deepEqual(inputVector(new Set()), { x: 0, z: 0 });
});

test('sprites 16×16 e 32×32 têm o tamanho certo em todas as direções, quadros e cabelos', () => {
  for (const dir of ['up', 'down', 'left', 'right'] as const) for (const f of [0, 1, 2] as const) for (const h of HAIR_STYLES) {
    const g = charGrid(dir, f, h);
    assert.equal(g.length, 16);
    assert.ok(g.every((r) => r.length === 16 && /^[.oshHSecCpk]+$/.test(r)), `${dir} ${f} ${h}`);
    const d = detailGrid(g);
    assert.ok(d.length === 32 && d.every((r) => r.length === 32));
  }
  assert.deepEqual(charGrid('left', 0, 'curto'), charGrid('right', 0, 'curto').map((r) => [...r].reverse().join('')));
});

test('a aparência de cada funcionário é estável e usa a cor do departamento', () => {
  assert.deepEqual(lookFor('ag_ana', '#ff0000'), lookFor('ag_ana', '#ff0000'));
  assert.equal(lookFor('ag_ana', '#ff0000').shirt, '#ff0000');
});
