// Office campus: where each building and floor is, and the links between them.
// Pure module (no Three.js or DOM), tested with node --test in src/campus.test.ts.
// Scene units: x points east, z south, y up.
// Not used by office.js yet: the hookup starts at stage 3 of the campus plan.

const SLOTS: [number, number][] = [[0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1], [2, 0], [-2, 0]];

export const CAMPUS = Object.freeze({
  MAX_FLOORS: 3, // usable floors per building (antenna and water tank don't count)
  FH: 6, // height of a floor (same as FH in office.js)
  GAP: 3, // corridor width (same as GAP in office.js)
  MARGIN: 1, // facade thickness (same as MARGIN in office.js)
  PASSARELA_LEN: 18, // minimum gap between the facades of two neighboring buildings
  PASSARELA_LARG: 3,
  PORTA_FOLGA: 0.5, // distance from the door points to the facade (inside and outside)
  PATIO: Object.freeze({ size: 24, gap: 3 }), // courtyard south of Central, 3 units from the facade
  CENTRAL: Object.freeze({ id: 'central', nome: 'Central', fixo: Object.freeze(['recepcao', 'dep_diretoria', 'reuniao']) }),
  EXPANSAO: Object.freeze({ id: 'expansao', nome: 'Expansion' }),
  // (column, row) in multiples of the step: Central, North, East, West and then the expansion positions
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

/** Footprint of a floor (without the facade) for cell side C and the grid's row count, as in office.js. */
export function footprintOf(C, rows = 3) {
  const P = C + CAMPUS.GAP;
  return { sx: 3 * P - CAMPUS.GAP, sz: rows * P - CAMPUS.GAP, P };
}

/** Distance between neighboring building centers: footprint + facades + skybridge (52 with C = 8.6). */
export function campusStep({ sx, sz }) {
  return Math.ceil(Math.max(sx, sz) + 2 * CAMPUS.MARGIN + CAMPUS.PASSARELA_LEN);
}

/** Position number i; after the 8 fixed ones, grows in rows of 5 to the north. */
export function slotAt(i: number): readonly [number, number] {
  if (i < CAMPUS.SLOTS.length) return CAMPUS.SLOTS[i];
  const k = i - CAMPUS.SLOTS.length;
  return [(k % 5) - 2, -2 - Math.floor(k / 5)];
}

export function slotCenter([col, row]: readonly [number, number], step: number) {
  return { cx: col * step, cz: row * step };
}

/** Central always first (position 0); the other groups in state.grupos order. */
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
    if (item === 'recepcao') return [{ kind: 'recepcao', name: 'Reception', color: RECEPTION_COLOR, deptId: null }];
    if (item === 'reuniao') return [{ kind: 'reuniao', name: 'All-hands meeting', color: MEETING_COLOR, deptId: null }];
    const d = byId.get(item);
    return d ? [floorOfDept(d)] : [];
  });
}

/**
 * Spreads the departments over buildings, in state.departments order (no geometry).
 * Positions 0..n-1 are reserved for the groups; extra buildings ("<name> 2", Expansion) take the
 * next ones in the order they appear. Since a new department goes at the end of the list, nothing existing moves.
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
    // an unknown, empty or "central" group (Central is already full) goes to Expansion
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

/** The building's corridor lines (the same as hLines/vLines in office.js, shifted by the origin). */
function textLines(b, fp) {
  const rows = Math.round((fp.sz + CAMPUS.GAP) / fp.P), g = CAMPUS.GAP / 2;
  return {
    v: [b.ox + fp.P - g, b.ox + 2 * fp.P - g],
    h: Array.from({ length: rows - 1 }, (_, i) => b.oz + (i + 1) * fp.P - g),
  };
}

/** Opening on a face, always at the end of a corridor line (never inside a room). */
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

/** Street point (line between buildings, half a step from the center) right in front of the door. */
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
 * Campus layout from the state.
 * @param state { departments: [{ id, name, color, grupo }], grupos: [{ id, nome, fixo? }] }
 * @param footprint { sx, sz, P? } footprint of a floor (use footprintDe(C, rows))
 * @param opcoes { portasServico } extra doors on Central's ground floor (north, east, west)
 */
export function planCampus(state, footprint, { portasServico: serviceDoors = false } = {}) {
  if (!Array.isArray(state?.departments)) throw new TypeError('planCampus: state.departments must be a list');
  if (!(footprint?.sx > 0 && footprint?.sz > 0)) throw new TypeError('planCampus: footprint needs positive sx and sz');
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
 * Outdoor graph: streets (lines half a step between buildings, never crossing one),
 * doors, skybridges and the courtyard. Door and skybridge nodes keep the building and the entry point.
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
  const byX = new Map(), byZ = new Map(); // street line -> nodes on it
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
 * Shortest path with several origins and destinations. Each origin and destination has an extra cost
 * (e.g. the walk inside the building to that exit). Returns null if there is no path.
 * @returns { custo, caminho: [ids], origem, destino } | null
 */
export function dijkstra({ nos: nodeMap, arestas: edgeMap }, origins, destinations) {
  const verify = (listArr, displayName) => listArr.map(({ no, custo: costValue = 0 }) => {
    if (!(costValue >= 0)) throw new RangeError(`dijkstra: invalid cost at ${displayName} ${no}`);
    return { no, custo: costValue };
  }).filter(({ no }) => nodeMap.has(no));
  const dist = new Map(), prev = new Map(), done = new Set(), endAt = new Map();
  for (const { no, custo: pathCost } of verify(origins, 'origin')) if (pathCost < (dist.get(no) ?? Infinity)) dist.set(no, pathCost);
  for (const { no, custo: edgeCost } of verify(destinations, 'destination')) endAt.set(no, Math.min(endAt.get(no) ?? Infinity, edgeCost));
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
 * Campus view mode (owner's decision: other buildings disappear when a floor is in focus).
 * - campus: everything visible;
 * - edificio: only the chosen building (every floor) and the surroundings;
 * - andar: only the floor's building, from the ground floor up to the floor in focus, and the surroundings.
 * visivel(edificioId, level): edificioId null = surroundings (courtyard, streets, trees).
 */
export function chooseMode({ andar: floor = null, edificio: bldg = null } = {}) {
  const surroundings = (id) => id == null;
  if (floor != null) {
    const m = /^(.+):(\d+)$/.exec(String(floor));
    if (!m) throw new TypeError(`escolherModo: invalid floor key "${floor}" (expected "edificio:nivel")`);
    const id = m[1], tier = Number(m[2]);
    return { modo: 'andar', edificio: id, nivel: tier, visivel: (b, level = 0) => surroundings(b) || (b === id && level <= tier) };
  }
  if (bldg != null) return { modo: 'edificio', edificio: bldg, nivel: null, visivel: (b) => surroundings(b) || b === bldg };
  return { modo: 'campus', edificio: null, nivel: null, visivel: () => true };
}
