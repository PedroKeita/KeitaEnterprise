// Montagem pura do campus: prédios, andares, salas, portas e rotas. Sem Three.js (o 2D e o Painel usam o mesmo).
import { planCampus, footprintOf, buildMesh, dijkstra } from '../scene/campus.ts';

export const GAP = 3; // largura dos corredores
export const FH = 6; // altura de cada andar

/** Ponto simples (x, y, z) com o pouco de vetor que as rotas precisam. */
export class Vec3 {
  x: number; y: number; z: number;
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  clone() { return new Vec3(this.x, this.y, this.z); }
  add(v: { x: number; y: number; z: number }) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  distanceTo(v: { x: number; y: number; z: number }) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  toArray(): [number, number, number] { return [this.x, this.y, this.z]; }
}
export type Point = { x: number; y: number; z: number };
export const vec = (x: number, y: number, z: number) => new Vec3(x, y, z);
const toVec = (p: Point) => vec(p.x, p.y, p.z);
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Sala da chefia do departamento quando o agente não tem sala própria. */
export function cellKey(agent, state) {
  return agent.roomId && state.rooms?.some((r) => r.id === agent.roomId) ? agent.roomId : `chefia:${agent.departmentId}`;
}

/** Profundidade das salas: cresce com a sala mais cheia (2 mesas por fileira). */
export function roomDepth(state) {
  const perCell = new Map();
  for (const a of state.agents) {
    const k = cellKey(a, state);
    perCell.set(k, (perCell.get(k) ?? 0) + 1);
  }
  const maxRows = Math.max(2, ...[...perCell.values()].map((n) => Math.ceil(n / 2)));
  return { maxRows, D: Math.max(7, 1.6 + maxRows * 3.3 + 0.4) };
}

export class Layout {
  // Ao redor do núcleo (col 1, row 1), as salas ocupam estas posições, na ordem.
  static SLOTS = [[1, 0], [0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2], [1, 2]];
  C = 8.6;
  cells = new Map<string, any>();
  buildings: any[] = null;
  mesh: any = null;
  campus: any = null;
  grid: any = null;
  size: any = null;
  holes = new Map<string, any[]>();
  floors: any[] = [];
  /** Por andar: as salas e os espaços vazios (viram reunião ou lounge), na ordem de construção. */
  floorPlans: { b: any; f: any; cells: any[]; empties: any[] }[] = [];
  pantrySpots: Record<string, Vec3[]> = {};

  get P() { return this.C + GAP; }

  slotsFor(n) {
    const s = [...Layout.SLOTS];
    for (let r = 3; s.length < n; r++) for (let c = 0; c < 3; c++) s.push([c, r]);
    return s;
  }
  static sideOf(col, row) {
    if (row === 0) return 's';
    if (row === 1) return col === 0 ? 'e' : 'w';
    return 'n';
  }
  origin(cell) { return vec(cell.x, cell.y, cell.z); }

