// Campus do escritório: onde fica cada edifício, cada andar e as ligações entre eles.
// Módulo puro (sem Three.js nem DOM), testado com node --test em src/campus.test.ts.
// Unidades do cenário: x para leste, z para o sul, y para cima.
// Ainda não é usado por office.js: a ligação começa na etapa 3 do plano do campus.

const SLOTS: [number, number][] = [[0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1], [2, 0], [-2, 0]];

export const CAMPUS = Object.freeze({
  MAX_FLOORS: 3, // andares ocupáveis por edifício (antena e caixa d'água não contam)
  FH: 6, // altura de um andar (igual a FH em office.js)
  GAP: 3, // largura do corredor (igual a GAP em office.js)
  MARGIN: 1, // espessura da fachada (igual a MARGIN em office.js)
  PASSARELA_LEN: 18, // vão mínimo entre as fachadas de dois edifícios vizinhos
  PASSARELA_LARG: 3,
  PORTA_FOLGA: 0.5, // distância dos pontos da porta até a fachada (por dentro e por fora)
  PATIO: Object.freeze({ size: 24, gap: 3 }), // pátio ao sul do Central, a 3 da fachada
  CENTRAL: Object.freeze({ id: 'central', nome: 'Central', fixo: Object.freeze(['recepcao', 'dep_diretoria', 'reuniao']) }),
  EXPANSAO: Object.freeze({ id: 'expansao', nome: 'Expansão' }),
  // (coluna, linha) em múltiplos do passo: Central, Norte, Leste, Oeste e depois as posições de expansão
  SLOTS: Object.freeze(SLOTS.map((s) => Object.freeze(s) as readonly [number, number])),
});

const RECEPTION_COLOR = '#94a3b8';
const MEETING_COLOR = '#6366f1';
const SERVICE_FACES = ['n', 'e', 'w'];
const OPPOSITE = { s: 'n', n: 's', e: 'w', w: 'e' };
const r2 = (n) => Math.round(n * 100) / 100;
const pt = (x, y, z) => ({ x, y, z });
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);

export const floorKey = (bldgId, level) => `${bldgId}:${level}`;

/** Base de um andar (sem a fachada) para o lado de célula C e o número de linhas da grade, como em office.js. */
export function footprintOf(C, rows = 3) {
  const P = C + CAMPUS.GAP;
  return { sx: 3 * P - CAMPUS.GAP, sz: rows * P - CAMPUS.GAP, P };
}

/** Distância entre centros de edifícios vizinhos: base + fachadas + passarela (52 com C = 8,6). */
export function campusStep({ sx, sz }) {
  return Math.ceil(Math.max(sx, sz) + 2 * CAMPUS.MARGIN + CAMPUS.PASSARELA_LEN);
}

/** Posição número i; depois das 8 fixas, cresce em fileiras de 5 ao norte. */
export function slotAt(i: number): readonly [number, number] {
  if (i < CAMPUS.SLOTS.length) return CAMPUS.SLOTS[i];
  const k = i - CAMPUS.SLOTS.length;
  return [(k % 5) - 2, -2 - Math.floor(k / 5)];
}

export function slotCenter([col, row]: readonly [number, number], step: number) {
  return { cx: col * step, cz: row * step };
}

/** Central sempre primeiro (posição 0); os demais grupos na ordem de state.grupos. */
function stateGroups(entries) {
  const validOnes = (Array.isArray(entries) ? entries : [])
    .filter((g) => g && typeof g.id === 'string' && g.id && g.id !== CAMPUS.EXPANSAO.id)
    .map((g) => ({ ...g, nome: g.nome || g.id }));
  const central = validOnes.find((g) => g.id === CAMPUS.CENTRAL.id);
  return [
    { ...CAMPUS.CENTRAL, ...central, fixo: central?.fixo ?? CAMPUS.CENTRAL.fixo },
    ...validOnes.filter((g) => g.id !== CAMPUS.CENTRAL.id),
  ];
}

const floorOfDept = (d) => ({ kind: 'dept', name: d.name, color: d.color, deptId: d.id });

function centralFloors(fixed, byId) {
  return fixed.flatMap((item) => {
    if (item === 'recepcao') return [{ kind: 'recepcao', name: 'Recepção', color: RECEPTION_COLOR, deptId: null }];
    if (item === 'reuniao') return [{ kind: 'reuniao', name: 'Reunião geral', color: MEETING_COLOR, deptId: null }];
    const d = byId.get(item);
    return d ? [floorOfDept(d)] : [];
  });
}

