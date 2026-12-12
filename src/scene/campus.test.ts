// Testes do layout do campus (etapa 1). Rodar com: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMPUS, planCampus, slotCenter, buildMesh, dijkstra, chooseMode,
  footprintOf, campusStep, slotAt, floorKey,
} from './campus.ts';

// ---------- dados de teste (iguais à estrutura padrão de server/core/store.ts) ----------
const GROUPS = [
  { id: 'central', nome: 'Central', fixo: ['recepcao', 'dep_diretoria', 'reuniao'] },
  { id: 'vida', nome: 'Vida e Estudos' },
  { id: 'trabalho', nome: 'Trabalho e Conhecimento' },
  { id: 'qualidade', nome: 'Qualidade e Arquitetura' },
];
const d = (key, name, group) => ({ id: `dep_${key}`, name, color: '#888888', grupo: group });
const defaultAppState = () => ({
  grupos: GROUPS.map((g) => ({ ...g })),
  departments: [
    d('diretoria', 'Diretoria', 'central'),
    d('faculdade', 'Universidade X', 'vida'),
    d('estudos', 'Estudos', 'vida'),
    d('projetos', 'Projetos Pessoais', 'vida'),
    d('empresa', 'Empresa X', 'trabalho'),
    d('docs', 'Documentação', 'trabalho'),
    d('ux', 'UX / Design', 'qualidade'),
    d('qa', 'QA / Qualidade', 'qualidade'),
    d('arquitetura', 'Arquitetura', 'qualidade'),
    d('pesquisa', 'Pesquisa', 'trabalho'),
  ],
});
const FP = footprintOf(8.6); // módulo de hoje: C = 8,6 e grade 3x3
const withNew = (baseState, ...added) => ({ ...baseState, departments: [...baseState.departments, ...added] });
const byId = (campus): Map<string, any> => new Map(campus.buildings.map((b) => [b.id, b]));
const nearby = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const slack = (a, b) => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1);

/** Segmento contra retângulo (planta); encostar na borda não conta como cruzar. */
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

// ---------- módulo e passo ----------
test('com C = 8,6 a base é 31,8 e o passo entre edifícios é 52', () => {
  assert.ok(nearby(FP.sx, 31.8));
  assert.ok(nearby(FP.sz, 31.8));
  assert.equal(campusStep(FP), 52);
  assert.equal(planCampus(defaultAppState(), FP).step, 52);
});

test('centroDoSlot multiplica a posição pelo passo', () => {
  assert.deepEqual(slotCenter([1, -1], 52), { cx: 52, cz: -52 });
  assert.deepEqual(slotCenter([2, 0], 60), { cx: 120, cz: 0 });
});

test('slotAt: as 8 posições fixas e depois posições novas, sem repetir', () => {
  for (let i = 0; i < CAMPUS.SLOTS.length; i++) assert.deepEqual(slotAt(i), CAMPUS.SLOTS[i]);
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const k = slotAt(i).join(',');
    assert.ok(!seen.has(k), `posição repetida ${k} em ${i}`);
    seen.add(k);
  }
});

// ---------- estado padrão ----------
test('o estado padrão gera os 4 edifícios da especificação, com 3 níveis cada', () => {
  const campus = planCampus(defaultAppState(), FP);
  assert.deepEqual(campus.buildings.map((b) => b.id), ['central', 'vida', 'trabalho', 'qualidade']);
  assert.deepEqual(campus.buildings.map((b) => b.name), ['Central', 'Vida e Estudos', 'Trabalho e Conhecimento', 'Qualidade e Arquitetura']);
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
      assert.equal(f.copa, level === 0, 'uma copa por prédio, no térreo');
    });
  }
});

test('posições: Central na origem; Norte, Leste e Oeste a 52', () => {
  const b = byId(planCampus(defaultAppState(), FP));
  const expected = { central: [0, 0], vida: [0, -52], trabalho: [52, 0], qualidade: [-52, 0] };
  for (const [id, [cx, cz]] of Object.entries(expected)) {
    assert.ok(nearby(b.get(id).cx, cx) && nearby(b.get(id).cz, cz), `${id} em (${b.get(id).cx}, ${b.get(id).cz})`);
  }
});

test('campus de cerca de 138 x 113 com o pátio em (0, 32)', () => {
  const { bbox, patio } = planCampus(defaultAppState(), FP);
  assert.ok(nearby(bbox.x1 - bbox.x0, 137.8, 0.01), `largura ${bbox.x1 - bbox.x0}`);
  assert.ok(nearby(bbox.z1 - bbox.z0, 112.8, 0.01), `profundidade ${bbox.z1 - bbox.z0}`);
  assert.ok(nearby(patio.cx, 0) && nearby(patio.cz, 32, 0.2), `pátio em (${patio.cx}, ${patio.cz})`);
});

