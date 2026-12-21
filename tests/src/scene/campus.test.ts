// Campus layout tests (stage 1). Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMPUS, planCampus, slotCenter, buildMesh, dijkstra, chooseMode,
  footprintOf, campusStep, slotAt, floorKey,
} from '../../../src/scene/campus.ts';

// ---------- test data (same as the default structure in server/core/store.ts) ----------
const GROUPS = [
  { id: 'central', nome: 'Central', fixo: ['recepcao', 'dep_diretoria', 'reuniao'] },
  { id: 'vida', nome: 'Life and Studies' },
  { id: 'trabalho', nome: 'Work and Knowledge' },
  { id: 'qualidade', nome: 'Quality and Architecture' },
];
const d = (key, name, group) => ({ id: `dep_${key}`, name, color: '#888888', grupo: group });
const defaultAppState = () => ({
  grupos: GROUPS.map((g) => ({ ...g })),
  departments: [
    d('diretoria', 'Board', 'central'),
    d('faculdade', 'College', 'vida'),
    d('estudos', 'Studies', 'vida'),
    d('projetos', 'Personal Projects', 'vida'),
    d('empresa', 'Work', 'trabalho'),
    d('docs', 'Documentation', 'trabalho'),
    d('ux', 'UX / Design', 'qualidade'),
    d('qa', 'QA / Quality', 'qualidade'),
    d('arquitetura', 'Architecture', 'qualidade'),
    d('pesquisa', 'Research', 'trabalho'),
  ],
});
const FP = footprintOf(8.6); // today's module: C = 8.6 and a 3x3 grid
const withNew = (baseState, ...added) => ({ ...baseState, departments: [...baseState.departments, ...added] });
const byId = (campus): Map<string, any> => new Map(campus.buildings.map((b) => [b.id, b]));
const nearby = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const slack = (a, b) => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1);

/** Segment against rectangle (plan); touching the edge doesn't count as crossing. */
function crossesRect(p, q, r, eps = 1e-6) {
  let t0 = 0, t1 = 1;
  for (const [a, dd, lo, hi] of [[p.x, q.x - p.x, r.x0 + eps, r.x1 - eps], [p.z, q.z - p.z, r.z0 + eps, r.z1 - eps]]) {
    if (Math.abs(dd) < 1e-12) {
      if (a <= lo || a >= hi) return false;
      continue;
    }
    let u = (lo - a) / dd, v = (hi - a) / dd;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
    if (t0 >= t1) return false;
  }
  return true;
}

function graph(entries) {
  const nodes = new Map(), edges = new Map();
  const add = (id) => { if (!nodes.has(id)) { nodes.set(id, { id }); edges.set(id, []); } };
  for (const [a, b, cost] of entries) {
    add(a); add(b);
    edges.get(a).push({ para: b, custo: cost });
    edges.get(b).push({ para: a, custo: cost });
  }
  return { nos: nodes, arestas: edges };
}

// ---------- module and step ----------
test('with C = 8.6 the footprint is 31.8 and the step between buildings is 52', () => {
  assert.ok(nearby(FP.sx, 31.8));
  assert.ok(nearby(FP.sz, 31.8));
  assert.equal(campusStep(FP), 52);
  assert.equal(planCampus(defaultAppState(), FP).step, 52);
});

test('centroDoSlot multiplies the position by the step', () => {
  assert.deepEqual(slotCenter([1, -1], 52), { cx: 52, cz: -52 });
  assert.deepEqual(slotCenter([2, 0], 60), { cx: 120, cz: 0 });
});

test('slotAt: the 8 fixed positions and then new positions, without repeats', () => {
  for (let i = 0; i < CAMPUS.SLOTS.length; i++) assert.deepEqual(slotAt(i), CAMPUS.SLOTS[i]);
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const k = slotAt(i).join(',');
    assert.ok(!seen.has(k), `repeated position ${k} at ${i}`);
    seen.add(k);
  }
});