  /** Porta da sala: ponto de dentro, ponto no meio do corredor e a linha do corredor. */
  doorInfo(cell) {
    const C = this.C, cx = cell.x + C / 2, cz = cell.z + C / 2, y = cell.y, h = GAP / 2;
    switch (cell.side) {
      case 'n': return { inner: vec(cx, y, cell.z + 0.9), outer: vec(cx, y, cell.z - h), line: ['h', cell.z - h] };
      case 'e': return { inner: vec(cell.x + C - 0.9, y, cz), outer: vec(cell.x + C + h, y, cz), line: ['v', cell.x + C + h] };
      case 'w': return { inner: vec(cell.x + 0.9, y, cz), outer: vec(cell.x - h, y, cz), line: ['v', cell.x - h] };
      default: return { inner: vec(cx, y, cell.z + C - 0.9), outer: vec(cx, y, cell.z + C + h), line: ['h', cell.z + C + h] };
    }
  }
  /** Elevador no núcleo: "out" é a frente dele no corredor, "in" é dentro da cabine. */
  elevator(y, b = this.b0) {
    const P = this.P, x = b.ox + P + this.C / 2, zl = b.oz + 2 * P - GAP / 2;
    return { out: vec(x, y, zl), in: vec(x, y, b.oz + P + this.C - 1.3), line: ['h', zl] };
  }
  /** Edifício padrão (torre única na origem): usado sem campus (testes) e como reserva. */
  get b0() { return this.buildings?.[0] ?? { id: '_', ox: 0, oz: 0, rows: this.grid?.rows ?? 3 }; }
  bOf(id) { return this.buildings?.find((b) => b.id === id) ?? this.b0; }
  /** Linhas dos corredores de um edifício (horizontais h e verticais v), em coordenadas absolutas. */
  linesOf(b = this.b0) {
    const P = this.P;
    return {
      h: Array.from({ length: (b.rows ?? this.grid.rows) - 1 }, (_, i) => b.oz + (i + 1) * P - GAP / 2),
      v: [b.ox + P - GAP / 2, b.ox + 2 * P - GAP / 2],
    };
  }
  /** Edifício que contém o ponto (com a fachada), ou null se o ponto está do lado de fora. */
  buildingOf(p: Point) {
    if (!this.buildings) return this.b0;
    return this.buildings.find((b) => p.x >= b.x0 - 0.2 && p.x <= b.x1 + 0.2 && p.z >= b.z0 - 0.2 && p.z <= b.z1 + 0.2) ?? null;
  }
  lineOf(p: Point, net = this.linesOf()) {
    for (const h of net.h) if (Math.abs(p.z - h) < 0.8) return ['h', h];
    for (const v of net.v) if (Math.abs(p.x - v) < 0.8) return ['v', v];
    return null;
  }
  /** Caminho pelos corredores de a (na linha la) até b (na linha lb). */
  corridorPath(a: Vec3, la, b: Vec3, lb, net = this.linesOf()) {
    const y = a.y, out: Vec3[] = [];
    const near = (list, p, q) => list.reduce((best, v) => (Math.abs(p - v) + Math.abs(q - v) < Math.abs(p - best) + Math.abs(q - best) ? v : best));
    if (la[0] === lb[0] && Math.abs(la[1] - lb[1]) < 0.01) {
      // mesmo corredor: reto
    } else if (la[0] !== lb[0]) {
      const [h, v] = la[0] === 'h' ? [la[1], lb[1]] : [lb[1], la[1]];
      out.push(vec(v, y, h));
    } else if (la[0] === 'h') {
      const v = near(net.v, a.x, b.x);
      out.push(vec(v, y, la[1]), vec(v, y, lb[1]));
    } else {
      const h = near(net.h, a.z, b.z);
      out.push(vec(la[1], y, h), vec(lb[1], y, h));
    }
    out.push(b.clone());
    return out;
  }
  deskPos(cell, k) { return vec(cell.x + this.C / 2 - 2 + (k % 2) * 4, cell.y, cell.z + 1.8 + Math.floor(k / 2) * 3.3); }
  seatPos(cell, k) { return this.deskPos(cell, k).add(vec(0, 0, 1.05)); }
  cellOfPoint(p: Point) {
    for (const c of this.cells.values()) {
      if (Math.abs(p.y - c.y) < 1 && p.x >= c.x - 0.1 && p.x <= c.x + this.C + 0.1 && p.z >= c.z - 0.1 && p.z <= c.z + this.C + 0.1) return c;
    }
    return null;
  }
  /** Rota por dentro de um edifício: corredores, elevador e portas das salas. */
  routeInside(b, fromP: Point, toP: Point): Vec3[] {
    const from = toVec(fromP), to = toVec(toP);
    const net = this.linesOf(b);
    const a = this.cellOfPoint(from), c = this.cellOfPoint(to);
    if (a && a === c) return [to.clone()];
    const pts: Vec3[] = [];
    let cur = from.clone(), line = this.lineOf(from, net);
    if (a) {
      const d = this.doorInfo(a);
      pts.push(d.inner, d.outer);
      cur = d.outer;
      line = d.line;
    }
    const leg = (target: Vec3, tline) => {
      if (line && tline) pts.push(...this.corridorPath(cur, line, target, tline, net));
      else pts.push(target.clone());
      cur = target;
      line = tline;
    };
    if (Math.abs(cur.y - to.y) > 0.01) {
      // pega o elevador: vai até ele, entra, sobe/desce e sai no andar certo
      const e1 = this.elevator(cur.y, b), e2 = this.elevator(to.y, b);
      leg(e1.out, e1.line);
      pts.push(e1.in, e2.in, e2.out);
      cur = e2.out;
      line = e2.line;
    }
    if (c) {
      const d = this.doorInfo(c);
      leg(d.outer, d.line);
      pts.push(d.inner, to.clone());
    } else leg(to.clone(), this.lineOf(to, net));
    return pts;
  }
  /** Rota no campus: dentro do mesmo prédio, ou sai por uma porta/passarela, segue pelas calçadas e entra no outro. */
  route(fromP: Point, toP: Point): Vec3[] {
    const from = toVec(fromP), to = toVec(toP);
    if (!this.buildings || !this.mesh) return this.routeInside(this.b0, from, to);
    const ba = this.buildingOf(from), bb = this.buildingOf(to);
    if (ba && ba === bb) return this.routeInside(ba, from, to);
    const comp = (start, pts) => pts.reduce((s, q, i) => s + q.distanceTo(i ? pts[i - 1] : start), 0);
    const nodes: any[] = [...this.mesh.nos.values()];
    const endpointsOf = (b, p, leaving) => {
      if (!b) {
        // fora dos prédios (pátio, calçada): liga no ponto de calçada mais próximo
        const d = (x) => Math.hypot(x.x - p.x, x.z - p.z);
        const n = nodes.filter((x) => !x.edificio && x.y < 0.5).reduce((m, x) => (d(x) < d(m) ? x : m));
        return [{ no: n.id, custo: d(n), pts: [] }];
      }
      return nodes.filter((x) => x.edificio === b.id).map((x) => {
        const inner = vec(x.entrada.x, x.entrada.y, x.entrada.z);
        const pts = leaving ? this.routeInside(b, p, inner) : this.routeInside(b, inner, p);
        return { no: x.id, custo: comp(leaving ? p : inner, pts), pts, inner };
      });
    };
    const startIdx = endpointsOf(ba, from, true), endAt = endpointsOf(bb, to, false);
    const r = dijkstra(this.mesh, startIdx, endAt);
    if (!r) return this.routeInside(ba ?? bb ?? this.b0, from, to);
    const o = startIdx.find((x) => x.no === r.origem), d: any = endAt.find((x) => x.no === r.destino);
    const halfway = r.caminho.map((id) => { const n = this.mesh.nos.get(id); return vec(n.x, n.y, n.z); });
    return [...o.pts, ...halfway, ...(bb ? [d.inner.clone(), ...d.pts] : [to.clone()])];
  }
  /** Lugares em fileiras na sala de reunião (quem é mais importante fica na frente). */
  meetingSpots(n) {
    const cell = this.cells.get('reuniao');
    if (!cell) return [];
    // cabe todo mundo dentro da sala: até 8 por fileira, espaçamento encolhe se precisar
    const C = this.C, perRow = Math.max(3, Math.min(8, n)), rows = Math.ceil(n / perRow);
    const gx = Math.min(1.15, (C - 1) / perRow), gz = Math.min(1.15, (C - 4.2) / Math.max(1, rows));
    const spots: Vec3[] = [];
    for (let k = 0; k < n; k++) {
      const row = Math.floor(k / perRow), col = k % perRow;
      const inRow = Math.min(perRow, n - row * perRow);
      const x = C / 2 + (col - (inRow - 1) / 2) * gx;
      spots.push(vec(cell.x + x, cell.y, cell.z + 3.4 + row * gz));
    }
    return spots;
  }
  /** Onde o CEO fica na reunião (palco). */
  meetingStage() {
    const cell = this.cells.get('reuniao');
    return cell ? vec(cell.x + this.C / 2, cell.y, cell.z + 1.3) : null;
  }

