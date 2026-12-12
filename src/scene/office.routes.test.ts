// Rotas dentro de um edifício (etapa 3 do campus). Rodar com: node --test
// Compara o roteamento de office.js com uma cópia fiel da versão da torre (antes do campus),
// para garantir que a origem por edifício não mudou nenhum trajeto dentro de um prédio na origem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Office } from './office.ts';

const GAP = 3;
const FH = 6;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Office sem tela (Object.create, sem construtor): só células e módulo, o bastante para as rotas. */
function fakeOffice({ C = 8.6, salasPorAndar: roomsPerFloor }) {
  const o = Object.create(Office.prototype);
  o.C = C;
  o.cells = new Map();
  const P = C + GAP;
  let rows = 3;
  roomsPerFloor.forEach((n, floor) => {
    const y = floor * FH;
    const slots = o.slotsFor(n);
    for (let k = 0; k < n; k++) {
      const [col, row] = slots[k];
      rows = Math.max(rows, row + 1);
      const key = `a${floor}s${k}`;
      o.cells.set(key, { key, col, row, x: col * P, y, z: row * P, side: Office.sideOf(col, row) });
    }
  });
  o.grid = { cols: 3, rows, floors: roomsPerFloor.length };
  return o;
}

/** Cópia da rota da torre (office.js antes da etapa 3), usada como referência. */
function towerRoute(o) {
  const P = o.C + GAP;
  const hLines = Array.from({ length: o.grid.rows - 1 }, (_, i) => (i + 1) * P - GAP / 2);
  const vLines = [P - GAP / 2, 2 * P - GAP / 2];
  const elevator = (y) => {
    const x = P + o.C / 2;
    return { out: V(x, y, 2 * P - GAP / 2), in: V(x, y, P + o.C - 1.3), line: ['h', 2 * P - GAP / 2] };
  };
  const lineOf = (p) => {
    for (const h of hLines) if (Math.abs(p.z - h) < 0.8) return ['h', h];
    for (const v of vLines) if (Math.abs(p.x - v) < 0.8) return ['v', v];
    return null;
  };
  const near = (list, p, q) => list.reduce((best, v) => (Math.abs(p - v) + Math.abs(q - v) < Math.abs(p - best) + Math.abs(q - best) ? v : best));
  const corridorPath = (a, la, b, lb) => {
    const y = a.y, out = [];
    if (la[0] === lb[0] && Math.abs(la[1] - lb[1]) < 0.01) {
      // mesmo corredor: reto
    } else if (la[0] !== lb[0]) {
      const [h, v] = la[0] === 'h' ? [la[1], lb[1]] : [lb[1], la[1]];
      out.push(V(v, y, h));
    } else if (la[0] === 'h') {
      const v = near(vLines, a.x, b.x);
      out.push(V(v, y, la[1]), V(v, y, lb[1]));
    } else {
      const h = near(hLines, a.z, b.z);
      out.push(V(la[1], y, h), V(lb[1], y, h));
    }
    out.push(b.clone());
    return out;
  };
  return (from, to) => {
    const a = o.cellOfPoint(from), b = o.cellOfPoint(to);
    if (a && a === b) return [to.clone()];
    const pts = [];
    let cur = from.clone(), line = lineOf(from);
    if (a) {
      const d = o.doorInfo(a);
      pts.push(d.inner, d.outer);
      cur = d.outer;
      line = d.line;
    }
    const leg = (target, tline) => {
      if (line && tline) pts.push(...corridorPath(cur, line, target, tline));
      else pts.push(target.clone());
      cur = target;
      line = tline;
    };
    if (Math.abs(cur.y - to.y) > 0.01) {
      const e1 = elevator(cur.y), e2 = elevator(to.y);
      leg(e1.out, e1.line);
      pts.push(e1.in, e2.in, e2.out);
      cur = e2.out;
      line = e2.line;
    }
    if (b) {
      const d = o.doorInfo(b);
      leg(d.outer, d.line);
      pts.push(d.inner, to.clone());
    } else leg(to.clone(), lineOf(to));
    return pts;
  };
}

/** Pontos de teste: centro de cada sala, duas cadeiras e a frente do elevador de cada andar. */
function points(o) {
  const entries = [];
  for (const c of o.cells.values()) entries.push(V(c.x + o.C / 2, c.y, c.z + o.C / 2), o.seatPos(c, 0), o.seatPos(c, 3));
  for (let floorNum = 0; floorNum < o.grid.floors; floorNum++) entries.push(towerRoute(o) && V(o.C + GAP + o.C / 2, floorNum * FH, 2 * (o.C + GAP) - GAP / 2));
  return entries;
}

const CASES = [
  { nome: 'torre de 10 andares, grade 3x3', C: 8.6, salasPorAndar: [3, 1, 2, 4, 5, 8, 1, 2, 3, 3] },
  { nome: 'andar com 10 salas (grade com 4 linhas)', C: 8.6, salasPorAndar: [3, 10, 2] },
  { nome: 'salas maiores (C = 11,9)', C: 11.9, salasPorAndar: [8, 2, 5] },
];

for (const testCase of CASES) {
  test(`route igual à da torre: ${testCase.nome}`, () => {
    const o = fakeOffice(testCase);
    const older = towerRoute(o);
    const ps = points(o);
    let compared = 0;
    for (const from of ps) {
      for (const to of ps) {
        const created = o.route(from.clone(), to.clone()).map((p) => p.toArray());
        const stale = older(from.clone(), to.clone()).map((p) => p.toArray());
        assert.deepEqual(created, stale, `rota diferente de ${from.toArray()} para ${to.toArray()}`);
        compared++;
      }
    }
    assert.ok(compared > 100);
  });
}