test('a porta do térreo fica na ponta do corredor vertical, fora das salas', () => {
  const { buildings } = planCampus(defaultAppState(), FP);
  for (const b of buildings) {
    const [door] = b.portas;
    assert.equal(door.face, 's');
    assert.ok(nearby(door.inner.x, b.ox + FP.P - CAMPUS.GAP / 2), `${b.id}: porta fora da linha de corredor`);
    assert.deepEqual(door.line, ['v', door.inner.x]);
    assert.ok(door.inner.z < b.oz + FP.sz && door.inner.z > b.oz, `${b.id}: ponto de dentro fora do prédio`);
    assert.ok(door.outer.z > b.z1, `${b.id}: ponto de fora ainda dentro da fachada`);
    assert.ok(nearby(door.street.z, b.cz + 26), `${b.id}: rua fora da linha de meio passo`);
  }
});

test('portas de serviço só no Central e só quando pedidas', () => {
  const without = planCampus(defaultAppState(), FP);
  assert.deepEqual(without.buildings[0].portas.map((p) => p.face), ['s']);
  const withPorts = planCampus(defaultAppState(), FP, { portasServico: true });
  assert.deepEqual(withPorts.buildings[0].portas.map((p) => p.face), ['s', 'n', 'e', 'w']);
  for (const b of withPorts.buildings.slice(1)) assert.deepEqual(b.portas.map((p) => p.face), ['s']);
});

test('passarelas: uma por vizinho do Central, no 1º andar, alinhadas e com o vão da especificação', () => {
  const { passarelas: walkways, buildings } = planCampus(defaultAppState(), FP);
  assert.deepEqual(walkways.map((p) => p.de).sort(), ['qualidade', 'trabalho', 'vida']);
  const b = new Map(buildings.map((x) => [x.id, x]));
  for (const p of walkways) {
    assert.equal(p.para, 'central');
    assert.equal(p.y, CAMPUS.FH);
    assert.ok(nearby(p.a.x, p.b.x) || nearby(p.a.z, p.b.z), `${p.de}: passarela torta`);
    assert.ok(slack(b.get(p.de), b.get('central')) >= CAMPUS.PASSARELA_LEN, `${p.de}: vão menor que ${CAMPUS.PASSARELA_LEN}`);
  }
});

// ---------- crescimento ----------
test('departamento novo num grupo cheio abre "<nome> 2" na próxima posição livre', () => {
  const before = planCampus(defaultAppState(), FP);
  const after = planCampus(withNew(defaultAppState(), d('robotica', 'Robótica', 'vida')), FP);
  assert.equal(after.buildings.length, 5);
  const newValue = after.buildings.at(-1);
  assert.equal(newValue.id, 'vida-2');
  assert.equal(newValue.name, 'Vida e Estudos 2');
  assert.equal(newValue.grupo, 'vida');
  assert.deepEqual(newValue.floors.map((f) => f.deptId), ['dep_robotica']);
  assert.deepEqual(newValue.slot, [1, -1]);
  assert.equal(newValue.ponte, null, 'edifício de expansão não tem passarela');
  const lookup = byId(after);
  for (const b of before.buildings) assert.deepEqual(lookup.get(b.id).slot, b.slot);
});

test('sem grupo, grupo inexistente ou o Central (cheio) vai para "Expansão"', () => {
  const stateInfo = withNew(defaultAppState(), d('a', 'A', undefined), d('b', 'B', 'nao-existe'), d('c', 'C', 'central'), d('e', 'E', ''));
  const campus = planCampus(stateInfo, FP);
  const exp = campus.buildings.filter((b) => b.grupo === CAMPUS.EXPANSAO.id);
  assert.deepEqual(exp.map((b) => b.name), ['Expansão', 'Expansão 2']);
  assert.deepEqual(exp.map((b) => b.floors.map((f) => f.deptId)), [['dep_a', 'dep_b', 'dep_c'], ['dep_e']]);
  assert.deepEqual(byId(campus).get('central').floors.map((f) => f.deptId ?? f.kind), ['recepcao', 'dep_diretoria', 'reuniao']);
});

test('estado antigo, sem lista de grupos, não quebra: tudo fora da Diretoria vai para a Expansão', () => {
  const { departments } = defaultAppState();
  const campus = planCampus({ departments }, FP);
  assert.equal(campus.buildings[0].id, 'central');
  assert.ok(campus.buildings.slice(1).every((b) => b.grupo === CAMPUS.EXPANSAO.id));
  assert.ok(campus.buildings.every((b) => b.floors.length <= CAMPUS.MAX_FLOORS));
});