/**
 * Distribui os departamentos em edifícios, na ordem de state.departments (sem geometria).
 * Posições 0..n-1 ficam reservadas para os grupos; edifícios extras ("<nome> 2", Expansão) pegam as
 * seguintes na ordem em que aparecem. Como departamento novo entra no fim da lista, nada que já existe se move.
 */
function distribute(departmentList, groupList) {
  const [central, ...topics] = groupList;
  const indexById = new Map(departmentList.map((d) => [d.id, d]));
  const fixedFloors = new Set(central.fixo);
  const bldgs = [{ grupo: central.id, id: central.id, name: central.nome, slotIndex: 0, andares: centralFloors(central.fixo, indexById) }];
  const openItems = new Map(), howMany = new Map();
  let nextSlot = groupList.length;
  for (const d of departmentList) {
    if (fixedFloors.has(d.id)) continue;
    // grupo desconhecido, vazio ou "central" (que já está cheio) vai para a Expansão
    const g = topics.find((x) => x.id === d.grupo) ?? CAMPUS.EXPANSAO;
    let b = openItems.get(g.id);
    if (!b || b.andares.length >= CAMPUS.MAX_FLOORS) {
      const n = (howMany.get(g.id) ?? 0) + 1;
      howMany.set(g.id, n);
      const reserved = g !== CAMPUS.EXPANSAO && n === 1;
      b = {
        grupo: g.id,
        id: n === 1 ? g.id : `${g.id}-${n}`,
        name: n === 1 ? g.nome : `${g.nome} ${n}`,
        slotIndex: reserved ? groupList.indexOf(g) : nextSlot++,
        andares: [],
      };
      openItems.set(g.id, b);
      bldgs.push(b);
    }
    b.andares.push(floorOfDept(d));
  }
  return bldgs;
}

function place(b, fp, step) {
  const slot = slotAt(b.slotIndex);
  const { cx, cz } = slotCenter(slot, step);
  const ox = cx - fp.sx / 2, oz = cz - fp.sz / 2, m = CAMPUS.MARGIN;
  return { ...b, slot, cx, cz, ox, oz, x0: ox - m, x1: ox + fp.sx + m, z0: oz - m, z1: oz + fp.sz + m };
}

/** Linhas de corredor do edifício (as mesmas de hLines/vLines em office.js, deslocadas pela origem). */
function textLines(b, fp) {
  const rows = Math.round((fp.sz + CAMPUS.GAP) / fp.P), g = CAMPUS.GAP / 2;
  return {
    v: [b.ox + fp.P - g, b.ox + 2 * fp.P - g],
    h: Array.from({ length: rows - 1 }, (_, i) => b.oz + (i + 1) * fp.P - g),
  };
}

/** Abertura numa face, sempre na ponta de uma linha de corredor (nunca dentro de uma sala). */
function opening(b, face, y, index, fp) {
  const f = CAMPUS.PORTA_FOLGA, m = CAMPUS.MARGIN, L = textLines(b, fp);
  if (face === 's' || face === 'n') {
    const x = L.v[Math.min(index, L.v.length - 1)];
    const [zi, zo] = face === 's' ? [b.oz + fp.sz - f, b.oz + fp.sz + m + f] : [b.oz + f, b.oz - m - f];
    return { face, y, line: ['v', x], inner: pt(x, y, zi), outer: pt(x, y, zo) };
  }
  const z = L.h[Math.min(index, L.h.length - 1)];
  const [xi, xo] = face === 'e' ? [b.ox + fp.sx - f, b.ox + fp.sx + m + f] : [b.ox + f, b.ox - m - f];
  return { face, y, line: ['h', z], inner: pt(xi, y, z), outer: pt(xo, y, z) };
}

/** Ponto da rua (linha entre edifícios, a meio passo do centro) logo em frente à porta. */
function withStreet(door, b, h) {
  const { x, z } = door.outer;
  const street = { s: pt(x, 0, b.cz + h), n: pt(x, 0, b.cz - h), e: pt(b.cx + h, 0, z), w: pt(b.cx - h, 0, z) }[door.face];
  return { ...door, street };
}

function faceTowardCentral([col, row]) {
  if (Math.abs(col) + Math.abs(row) !== 1) return null;
  if (row !== 0) return row === -1 ? 's' : 'n';
  return col === 1 ? 'w' : 'e';
}