  /** Monta o campus inteiro para o estado da empresa. D = profundidade mínima das salas (roomDepth). */
  static build(state, D: number): Layout {
    const L = new Layout();
    L.C = Math.max(8.6, D);
    const P = L.P;
    const byId = new Map(state.departments.map((d) => [d.id, d]));
    const roomsOf = (d) => [
      { key: `chefia:${d.id}`, name: d.id === 'dep_diretoria' ? d.name : `${d.name} · Chefia`, deptId: d.id, roomId: null },
      ...(state.rooms ?? []).filter((r) => r.departmentId === d.id).map((r) => ({ key: r.id, name: r.name, deptId: d.id, roomId: r.id })),
    ];
    const cellsOf = (b, f) => {
      const cells: any[] = f.kind === 'dept' ? roomsOf(byId.get(f.deptId))
        : f.kind === 'reuniao' ? [{ key: 'reuniao', reuniao: true, deptId: null }]
        : [{ key: 'recepcao', recepcao: true, name: 'Recepção', deptId: null }];
      if (f.copa) cells.splice(1, 0, { key: `copa:${b.id}`, copa: true, deptId: null }); // uma copa no térreo de cada prédio
      return cells;
    };
    // a grade precisa de linhas para o andar mais cheio; depois o campus é montado com essa base
    let gridRows = 3;
    for (const b of planCampus(state, footprintOf(L.C, 3)).buildings) for (const f of b.floors) {
      const n = cellsOf(b, f).length;
      gridRows = Math.max(gridRows, ...L.slotsFor(n).slice(0, n).map(([, row]) => row + 1));
    }
    const campus = planCampus(state, footprintOf(L.C, gridRows));
    L.campus = campus;
    L.buildings = campus.buildings.map((b) => ({ ...b, rows: gridRows }));
    L.mesh = buildMesh({ ...campus, buildings: L.buildings });
    L.grid = { cols: 3, rows: gridRows, floors: Math.max(1, ...L.buildings.map((b) => b.floors.length)) };
    L.size = { x: 3 * P - GAP, z: gridRows * P - GAP };
    // aberturas nas fachadas: portas no térreo e as duas pontas de cada passarela
    const OPPOSITE = { s: 'n', n: 's', e: 'w', w: 'e' };
    const hole = (bid, face, y, p) => {
      const b = L.bOf(bid);
      const u = face === 's' || face === 'n' ? p.x - b.ox : p.z - b.oz;
      L.holes.set(bid, [...(L.holes.get(bid) ?? []), { face, y, u }]);
    };
    const central = L.buildings[0];
    for (const b of L.buildings) {
      for (const pt of b.portas) hole(b.id, pt.face, 0, pt.inner);
      if (b.ponte) { hole(b.id, b.ponte.face, FH, b.ponte.inner); hole(central.id, OPPOSITE[b.ponte.face], FH, b.ponte.cInner); }
    }
    for (const b of L.buildings) {
      for (const f of b.floors) {
        const y = f.y;
        L.floors.push({ key: f.key, index: f.level, level: f.level, y, name: f.name, color: f.color, deptId: f.deptId, b: b.id, bname: b.name });
        const cells = cellsOf(b, f);
        const slots = L.slotsFor(cells.length);
        cells.forEach((c, k) => {
          const [col, row] = slots[k];
          Object.assign(c, { col, row, x: b.ox + col * P, y, z: b.oz + row * P, b: b.id, color: f.color, side: Layout.sideOf(col, row) });
          L.cells.set(c.key, c);
          if (c.copa) L.pantrySpots[c.b ?? '_'] = L.pantrySpotsOf(c);
        });
        // espaços vazios viram sala de reunião ou lounge
        const used = new Set(cells.map((c) => `${c.col},${c.row}`));
        const empties = [];
        for (let row = 0; row < gridRows; row++) {
          for (let col = 0; col < 3; col++) {
            if ((col === 1 && row === 1) || used.has(`${col},${row}`)) continue;
            const kind = hash(`${f.key}${col}${row}`) % 2 ? 'reuniao' : 'lounge';
            empties.push({ col, row, x: b.ox + col * P, y, z: b.oz + row * P, b: b.id, color: f.color, side: Layout.sideOf(col, row), kind });
          }
        }
        L.floorPlans.push({ b, f, cells, empties });
      }
    }
    return L;
  }

  /** Pontos onde os agentes param na copa (café). */
  pantrySpotsOf(cell) {
    const C = this.C, o = this.origin(cell);
    return [
      vec(1.2, 0, 1.6), vec(2.8, 0, 1.7),
      vec(C - 4.2, 0, C / 2 + 0.3), vec(C - 1, 0, C / 2 + 0.3),
      vec(C - 2.6, 0, C / 2 + 1.9), vec(C - 2.6, 0, C / 2 - 1.3),
    ].map((p) => p.add(o));
  }
}

/** Assinatura do que muda o layout (departamentos, salas, agentes e lotação). Igual = não precisa remontar. */
export function layoutSignature(state): string {
  const { maxRows } = roomDepth(state);
  return JSON.stringify([
    maxRows,
    state.departments.map((d) => [d.id, d.name, d.color, d.grupo]),
    (state.grupos ?? []).map((g) => [g.id, g.nome]),
    (state.rooms ?? []).map((r) => [r.id, r.name, r.departmentId]),
    state.agents.map((a) => [a.id, a.name, a.departmentId, a.roomId, a.rank]),
  ]);
}