test('nenhum edifício passa de 3 andares e cada departamento aparece uma única vez', () => {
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

test('adicionar departamentos não muda a posição nem os andares dos edifícios que já existem', () => {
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
      assert.deepEqual(now.slot, b.slot, `${b.id} mudou de posição ao adicionar ${k}`);
      b.floors.forEach((f) => assert.equal(now.floors[f.level].key, f.key));
      b.floors.forEach((f) => assert.equal(now.floors[f.level].deptId, f.deptId));
    }
    const slots = current.buildings.map((b) => b.slot.join(','));
    assert.equal(new Set(slots).size, slots.length, `posição repetida ao adicionar ${k}`);
    previous = current;
  }
});

test('edifícios nunca se sobrepõem e o pátio fica livre, também com módulo maior', () => {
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
      assert.ok(slack(buildings[i], p) > 0, `${buildings[i].id} invade o pátio`);
    }
  }
});

test('planCampus não altera o estado recebido e valida a entrada', () => {
  const stateInfo = defaultAppState();
  const copyOf = structuredClone(stateInfo);
  planCampus(stateInfo, FP);
  assert.deepEqual(stateInfo, copyOf);
  assert.throws(() => planCampus(null, FP), TypeError);
  assert.throws(() => planCampus(defaultAppState(), { sx: 0, sz: 10 }), TypeError);
});

// ---------- malha e Dijkstra ----------
test('a malha de fora liga o pátio a todas as portas', () => {
  for (const serviceDoors of [false, true]) {
    const campus = planCampus(withNew(defaultAppState(), d('n1', 'N1', 'vida'), d('n2', 'N2', null)), FP, { portasServico: serviceDoors });
    const mesh = buildMesh(campus);
    for (const b of campus.buildings) {
      b.portas.forEach((_, j) => {
        const r = dijkstra(mesh, [{ no: 'patio' }], [{ no: `${b.id}:porta${j}` }]);
        assert.ok(r, `sem caminho do pátio até ${b.id}:porta${j}`);
      });
    }
  }
});

test('nenhum trecho da malha atravessa um edifício', () => {
  assert.ok(crossesRect({ x: -10, z: 0 }, { x: 10, z: 0 }, { x0: -1, x1: 1, z0: -1, z1: 1 }), 'o teste de cruzamento não detecta o óbvio');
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

test('dijkstra escolhe a melhor combinação de várias origens e vários destinos', () => {
  const g = graph([['A', 'B', 1], ['B', 'D', 1], ['A', 'C', 5], ['C', 'D', 1]]);
  assert.deepEqual(dijkstra(g, [{ no: 'A' }, { no: 'C' }], [{ no: 'D' }]), { custo: 1, caminho: ['C', 'D'], origem: 'C', destino: 'D' });
  // custo extra na origem C (ex.: trajeto longo por dentro do prédio) faz valer a origem A
  assert.deepEqual(dijkstra(g, [{ no: 'A', custo: 0 }, { no: 'C', custo: 4 }], [{ no: 'D' }]), { custo: 2, caminho: ['A', 'B', 'D'], origem: 'A', destino: 'D' });
  // custo extra no destino
  assert.deepEqual(dijkstra(g, [{ no: 'A' }], [{ no: 'D', custo: 10 }, { no: 'B', custo: 0 }]), { custo: 1, caminho: ['A', 'B'], origem: 'A', destino: 'B' });
});

test('dijkstra devolve null sem caminho e recusa custo negativo', () => {
  const g = graph([['A', 'B', 1]]);
  g.nos.set('E', { id: 'E' });
  g.arestas.set('E', []);
  assert.equal(dijkstra(g, [{ no: 'A' }], [{ no: 'E' }]), null);
  assert.equal(dijkstra(g, [{ no: 'nao-existe' }], [{ no: 'B' }]), null);
  assert.throws(() => dijkstra(g, [{ no: 'A', custo: -1 }], [{ no: 'B' }]), RangeError);
});

test('rota de fora do Norte para o Leste fica no chão e não passa pelo Central', () => {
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

// ---------- modo de visão ----------
test('escolherModo: campus mostra tudo; edifício e andar escondem os outros prédios', () => {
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
  assert.ok(!floor.visivel('vida-2', 2), 'andar de cima tapa o andar em foco');
  assert.ok(!floor.visivel('vida', 0) && !floor.visivel('central', 1), 'outros prédios somem com o andar em foco');

  assert.throws(() => chooseMode({ andar: 'sem-nivel' }), TypeError);
});