function assembleBuilding(b, central, fp, h, service) {
  const { andares: floorList, ...rest } = b;
  const floors = floorList.map((a, level) => ({ ...a, level, key: floorKey(b.id, level), y: level * CAMPUS.FH, copa: level === 0 }));
  const faces = ['s', ...(service ? SERVICE_FACES : [])];
  const doors = faces.map((face) => withStreet(opening(b, face, 0, 0, fp), b, h));
  const face = b === central ? null : faceTowardCentral(b.slot);
  const hasFirst = floorList.length >= 2 && central.andares.length >= 2;
  if (!face || !hasFirst) return { ...rest, floors, portas: doors, ponte: null };
  const i = face === 's' || face === 'n' ? 1 : 0;
  const a = opening(b, face, CAMPUS.FH, i, fp), c = opening(central, OPPOSITE[face], CAMPUS.FH, i, fp);
  const bridge = { face, y: CAMPUS.FH, line: a.line, inner: a.inner, outer: a.outer, cInner: c.inner, cOuter: c.outer };
  return { ...rest, floors, portas: doors, ponte: bridge };
}

function boxOf(buildings, patio) {
  const half = patio.size / 2;
  const xs = [...buildings.flatMap((b) => [b.x0, b.x1]), patio.cx - half, patio.cx + half];
  const zs = [...buildings.flatMap((b) => [b.z0, b.z1]), patio.cz - half, patio.cz + half];
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/**
 * Layout do campus a partir do estado.
 * @param state { departments: [{ id, name, color, grupo }], grupos: [{ id, nome, fixo? }] }
 * @param footprint { sx, sz, P? } base de um andar (use footprintDe(C, rows))
 * @param opcoes { portasServico } portas extras no térreo do Central (norte, leste, oeste)
 */
export function planCampus(state, footprint, { portasServico: serviceDoors = false } = {}) {
  if (!Array.isArray(state?.departments)) throw new TypeError('planCampus: state.departments precisa ser uma lista');
  if (!(footprint?.sx > 0 && footprint?.sz > 0)) throw new TypeError('planCampus: footprint precisa de sx e sz positivos');
  const fp = { sx: footprint.sx, sz: footprint.sz, P: footprint.P ?? (footprint.sx + CAMPUS.GAP) / 3 };
  const step = campusStep(fp), h = step / 2;
  const listArr = distribute(state.departments, stateGroups(state.grupos)).map((b) => place(b, fp, step));
  const central = listArr[0];
  const buildings = listArr.map((b) => assembleBuilding(b, central, fp, h, serviceDoors && b === central));
  const walkways = buildings
    .filter((b) => b.ponte)
    .map((b) => ({ de: b.id, para: central.id, y: CAMPUS.FH, a: b.ponte.outer, b: b.ponte.cOuter, largura: CAMPUS.PASSARELA_LARG }));
  const { size, gap } = CAMPUS.PATIO;
  const patio = { cx: central.cx, cz: central.z1 + gap + size / 2, size };
  return { step, footprint: fp, buildings, passarelas: walkways, patio, bbox: boxOf(buildings, patio) };
}

/**
 * Grafo do lado de fora: ruas (linhas a meio passo entre os edifícios, que nunca cruzam um prédio),
 * portas, passarelas e o pátio. Nós de porta e de passarela guardam o edifício e o ponto de entrada.
 * @returns { nos: Map<id, {id,x,y,z,edificio?,entrada?}>, arestas: Map<id, [{para, custo}]> }
 */
export function buildMesh(campus) {
  const nodes = new Map(), edges = new Map();
  const no = (id, p, extra = {}) => {
    if (!nodes.has(id)) { nodes.set(id, { id, x: p.x, y: p.y, z: p.z, ...extra }); edges.set(id, []); }
    return id;
  };
  const turnOn = (a, b) => {
    const cost = distance(nodes.get(a), nodes.get(b));
    edges.get(a).push({ para: b, custo: cost });
    edges.get(b).push({ para: a, custo: cost });
  };
  const streetId = (x, z) => `rua:${r2(x)}:${r2(z)}`;
  const byX = new Map(), byZ = new Map(); // linha de rua -> nós sobre ela
  const mark = (lookup, k, id) => lookup.set(r2(k), new Set([...(lookup.get(r2(k)) ?? []), id]));
  const h = campus.step / 2;
  const xs = [...new Set(campus.buildings.flatMap((b) => [r2(b.cx - h), r2(b.cx + h)]))];
  const zs = [...new Set(campus.buildings.flatMap((b) => [r2(b.cz - h), r2(b.cz + h)]))];
  for (const x of xs) for (const z of zs) {
    const id = no(streetId(x, z), pt(x, 0, z));
    mark(byX, x, id);
    mark(byZ, z, id);
  }
  const central = campus.buildings[0];
  for (const b of campus.buildings) {
    b.portas.forEach((p, j) => {
      const doorway = no(`${b.id}:porta${j}`, p.outer, { edificio: b.id, entrada: p.inner });
      const road = no(streetId(p.street.x, p.street.z), p.street);
      turnOn(doorway, road);
      if (p.face === 's' || p.face === 'n') mark(byZ, p.street.z, road); else mark(byX, p.street.x, road);
    });
    if (b.ponte) {
      const a = no(`${b.id}:ponte`, b.ponte.outer, { edificio: b.id, entrada: b.ponte.inner });
      const c = no(`${central.id}:ponte:${b.id}`, b.ponte.cOuter, { edificio: central.id, entrada: b.ponte.cInner });
      turnOn(a, c);
    }
  }
  const chain = (ids, axis) => {
    const ord = [...ids].sort((a, b) => nodes.get(a)[axis] - nodes.get(b)[axis]);
    for (let i = 1; i < ord.length; i++) turnOn(ord[i - 1], ord[i]);
  };
  for (const ids of byZ.values()) chain(ids, 'x');
  for (const ids of byX.values()) chain(ids, 'z');
  const s = central.portas[0].street;
  turnOn(no('patio', pt(campus.patio.cx, 0, campus.patio.cz)), streetId(s.x, s.z));
  return { nos: nodes, arestas: edges };
}

/**
 * Menor caminho com várias origens e vários destinos. Cada origem e cada destino tem um custo extra
 * (ex.: o trajeto por dentro do prédio até aquela saída). Devolve null se não houver caminho.
 * @returns { custo, caminho: [ids], origem, destino } | null
 */
export function dijkstra({ nos: nodeMap, arestas: edgeMap }, origins, destinations) {
  const verify = (listArr, displayName) => listArr.map(({ no, custo: costValue = 0 }) => {
    if (!(costValue >= 0)) throw new RangeError(`dijkstra: custo inválido na ${displayName} ${no}`);
    return { no, custo: costValue };
  }).filter(({ no }) => nodeMap.has(no));
  const dist = new Map(), prev = new Map(), done = new Set(), endAt = new Map();
  for (const { no, custo: pathCost } of verify(origins, 'origem')) if (pathCost < (dist.get(no) ?? Infinity)) dist.set(no, pathCost);
  for (const { no, custo: edgeCost } of verify(destinations, 'destino')) endAt.set(no, Math.min(endAt.get(no) ?? Infinity, edgeCost));
  let bestOption = null;
  for (;;) {
    let current = null, d = Infinity;
    for (const [id, v] of dist) if (!done.has(id) && v < d) { current = id; d = v; }
    if (current === null || (bestOption && d >= bestOption.custo)) break;
    done.add(current);
    if (endAt.has(current) && (!bestOption || d + endAt.get(current) < bestOption.custo)) bestOption = { custo: d + endAt.get(current), destino: current };
    for (const { para: neighbor, custo: edgeCost } of edgeMap.get(current) ?? []) {
      if (d + edgeCost < (dist.get(neighbor) ?? Infinity)) { dist.set(neighbor, d + edgeCost); prev.set(neighbor, current); }
    }
  }
  if (!bestOption) return null;
  const relPath = [];
  for (let id = bestOption.destino; id !== undefined; id = prev.get(id)) relPath.unshift(id);
  return { custo: bestOption.custo, caminho: relPath, origem: relPath[0], destino: bestOption.destino };
}

/**
 * Modo de visão do campus (decisão do dono: outros prédios somem quando um andar está em foco).
 * - campus: tudo visível;
 * - edificio: só o edifício escolhido (todos os andares) e o entorno;
 * - andar: só o edifício do andar, do térreo até o andar em foco, e o entorno.
 * visivel(edificioId, level): edificioId null = entorno (pátio, ruas, árvores).
 */
export function chooseMode({ andar: floor = null, edificio: bldg = null } = {}) {
  const surroundings = (id) => id == null;
  if (floor != null) {
    const m = /^(.+):(\d+)$/.exec(String(floor));
    if (!m) throw new TypeError(`escolherModo: chave de andar inválida "${floor}" (esperado "edificio:nivel")`);
    const id = m[1], tier = Number(m[2]);
    return { modo: 'andar', edificio: id, nivel: tier, visivel: (b, level = 0) => surroundings(b) || (b === id && level <= tier) };
  }
  if (bldg != null) return { modo: 'edificio', edificio: bldg, nivel: null, visivel: (b) => surroundings(b) || b === bldg };
  return { modo: 'campus', edificio: null, nivel: null, visivel: () => true };
}
