import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneHost } from '../../../src/app/sceneHost.ts';

/** Fake scene: only records what it received. */
function fakeScene(mode) {
  const log = [];
  const s: any = { mode, log, disposed: false, currentFloor: null };
  for (const m of ['load', 'direct', 'update', 'resize', 'select', 'focus', 'setThinking', 'setSpeaking', 'pulseMouth', 'speech', 'visit', 'startMeeting', 'endMeeting', 'focusBuilding', 'setLowPower', 'setReduceMotion']) {
    s[m] = (...args) => log.push([m, ...args]);
  }
  s.focusFloor = (k) => { s.currentFloor = k; log.push(['focusFloor', k]); };
  s.dispose = () => { s.disposed = true; };
  return s;
}

const STATE = {
  departments: [{ id: 'dep_diretoria', name: 'Diretoria', color: '#8b7cf6', grupo: null }],
  grupos: [], rooms: [],
  agents: [{ id: 'ag_1', name: 'Isa', departmentId: 'dep_diretoria', rank: 'diretora', roomId: null, status: 'livre' }],
};

test('scene switch: the new one gets layout, plans, state and selection; the old one gets dispose', () => {
  const made = [];
  const host = new SceneHost((m) => { const s = fakeScene(m); made.push(s); return s; }, { onSelectAgent: () => {} });
  host.setState(STATE);
  host.select('ag_1');
  host.focusFloor('b1:0');
  host.setLowPower(true);
  host.switchTo('painel');
  const [old, next] = made;
  assert.equal(old.disposed, true);
  const names = next.log.map((l) => l[0]);
  assert.ok(names.indexOf('load') < names.indexOf('direct'));
  assert.deepEqual(next.log.find((l) => l[0] === 'direct')[1].map((p) => p.agent.id), ['ag_1']);
  assert.ok(next.log.some((l) => l[0] === 'select' && l[1] === 'ag_1'));
  assert.ok(next.log.some((l) => l[0] === 'focusFloor' && l[1] === 'b1:0'));
  assert.ok(next.log.some((l) => l[0] === 'setLowPower' && l[1] === true));
  assert.equal(typeof next.onSelectAgent, 'function');
  assert.equal(host.view, next);
});

test('the same state does not rebuild the set, it only updates', () => {
  const host = new SceneHost((m) => fakeScene(m), {});
  host.setState(STATE);
  host.setState({ ...STATE, agents: [{ ...STATE.agents[0], status: 'trabalhando' }] });
  const names = (host.view as any).log.map((l) => l[0]);
  assert.equal(names.filter((n) => n === 'load').length, 1);
  assert.equal(names.filter((n) => n === 'update').length, 2);
});
