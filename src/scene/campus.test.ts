// Testes do layout do campus (etapa 1). Rodar com: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMPUS, planCampus, centroDoSlot, montarMalha, dijkstra, escolherModo,
  footprintDe, passoDoCampus, slotAt, chaveAndar,
} from './campus.ts';

// ---------- dados de teste (iguais à estrutura padrão de server/core/store.ts) ----------
const GRUPOS = [
  { id: 'central', nome: 'Central', fixo: ['recepcao', 'dep_diretoria', 'reuniao'] },
  { id: 'vida', nome: 'Vida e Estudos' },
  { id: 'trabalho', nome: 'Trabalho e Conhecimento' },
  { id: 'qualidade', nome: 'Qualidade e Arquitetura' },
];
const d = (key, name, grupo) => ({ id: `dep_${key}`, name, color: '#888888', grupo });
const estadoPadrao = () => ({
  grupos: GRUPOS.map((g) => ({ ...g })),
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
const FP = footprintDe(8.6); // módulo de hoje: C = 8,6 e grade 3x3
const comNovos = (estado, ...novos) => ({ ...estado, departments: [...estado.departments, ...novos] });
const porId = (campus): Map<string, any> => new Map(campus.buildings.map((b) => [b.id, b]));
const perto = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const folga = (a, b) => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1);

/** Segmento contra retângulo (planta); encostar na borda não conta como cruzar. */
function cruzaRetangulo(p, q, r, eps = 1e-6) {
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

function grafo(lista) {
  const nos = new Map(), arestas = new Map();
  const add = (id) => { if (!nos.has(id)) { nos.set(id, { id }); arestas.set(id, []); } };
  for (const [a, b, custo] of lista) {
    add(a); add(b);
    arestas.get(a).push({ para: b, custo });
    arestas.get(b).push({ para: a, custo });
  }
  return { nos, arestas };
}

// ---------- módulo e passo ----------
test('com C = 8,6 a base é 31,8 e o passo entre edifícios é 52', () => {
  assert.ok(perto(FP.sx, 31.8));
  assert.ok(perto(FP.sz, 31.8));
  assert.equal(passoDoCampus(FP), 52);
  assert.equal(planCampus(estadoPadrao(), FP).step, 52);
});

test('centroDoSlot multiplica a posição pelo passo', () => {
  assert.deepEqual(centroDoSlot([1, -1], 52), { cx: 52, cz: -52 });
  assert.deepEqual(centroDoSlot([2, 0], 60), { cx: 120, cz: 0 });
});

test('slotAt: as 8 posições fixas e depois posições novas, sem repetir', () => {
  for (let i = 0; i < CAMPUS.SLOTS.length; i++) assert.deepEqual(slotAt(i), CAMPUS.SLOTS[i]);
  const vistos = new Set();
  for (let i = 0; i < 40; i++) {
    const k = slotAt(i).join(',');
    assert.ok(!vistos.has(k), `posição repetida ${k} em ${i}`);
    vistos.add(k);
  }
});

// ---------- estado padrão ----------
test('o estado padrão gera os 4 edifícios da especificação, com 3 níveis cada', () => {
  const campus = planCampus(estadoPadrao(), FP);
  assert.deepEqual(campus.buildings.map((b) => b.id), ['central', 'vida', 'trabalho', 'qualidade']);
  assert.deepEqual(campus.buildings.map((b) => b.name), ['Central', 'Vida e Estudos', 'Trabalho e Conhecimento', 'Qualidade e Arquitetura']);
  const andares = Object.fromEntries(campus.buildings.map((b) => [b.id, b.floors.map((f) => f.deptId ?? f.kind)]));
  assert.deepEqual(andares, {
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
      assert.equal(f.key, chaveAndar(b.id, level));
      assert.equal(f.copa, level === 0, 'uma copa por prédio, no térreo');
    });
  }
});

test('posições: Central na origem; Norte, Leste e Oeste a 52', () => {
  const b = porId(planCampus(estadoPadrao(), FP));
  const esperado = { central: [0, 0], vida: [0, -52], trabalho: [52, 0], qualidade: [-52, 0] };
  for (const [id, [cx, cz]] of Object.entries(esperado)) {
    assert.ok(perto(b.get(id).cx, cx) && perto(b.get(id).cz, cz), `${id} em (${b.get(id).cx}, ${b.get(id).cz})`);
  }
});

test('campus de cerca de 138 x 113 com o pátio em (0, 32)', () => {
  const { bbox, patio } = planCampus(estadoPadrao(), FP);
  assert.ok(perto(bbox.x1 - bbox.x0, 137.8, 0.01), `largura ${bbox.x1 - bbox.x0}`);
  assert.ok(perto(bbox.z1 - bbox.z0, 112.8, 0.01), `profundidade ${bbox.z1 - bbox.z0}`);
  assert.ok(perto(patio.cx, 0) && perto(patio.cz, 32, 0.2), `pátio em (${patio.cx}, ${patio.cz})`);
});

test('a porta do térreo fica na ponta do corredor vertical, fora das salas', () => {
  const { buildings } = planCampus(estadoPadrao(), FP);
  for (const b of buildings) {
    const [porta] = b.portas;
    assert.equal(porta.face, 's');
    assert.ok(perto(porta.inner.x, b.ox + FP.P - CAMPUS.GAP / 2), `${b.id}: porta fora da linha de corredor`);
    assert.deepEqual(porta.line, ['v', porta.inner.x]);
    assert.ok(porta.inner.z < b.oz + FP.sz && porta.inner.z > b.oz, `${b.id}: ponto de dentro fora do prédio`);
    assert.ok(porta.outer.z > b.z1, `${b.id}: ponto de fora ainda dentro da fachada`);
    assert.ok(perto(porta.street.z, b.cz + 26), `${b.id}: rua fora da linha de meio passo`);
  }
});

test('portas de serviço só no Central e só quando pedidas', () => {
  const sem = planCampus(estadoPadrao(), FP);
  assert.deepEqual(sem.buildings[0].portas.map((p) => p.face), ['s']);
  const com = planCampus(estadoPadrao(), FP, { portasServico: true });
  assert.deepEqual(com.buildings[0].portas.map((p) => p.face), ['s', 'n', 'e', 'w']);
  for (const b of com.buildings.slice(1)) assert.deepEqual(b.portas.map((p) => p.face), ['s']);
});

test('passarelas: uma por vizinho do Central, no 1º andar, alinhadas e com o vão da especificação', () => {
  const { passarelas, buildings } = planCampus(estadoPadrao(), FP);
  assert.deepEqual(passarelas.map((p) => p.de).sort(), ['qualidade', 'trabalho', 'vida']);
  const b = new Map(buildings.map((x) => [x.id, x]));
  for (const p of passarelas) {
    assert.equal(p.para, 'central');
    assert.equal(p.y, CAMPUS.FH);
    assert.ok(perto(p.a.x, p.b.x) || perto(p.a.z, p.b.z), `${p.de}: passarela torta`);
    assert.ok(folga(b.get(p.de), b.get('central')) >= CAMPUS.PASSARELA_LEN, `${p.de}: vão menor que ${CAMPUS.PASSARELA_LEN}`);
  }
});

// ---------- crescimento ----------
test('departamento novo num grupo cheio abre "<nome> 2" na próxima posição livre', () => {
  const antes = planCampus(estadoPadrao(), FP);
  const depois = planCampus(comNovos(estadoPadrao(), d('robotica', 'Robótica', 'vida')), FP);
  assert.equal(depois.buildings.length, 5);
  const novo = depois.buildings.at(-1);
  assert.equal(novo.id, 'vida-2');
  assert.equal(novo.name, 'Vida e Estudos 2');
  assert.equal(novo.grupo, 'vida');
  assert.deepEqual(novo.floors.map((f) => f.deptId), ['dep_robotica']);
  assert.deepEqual(novo.slot, [1, -1]);
  assert.equal(novo.ponte, null, 'edifício de expansão não tem passarela');
  const mapa = porId(depois);
  for (const b of antes.buildings) assert.deepEqual(mapa.get(b.id).slot, b.slot);
});

test('sem grupo, grupo inexistente ou o Central (cheio) vai para "Expansão"', () => {
  const estado = comNovos(estadoPadrao(), d('a', 'A', undefined), d('b', 'B', 'nao-existe'), d('c', 'C', 'central'), d('e', 'E', ''));
  const campus = planCampus(estado, FP);
  const exp = campus.buildings.filter((b) => b.grupo === CAMPUS.EXPANSAO.id);
  assert.deepEqual(exp.map((b) => b.name), ['Expansão', 'Expansão 2']);
  assert.deepEqual(exp.map((b) => b.floors.map((f) => f.deptId)), [['dep_a', 'dep_b', 'dep_c'], ['dep_e']]);
  assert.deepEqual(porId(campus).get('central').floors.map((f) => f.deptId ?? f.kind), ['recepcao', 'dep_diretoria', 'reuniao']);
});

test('estado antigo, sem lista de grupos, não quebra: tudo fora da Diretoria vai para a Expansão', () => {
  const { departments } = estadoPadrao();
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
  const estado = comNovos(estadoPadrao(), ...extras);
  const campus = planCampus(estado, FP);
  for (const b of campus.buildings) {
    assert.ok(b.floors.length >= 1 && b.floors.length <= CAMPUS.MAX_FLOORS, `${b.id} com ${b.floors.length} andares`);
    assert.ok(Math.max(...b.floors.map((f) => f.y)) + CAMPUS.FH <= 18, `${b.id} alto demais`);
  }
  const ids = campus.buildings.flatMap((b) => b.floors.map((f) => f.deptId)).filter(Boolean).sort();
  assert.deepEqual(ids, estado.departments.map((x) => x.id).sort());
});

test('adicionar departamentos não muda a posição nem os andares dos edifícios que já existem', () => {
  let estado = estadoPadrao();
  let anterior = planCampus(estado, FP);
  const novos = [['a', 'vida'], ['b', undefined], ['c', 'trabalho'], ['e', 'vida'], ['f', 'qualidade'], ['g', 'nada'], ['h', 'vida'], ['i', 'vida']];
  for (const [k, g] of novos) {
    estado = comNovos(estado, d(k, k.toUpperCase(), g));
    const atual = planCampus(estado, FP);
    const mapa = porId(atual);
    for (const b of anterior.buildings) {
      const agora = mapa.get(b.id);
      assert.ok(agora, `${b.id} sumiu ao adicionar ${k}`);
      assert.deepEqual(agora.slot, b.slot, `${b.id} mudou de posição ao adicionar ${k}`);
      b.floors.forEach((f) => assert.equal(agora.floors[f.level].key, f.key));
      b.floors.forEach((f) => assert.equal(agora.floors[f.level].deptId, f.deptId));
    }
    const slots = atual.buildings.map((b) => b.slot.join(','));
    assert.equal(new Set(slots).size, slots.length, `posição repetida ao adicionar ${k}`);
    anterior = atual;
  }
});

test('edifícios nunca se sobrepõem e o pátio fica livre, também com módulo maior', () => {
  const extras = Array.from({ length: 30 }, (_, i) => d(`x${i}`, `X${i}`, ['vida', 'trabalho', null][i % 3]));
  for (const fp of [FP, footprintDe(11.9), footprintDe(8.6, 4)]) {
    const campus = planCampus(comNovos(estadoPadrao(), ...extras), fp);
    assert.equal(campus.step, passoDoCampus(fp));
    const { buildings, patio } = campus;
    for (let i = 0; i < buildings.length; i++) {
      for (let j = i + 1; j < buildings.length; j++) {
        assert.ok(folga(buildings[i], buildings[j]) >= CAMPUS.PASSARELA_LEN, `${buildings[i].id} perto de ${buildings[j].id}`);
      }
      const h = patio.size / 2;
      const p = { x0: patio.cx - h, x1: patio.cx + h, z0: patio.cz - h, z1: patio.cz + h };
      assert.ok(folga(buildings[i], p) > 0, `${buildings[i].id} invade o pátio`);
    }
  }
});

test('planCampus não altera o estado recebido e valida a entrada', () => {
  const estado = estadoPadrao();
  const copia = structuredClone(estado);
  planCampus(estado, FP);
  assert.deepEqual(estado, copia);
  assert.throws(() => planCampus(null, FP), TypeError);
  assert.throws(() => planCampus(estadoPadrao(), { sx: 0, sz: 10 }), TypeError);
});

// ---------- malha e Dijkstra ----------
test('a malha de fora liga o pátio a todas as portas', () => {
  for (const portasServico of [false, true]) {
    const campus = planCampus(comNovos(estadoPadrao(), d('n1', 'N1', 'vida'), d('n2', 'N2', null)), FP, { portasServico });
    const malha = montarMalha(campus);
    for (const b of campus.buildings) {
      b.portas.forEach((_, j) => {
        const r = dijkstra(malha, [{ no: 'patio' }], [{ no: `${b.id}:porta${j}` }]);
        assert.ok(r, `sem caminho do pátio até ${b.id}:porta${j}`);
      });
    }
  }
});

test('nenhum trecho da malha atravessa um edifício', () => {
  assert.ok(cruzaRetangulo({ x: -10, z: 0 }, { x: 10, z: 0 }, { x0: -1, x1: 1, z0: -1, z1: 1 }), 'o teste de cruzamento não detecta o óbvio');
  const extras = Array.from({ length: 12 }, (_, i) => d(`m${i}`, `M${i}`, ['vida', 'qualidade', null][i % 3]));
  const campus = planCampus(comNovos(estadoPadrao(), ...extras), FP, { portasServico: true });
  const { nos, arestas } = montarMalha(campus);
  for (const [id, lista] of arestas) {
    for (const { para } of lista) {
      for (const b of campus.buildings) {
        assert.ok(!cruzaRetangulo(nos.get(id), nos.get(para), b), `trecho ${id} -> ${para} atravessa ${b.id}`);
      }
    }
  }
});

test('dijkstra escolhe a melhor combinação de várias origens e vários destinos', () => {
  const g = grafo([['A', 'B', 1], ['B', 'D', 1], ['A', 'C', 5], ['C', 'D', 1]]);
  assert.deepEqual(dijkstra(g, [{ no: 'A' }, { no: 'C' }], [{ no: 'D' }]), { custo: 1, caminho: ['C', 'D'], origem: 'C', destino: 'D' });
  // custo extra na origem C (ex.: trajeto longo por dentro do prédio) faz valer a origem A
  assert.deepEqual(dijkstra(g, [{ no: 'A', custo: 0 }, { no: 'C', custo: 4 }], [{ no: 'D' }]), { custo: 2, caminho: ['A', 'B', 'D'], origem: 'A', destino: 'D' });
  // custo extra no destino
  assert.deepEqual(dijkstra(g, [{ no: 'A' }], [{ no: 'D', custo: 10 }, { no: 'B', custo: 0 }]), { custo: 1, caminho: ['A', 'B'], origem: 'A', destino: 'B' });
});

test('dijkstra devolve null sem caminho e recusa custo negativo', () => {
  const g = grafo([['A', 'B', 1]]);
  g.nos.set('E', { id: 'E' });
  g.arestas.set('E', []);
  assert.equal(dijkstra(g, [{ no: 'A' }], [{ no: 'E' }]), null);
  assert.equal(dijkstra(g, [{ no: 'nao-existe' }], [{ no: 'B' }]), null);
  assert.throws(() => dijkstra(g, [{ no: 'A', custo: -1 }], [{ no: 'B' }]), RangeError);
});

test('rota de fora do Norte para o Leste fica no chão e não passa pelo Central', () => {
  const campus = planCampus(estadoPadrao(), FP);
  const malha = montarMalha(campus);
  const r = dijkstra(malha, [{ no: 'vida:porta0' }], [{ no: 'trabalho:porta0' }]);
  assert.ok(r);
  assert.equal(r.caminho[0], 'vida:porta0');
  assert.equal(r.caminho.at(-1), 'trabalho:porta0');
  assert.ok(r.caminho.every((id) => malha.nos.get(id).y === 0));
  const central = campus.buildings[0];
  for (let i = 1; i < r.caminho.length; i++) {
    assert.ok(!cruzaRetangulo(malha.nos.get(r.caminho[i - 1]), malha.nos.get(r.caminho[i]), central));
  }
});

// ---------- modo de visão ----------
test('escolherModo: campus mostra tudo; edifício e andar escondem os outros prédios', () => {
  const campus = escolherModo();
  assert.equal(campus.modo, 'campus');
  assert.ok(campus.visivel('vida', 2) && campus.visivel(null));

  const ed = escolherModo({ edificio: 'vida' });
  assert.equal(ed.modo, 'edificio');
  assert.ok(ed.visivel('vida', 2) && ed.visivel(null));
  assert.ok(!ed.visivel('central', 0));

  const andar = escolherModo({ andar: 'vida-2:1' });
  assert.deepEqual([andar.modo, andar.edificio, andar.nivel], ['andar', 'vida-2', 1]);
  assert.ok(andar.visivel('vida-2', 0) && andar.visivel('vida-2', 1) && andar.visivel(null));
  assert.ok(!andar.visivel('vida-2', 2), 'andar de cima tapa o andar em foco');
  assert.ok(!andar.visivel('vida', 0) && !andar.visivel('central', 1), 'outros prédios somem com o andar em foco');

  assert.throws(() => escolherModo({ andar: 'sem-nivel' }), TypeError);
});
