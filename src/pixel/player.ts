// Modo jogável do 2D: paredes do andar (com o vão das portas) e o movimento do seu personagem com colisão.
// Puro (sem DOM): dá para testar no Node.
import { GAP, type Layout } from '../app/layout.ts';

export interface Rect { x: number; z: number; w: number; d: number }
export const WALL = 0.3; // espessura da parede
export const DOOR = 1.8; // largura do vão da porta
export const PLAYER_R = 0.32; // meia largura do personagem
export const PLAYER_SPEED = 3.2;

/** Caixa (sala, sala vazia ou núcleo) com o lado da porta. */
export interface Box { x: number; z: number; side: string }

/** Paredes de uma caixa C×C, deixando o vão da porta no meio do lado dela. */
export function boxWalls(b: Box, C: number): Rect[] {
  const half = (C - DOOR) / 2;
  const edge = (side: string): Rect[] => {
    const horiz = side === 'n' || side === 's';
    const z = side === 'n' ? b.z : b.z + C - WALL, x = side === 'w' ? b.x : b.x + C - WALL;
    if (horiz) return b.side === side ? [{ x: b.x, z, w: half, d: WALL }, { x: b.x + half + DOOR, z, w: half, d: WALL }] : [{ x: b.x, z, w: C, d: WALL }];
    return b.side === side ? [{ x, z: b.z, w: WALL, d: half }, { x, z: b.z + half + DOOR, w: WALL, d: half }] : [{ x, z: b.z, w: WALL, d: C }];
  };
  return ['n', 's', 'w', 'e'].flatMap(edge);
}

/** Caixas de um andar: salas, vazios (reunião/lounge) e o núcleo do elevador (porta ao sul). */
export function floorBoxes(layout: Layout, floorKey: string): Box[] {
  const plan = layout.floorPlans.find((p) => p.f.key === floorKey);
  if (!plan) return [];
  const b = plan.b, P = layout.P;
  return [...plan.cells, ...plan.empties, { x: b.ox + P, z: b.oz + P, side: 's' }];
}

export function floorWalls(layout: Layout, floorKey: string): Rect[] {
  return floorBoxes(layout, floorKey).flatMap((b) => boxWalls(b, layout.C));
}

/** Limite do prédio (o personagem não sai dele). */
export function floorBounds(layout: Layout, buildingId: string): Rect {
  const b = layout.bOf(buildingId), P = layout.P;
  return { x: b.ox, z: b.oz, w: 3 * P - GAP, d: b.rows * P - GAP };
}

const hits = (x: number, z: number, r: number, w: Rect) => x + r > w.x && x - r < w.x + w.w && z + r > w.z && z - r < w.z + w.d;

/** Anda (dx, dz) um eixo de cada vez, para deslizar encostado na parede em vez de travar. */
export function moveWithCollision(pos: { x: number; z: number }, dx: number, dz: number, walls: Rect[], bounds: Rect, solids: Rect[] = [], r = PLAYER_R) {
  const blocked = (x: number, z: number) =>
    x - r < bounds.x || x + r > bounds.x + bounds.w || z - r < bounds.z || z + r > bounds.z + bounds.d ||
    walls.some((w) => hits(x, z, r, w)) || solids.some((w) => hits(x, z, r, w));
  let { x, z } = pos;
  if (dx && !blocked(x + dx, z)) x += dx;
  if (dz && !blocked(x, z + dz)) z += dz;
  return { x, z };
}

/** Direção das teclas (WASD ou setas), normalizada. */
export function inputVector(keys: Set<string>) {
  let x = 0, z = 0;
  if (keys.has('a') || keys.has('arrowleft')) x -= 1;
  if (keys.has('d') || keys.has('arrowright')) x += 1;
  if (keys.has('w') || keys.has('arrowup')) z -= 1;
  if (keys.has('s') || keys.has('arrowdown')) z += 1;
  const n = Math.hypot(x, z) || 1;
  return { x: x / n, z: z / n };
}
