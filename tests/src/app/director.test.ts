import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Layout, roomDepth, vec } from '../../../src/app/layout.ts';
import { assignSeats, planMeeting, planVisit, goHome } from '../../../src/app/director.ts';

const DEPS = ['diretoria', 'faculdade', 'estudos', 'projetos'].map((k, i) => ({ id: `dep_${k}`, name: k, color: '#3b82f6', grupo: null, ordem: i }));
const ag = (id, dep, rank = 'agente', roomId = null) => ({ id, name: id, departmentId: `dep_${dep}`, rank, roomId, status: 'livre' });
const STATE = {
  departments: DEPS, grupos: [],
  rooms: [{ id: 'sala_x', departmentId: 'dep_faculdade', name: 'Sala X' }],
  agents: [ag('dir', 'diretoria', 'diretora'), ag('c1', 'faculdade', 'chefe'), ag('a1', 'faculdade', 'agente', 'sala_x'), ag('a2', 'faculdade', 'agente', 'sala_x'), ag('p1', 'projetos', 'chefe')],
};
const layout = Layout.build(STATE, roomDepth(STATE).D);
const seats = assignSeats(STATE, layout);
const seatOf = (id) => seats.find((s) => s.id === id);

/** Is a point inside some room, corridor, elevator or sidewalk? (never inside a wall between rooms) */
function insideWall(p) {
  const c = layout.cellOfPoint(p);
  if (!c) return false;
  const C = layout.C, eps = 0.05;
  const onEdge = Math.abs(p.x - c.x) < eps || Math.abs(p.x - c.x - C) < eps || Math.abs(p.z - c.z) < eps || Math.abs(p.z - c.z - C) < eps;
  return onEdge;
}

test('a new agent gets a free chair in the department room', () => {
  assert.equal(seatOf('a1').cellKey, 'sala_x');
  assert.equal(seatOf('a2').cellKey, 'sala_x');
  assert.notDeepEqual(seatOf('a1').home.toArray(), seatOf('a2').home.toArray());
  assert.equal(seatOf('c1').cellKey, 'chefia:dep_faculdade');
  const state2 = { ...STATE, agents: [...STATE.agents, ag('a3', 'faculdade', 'agente', 'sala_x')] };
  const seats2 = assignSeats(state2, Layout.build(state2, roomDepth(state2).D));
  const a3 = seats2.find((s) => s.id === 'a3');
  assert.equal(a3.cellKey, 'sala_x');
  assert.equal(new Set(seats2.filter((s) => s.cellKey === 'sala_x').map((s) => s.index)).size, 3);
});

test('a meeting takes the participants to the meetingSpots positions', () => {
  const ids = ['dir', 'c1', 'p1'];
  const spots = layout.meetingSpots(ids.length);
  const plans = planMeeting(layout, ids, (id) => seatOf(id).home);
  assert.equal(plans.length, 3);
  plans.forEach((p, k) => {
    assert.deepEqual(p.spot.toArray(), spots[k].toArray());
    const walk: any = p.steps.find((s: any) => s.walk);
    assert.deepEqual(walk.walk.at(-1).toArray(), spots[k].toArray());
  });
  // and back: the return is a route from the meeting spot to the chair
  const back: any = goHome(layout, plans[1].spot, seatOf('c1').home)[0];
  assert.deepEqual(back.walk.at(-1).toArray(), seatOf('c1').home.toArray());
});

test('visit builds the way there, the talk and the way back', () => {
  const steps: any[] = planVisit(layout, seatOf('a1').home, seatOf('p1').home, 'oi');
  assert.ok(steps[0].walk.length > 1);
  assert.ok(steps.some((s) => s.say === 'oi' && s.who === 'self'));
  assert.ok(steps.at(-1).walkHome);
});

test('no route goes through a room wall', () => {
  const points = seats.map((s) => s.home);
  for (const c of layout.cells.values()) points.push(vec(c.x + layout.C / 2, c.y, c.z + layout.C / 2));
  for (const from of points) for (const to of points) {
    for (const p of layout.route(from, to)) assert.ok(!insideWall(p), `point inside a wall: ${p.toArray()}`);
  }
});