// ---------- default state ----------
test('the default state builds the 4 buildings of the spec, with 3 levels each', () => {
  const campus = planCampus(defaultAppState(), FP);
  assert.deepEqual(campus.buildings.map((b) => b.id), ['central', 'vida', 'trabalho', 'qualidade']);
  assert.deepEqual(campus.buildings.map((b) => b.name), ['Central', 'Life and Studies', 'Work and Knowledge', 'Quality and Architecture']);
  const floorList = Object.fromEntries(campus.buildings.map((b) => [b.id, b.floors.map((f) => f.deptId ?? f.kind)]));
  assert.deepEqual(floorList, {
    central: ['recepcao', 'dep_diretoria', 'reuniao'],
    vida: ['dep_faculdade', 'dep_estudos', 'dep_projetos'],
    trabalho: ['dep_empresa', 'dep_docs', 'dep_pesquisa'],
    qualidade: ['dep_ux', 'dep_qa', 'dep_arquitetura'],
  });
  for (const b of campus.buildings) {
    assert.equal(b.floors.length, 3);
    b.floors.forEach((f, level) => {
      assert.equal(f.level, level);
      assert.equal(f.y, level * CAMPUS.FH);
      assert.equal(f.key, floorKey(b.id, level));
      assert.equal(f.copa, level === 0, 'one kitchen per building, on the ground floor');
    });
  }
});

test('positions: Central at the origin; North, East and West at 52', () => {
  const b = byId(planCampus(defaultAppState(), FP));
  const expected = { central: [0, 0], vida: [0, -52], trabalho: [52, 0], qualidade: [-52, 0] };
  for (const [id, [cx, cz]] of Object.entries(expected)) {
    assert.ok(nearby(b.get(id).cx, cx) && nearby(b.get(id).cz, cz), `${id} em (${b.get(id).cx}, ${b.get(id).cz})`);
  }
});

test('campus of about 138 x 113 with the courtyard at (0, 32)', () => {
  const { bbox, patio } = planCampus(defaultAppState(), FP);
  assert.ok(nearby(bbox.x1 - bbox.x0, 137.8, 0.01), `largura ${bbox.x1 - bbox.x0}`);
  assert.ok(nearby(bbox.z1 - bbox.z0, 112.8, 0.01), `profundidade ${bbox.z1 - bbox.z0}`);
  assert.ok(nearby(patio.cx, 0) && nearby(patio.cz, 32, 0.2), `courtyard at (${patio.cx}, ${patio.cz})`);
});

test('the ground-floor door sits at the end of the vertical corridor, outside the rooms', () => {
  const { buildings } = planCampus(defaultAppState(), FP);
  for (const b of buildings) {
    const [door] = b.portas;
    assert.equal(door.face, 's');
    assert.ok(nearby(door.inner.x, b.ox + FP.P - CAMPUS.GAP / 2), `${b.id}: porta fora da linha de corredor`);
    assert.deepEqual(door.line, ['v', door.inner.x]);
    assert.ok(door.inner.z < b.oz + FP.sz && door.inner.z > b.oz, `${b.id}: inside point outside the building`);
    assert.ok(door.outer.z > b.z1, `${b.id}: ponto de fora ainda dentro da fachada`);
    assert.ok(nearby(door.street.z, b.cz + 26), `${b.id}: rua fora da linha de meio passo`);
  }
});

test('service doors only on Central and only when asked for', () => {
  const without = planCampus(defaultAppState(), FP);
  assert.deepEqual(without.buildings[0].portas.map((p) => p.face), ['s']);
  const withPorts = planCampus(defaultAppState(), FP, { portasServico: true });
  assert.deepEqual(withPorts.buildings[0].portas.map((p) => p.face), ['s', 'n', 'e', 'w']);
  for (const b of withPorts.buildings.slice(1)) assert.deepEqual(b.portas.map((p) => p.face), ['s']);
});

test('skybridges: one per Central neighbor, on floor 1, aligned and with the spec gap', () => {
  const { passarelas: walkways, buildings } = planCampus(defaultAppState(), FP);
  assert.deepEqual(walkways.map((p) => p.de).sort(), ['qualidade', 'trabalho', 'vida']);
  const b = new Map(buildings.map((x) => [x.id, x]));
  for (const p of walkways) {
    assert.equal(p.para, 'central');
    assert.equal(p.y, CAMPUS.FH);
    assert.ok(nearby(p.a.x, p.b.x) || nearby(p.a.z, p.b.z), `${p.de}: passarela torta`);
    assert.ok(slack(b.get(p.de), b.get('central')) >= CAMPUS.PASSARELA_LEN, `${p.de}: gap smaller than ${CAMPUS.PASSARELA_LEN}`);
  }
});

// ---------- growth ----------
test('a new department in a full group opens "<name> 2" at the next free position', () => {
  const before = planCampus(defaultAppState(), FP);
  const after = planCampus(withNew(defaultAppState(), d('robotica', 'Robotics', 'vida')), FP);
  assert.equal(after.buildings.length, 5);
  const newValue = after.buildings.at(-1);
  assert.equal(newValue.id, 'vida-2');
  assert.equal(newValue.name, 'Life and Studies 2');
  assert.equal(newValue.grupo, 'vida');
  assert.deepEqual(newValue.floors.map((f) => f.deptId), ['dep_robotica']);
  assert.deepEqual(newValue.slot, [1, -1]);
  assert.equal(newValue.ponte, null, 'an expansion building has no skybridge');
  const lookup = byId(after);
  for (const b of before.buildings) assert.deepEqual(lookup.get(b.id).slot, b.slot);
});

test('no group, an unknown group or Central (full) goes to "Expansion"', () => {
  const stateInfo = withNew(defaultAppState(), d('a', 'A', undefined), d('b', 'B', 'nao-existe'), d('c', 'C', 'central'), d('e', 'E', ''));
  const campus = planCampus(stateInfo, FP);
  const exp = campus.buildings.filter((b) => b.grupo === CAMPUS.EXPANSAO.id);
  assert.deepEqual(exp.map((b) => b.name), ['Expansion', 'Expansion 2']);
  assert.deepEqual(exp.map((b) => b.floors.map((f) => f.deptId)), [['dep_a', 'dep_b', 'dep_c'], ['dep_e']]);
  assert.deepEqual(byId(campus).get('central').floors.map((f) => f.deptId ?? f.kind), ['recepcao', 'dep_diretoria', 'reuniao']);
});

test('an old state without a group list does not break: everything outside the Board goes to Expansion', () => {
  const { departments } = defaultAppState();
  const campus = planCampus({ departments }, FP);
  assert.equal(campus.buildings[0].id, 'central');
  assert.ok(campus.buildings.slice(1).every((b) => b.grupo === CAMPUS.EXPANSAO.id));
  assert.ok(campus.buildings.every((b) => b.floors.length <= CAMPUS.MAX_FLOORS));
});

test('no building goes over 3 floors and each department appears exactly once', () => {
  const extras = [
    ...Array.from({ length: 10 }, (_, i) => d(`v${i}`, `V${i}`, 'vida')),
    ...Array.from({ length: 4 }, (_, i) => d(`s${i}`, `S${i}`, null)),
    ...Array.from({ length: 5 }, (_, i) => d(`t${i}`, `T${i}`, 'trabalho')),
  ];
  const stateInfo = withNew(defaultAppState(), ...extras);
  const campus = planCampus(stateInfo, FP);
  for (const b of campus.buildings) {
    assert.ok(b.floors.length >= 1 && b.floors.length <= CAMPUS.MAX_FLOORS, `${b.id} com ${b.floors.length} andares`);
    assert.ok(Math.max(...b.floors.map((f) => f.y)) + CAMPUS.FH <= 18, `${b.id} alto demais`);
  }
  const ids = campus.buildings.flatMap((b) => b.floors.map((f) => f.deptId)).filter(Boolean).sort();
  assert.deepEqual(ids, stateInfo.departments.map((x) => x.id).sort());
});

test('adding departments changes neither the position nor the floors of existing buildings', () => {
  let stateInfo = defaultAppState();
  let previous = planCampus(stateInfo, FP);
  const newItems = [['a', 'vida'], ['b', undefined], ['c', 'trabalho'], ['e', 'vida'], ['f', 'qualidade'], ['g', 'nada'], ['h', 'vida'], ['i', 'vida']];
  for (const [k, g] of newItems) {
    stateInfo = withNew(stateInfo, d(k, k.toUpperCase(), g));
    const current = planCampus(stateInfo, FP);
    const mapping = byId(current);
    for (const b of previous.buildings) {
      const now = mapping.get(b.id);
      assert.ok(now, `${b.id} sumiu ao adicionar ${k}`);
      assert.deepEqual(now.slot, b.slot, `${b.id} moved when adding ${k}`);
      b.floors.forEach((f) => assert.equal(now.floors[f.level].key, f.key));
      b.floors.forEach((f) => assert.equal(now.floors[f.level].deptId, f.deptId));
    }
    const slots = current.buildings.map((b) => b.slot.join(','));
    assert.equal(new Set(slots).size, slots.length, `repeated position when adding ${k}`);
    previous = current;
  }
});

test('buildings never overlap and the courtyard stays free, also with a larger module', () => {
  const extras = Array.from({ length: 30 }, (_, i) => d(`x${i}`, `X${i}`, ['vida', 'trabalho', null][i % 3]));
  for (const fp of [FP, footprintOf(11.9), footprintOf(8.6, 4)]) {
    const campus = planCampus(withNew(defaultAppState(), ...extras), fp);
    assert.equal(campus.step, campusStep(fp));
    const { buildings, patio } = campus;
    for (let i = 0; i < buildings.length; i++) {
      for (let j = i + 1; j < buildings.length; j++) {
        assert.ok(slack(buildings[i], buildings[j]) >= CAMPUS.PASSARELA_LEN, `${buildings[i].id} perto de ${buildings[j].id}`);
      }
      const h = patio.size / 2;
      const p = { x0: patio.cx - h, x1: patio.cx + h, z0: patio.cz - h, z1: patio.cz + h };
      assert.ok(slack(buildings[i], p) > 0, `${buildings[i].id} overlaps the courtyard`);
    }
  }
});

test('planCampus does not change the given state and validates its input', () => {
  const stateInfo = defaultAppState();
  const copyOf = structuredClone(stateInfo);
  planCampus(stateInfo, FP);
  assert.deepEqual(stateInfo, copyOf);
  assert.throws(() => planCampus(null, FP), TypeError);
  assert.throws(() => planCampus(defaultAppState(), { sx: 0, sz: 10 }), TypeError);
});

// ---------- graph and Dijkstra ----------
test('the outdoor graph connects the courtyard to every door', () => {
  for (const serviceDoors of [false, true]) {
    const campus = planCampus(withNew(defaultAppState(), d('n1', 'N1', 'vida'), d('n2', 'N2', null)), FP, { portasServico: serviceDoors });
    const mesh = buildMesh(campus);
    for (const b of campus.buildings) {
      b.portas.forEach((_, j) => {
        const r = dijkstra(mesh, [{ no: 'patio' }], [{ no: `${b.id}:porta${j}` }]);
        assert.ok(r, `no path from the courtyard to ${b.id}:porta${j}`);
      });
    }
  }
});

test('no graph segment crosses a building', () => {
  assert.ok(crossesRect({ x: -10, z: 0 }, { x: 10, z: 0 }, { x0: -1, x1: 1, z0: -1, z1: 1 }), 'the crossing test misses the obvious case');
  const extras = Array.from({ length: 12 }, (_, i) => d(`m${i}`, `M${i}`, ['vida', 'qualidade', null][i % 3]));
  const campus = planCampus(withNew(defaultAppState(), ...extras), FP, { portasServico: true });
  const { nos: nodeMap, arestas: edgeMap } = buildMesh(campus);
  for (const [id, listArr] of edgeMap) {
    for (const { para: neighbor } of listArr) {
      for (const b of campus.buildings) {
        assert.ok(!crossesRect(nodeMap.get(id), nodeMap.get(neighbor), b), `trecho ${id} -> ${neighbor} atravessa ${b.id}`);
      }
    }
  }
});

test('dijkstra picks the best combination of several origins and destinations', () => {
  const g = graph([['A', 'B', 1], ['B', 'D', 1], ['A', 'C', 5], ['C', 'D', 1]]);
  assert.deepEqual(dijkstra(g, [{ no: 'A' }, { no: 'C' }], [{ no: 'D' }]), { custo: 1, caminho: ['C', 'D'], origem: 'C', destino: 'D' });
  // extra cost at origin C (e.g. a long walk inside the building) makes origin A win
  assert.deepEqual(dijkstra(g, [{ no: 'A', custo: 0 }, { no: 'C', custo: 4 }], [{ no: 'D' }]), { custo: 2, caminho: ['A', 'B', 'D'], origem: 'A', destino: 'D' });
  // extra cost at the destination
  assert.deepEqual(dijkstra(g, [{ no: 'A' }], [{ no: 'D', custo: 10 }, { no: 'B', custo: 0 }]), { custo: 1, caminho: ['A', 'B'], origem: 'A', destino: 'B' });
});

test('dijkstra returns null without a path and rejects negative cost', () => {
  const g = graph([['A', 'B', 1]]);
  g.nos.set('E', { id: 'E' });
  g.arestas.set('E', []);
  assert.equal(dijkstra(g, [{ no: 'A' }], [{ no: 'E' }]), null);
  assert.equal(dijkstra(g, [{ no: 'nao-existe' }], [{ no: 'B' }]), null);
  assert.throws(() => dijkstra(g, [{ no: 'A', custo: -1 }], [{ no: 'B' }]), RangeError);
});

test('the outdoor route from North to East stays on the ground and avoids Central', () => {
  const campus = planCampus(defaultAppState(), FP);
  const navMesh = buildMesh(campus);
  const r = dijkstra(navMesh, [{ no: 'vida:porta0' }], [{ no: 'trabalho:porta0' }]);
  assert.ok(r);
  assert.equal(r.caminho[0], 'vida:porta0');
  assert.equal(r.caminho.at(-1), 'trabalho:porta0');
  assert.ok(r.caminho.every((id) => navMesh.nos.get(id).y === 0));
  const central = campus.buildings[0];
  for (let i = 1; i < r.caminho.length; i++) {
    assert.ok(!crossesRect(navMesh.nos.get(r.caminho[i - 1]), navMesh.nos.get(r.caminho[i]), central));
  }
});

// ---------- view mode ----------
test('escolherModo: campus shows everything; building and floor hide the other buildings', () => {
  const campus = chooseMode();
  assert.equal(campus.modo, 'campus');
  assert.ok(campus.visivel('vida', 2) && campus.visivel(null));

  const ed = chooseMode({ edificio: 'vida' });
  assert.equal(ed.modo, 'edificio');
  assert.ok(ed.visivel('vida', 2) && ed.visivel(null));
  assert.ok(!ed.visivel('central', 0));

  const floor = chooseMode({ andar: 'vida-2:1' });
  assert.deepEqual([floor.modo, floor.edificio, floor.nivel], ['andar', 'vida-2', 1]);
  assert.ok(floor.visivel('vida-2', 0) && floor.visivel('vida-2', 1) && floor.visivel(null));
  assert.ok(!floor.visivel('vida-2', 2), 'the floor above covers the floor in focus');
  assert.ok(!floor.visivel('vida', 0) && !floor.visivel('central', 1), 'other buildings disappear with a floor in focus');

  assert.throws(() => chooseMode({ andar: 'sem-nivel' }), TypeError);
});
