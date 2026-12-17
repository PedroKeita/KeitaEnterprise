// Cenário do 2D em pixel art (estilo RPG visto de cima): piso em ladrilhos, paredes com a face da frente,
// portas, móveis e plantas. Tudo desenhado com retângulos; nenhuma imagem de fora.
import type { Layout } from '../app/layout.ts';
import { boxWalls, floorBoxes, WALL, type Rect } from './player.ts';
import { tint } from './sprites.ts';

/** Pincel em coordenadas do mundo (x, z), já convertido para os pixels da imagem pequena. */
export interface Brush { s: CanvasRenderingContext2D; px: number; sx: (x: number) => number; sy: (z: number) => number }

const FACE = 0.7; // altura da face da frente das paredes (o "3/4" dos RPGs)

export function rect(b: Brush, x: number, z: number, w: number, d: number, color: string) {
  b.s.fillStyle = color;
  b.s.fillRect(b.sx(x), b.sy(z), Math.max(1, Math.round(w * b.px)), Math.max(1, Math.round(d * b.px)));
}

/** Ladrilhos em xadrez suave. */
function checker(b: Brush, x: number, z: number, w: number, d: number, c1: string, c2: string, tile = 1) {
  rect(b, x, z, w, d, c1);
  b.s.fillStyle = c2;
  for (let i = 0; i * tile < w; i++) for (let j = 0; j * tile < d; j++) {
    if ((i + j) % 2) continue;
    b.s.fillRect(b.sx(x + i * tile), b.sy(z + j * tile), Math.round(Math.min(tile, w - i * tile) * b.px), Math.round(Math.min(tile, d - j * tile) * b.px));
  }
}

/** Assoalho de tábuas (cor puxada para a do departamento). */
function planks(b: Brush, x: number, z: number, w: number, d: number, base: string) {
  rect(b, x, z, w, d, base);
  const seam = tint(base, -0.22), light = tint(base, 0.06);
  for (let j = 0, row = 0; j < d; j += 0.5, row++) {
    rect(b, x, z + j, w, 0.06, seam);
    if (row % 2) rect(b, x, z + j + 0.06, w, 0.12, light);
    for (let i = (row % 3) * 0.9; i < w; i += 2.6) rect(b, x + i, z + j, 0.06, 0.5, seam);
  }
}

function plant(b: Brush, x: number, z: number) {
  rect(b, x - 0.3, z - 0.1, 0.6, 0.45, '#7c4a2a');
  rect(b, x - 0.3, z - 0.1, 0.6, 0.1, '#9a5e36');
  rect(b, x - 0.45, z - 0.75, 0.9, 0.7, '#1f7a3a');
  rect(b, x - 0.3, z - 0.95, 0.6, 0.35, '#2fa352');
  rect(b, x - 0.15, z - 0.85, 0.2, 0.15, '#57c776');
}

/** Mesa de trabalho com monitor; a tela pisca quando o funcionário está trabalhando. */
export function desk(b: Brush, x: number, z: number, working: boolean, t: number) {
  rect(b, x - 0.8, z - 1.15, 1.6, 0.6, '#8a5a34');
  rect(b, x - 0.8, z - 1.15, 1.6, 0.12, '#a9713f');
  rect(b, x - 0.8, z - 0.6, 1.6, 0.12, '#5e3b20');
  rect(b, x - 0.35, z - 1.35, 0.7, 0.42, '#1e293b');
  const glow = working ? (Math.floor(t * 6) % 3 ? '#4ade80' : '#22c55e') : '#334155';
  rect(b, x - 0.28, z - 1.3, 0.56, 0.3, glow);
  if (working) for (let i = 0; i < 3; i++) rect(b, x - 0.22, z - 1.25 + i * 0.09, 0.1 + ((Math.floor(t * 4) + i) % 3) * 0.12, 0.04, '#bbf7d0');
  rect(b, x - 0.3, z - 0.2, 0.6, 0.5, '#3f3f46'); // cadeira
  rect(b, x - 0.3, z - 0.2, 0.6, 0.1, '#52525b');
}

function meetingTable(b: Brush, cx: number, cz: number, w: number) {
  rect(b, cx - w / 2 - 0.4, cz - 1.4, w + 0.8, 2.8, tint('#4338ca', -0.45)); // tapete
  rect(b, cx - w / 2, cz - 0.7, w, 1.4, '#7a4f2c');
  rect(b, cx - w / 2, cz - 0.7, w, 0.15, '#9b6a3e');
  for (let i = 0; i < Math.floor(w / 1.2); i++) {
    const x = cx - w / 2 + 0.6 + i * 1.2;
    rect(b, x - 0.25, cz - 1.25, 0.5, 0.4, '#334155');
    rect(b, x - 0.25, cz + 0.85, 0.5, 0.4, '#334155');
  }
}

function lounge(b: Brush, x: number, z: number, C: number) {
  rect(b, x + C / 2 - 2, z + C / 2 - 1.2, 4, 2.6, '#14532d');
  rect(b, x + C / 2 - 1.8, z + C / 2 - 1, 3.6, 0.7, '#b45309'); // sofá
  rect(b, x + C / 2 - 1.8, z + C / 2 - 1, 3.6, 0.2, '#d97706');
  rect(b, x + C / 2 - 0.6, z + C / 2 + 0.1, 1.2, 0.7, '#78350f'); // mesinha
  rect(b, x + C / 2 - 0.2, z + C / 2 + 0.25, 0.25, 0.2, '#f8fafc');
}

function pantry(b: Brush, x: number, z: number, C: number) {
  rect(b, x + 0.4, z + WALL + FACE, C - 0.8, 0.8, '#cbd5e1'); // balcão
  rect(b, x + 0.4, z + WALL + FACE + 0.7, C - 0.8, 0.1, '#94a3b8');
  rect(b, x + 1, z + WALL + FACE + 0.05, 0.7, 0.6, '#1f2937'); // máquina de café
  rect(b, x + 1.2, z + WALL + FACE + 0.15, 0.25, 0.15, '#ef4444');
  for (const [dx, dz] of [[C / 2 - 1.5, C / 2 + 1], [C / 2 + 1.5, C / 2 + 1]]) {
    rect(b, x + dx - 0.6, z + dz - 0.6, 1.2, 1.2, '#f1f5f9');
    rect(b, x + dx - 0.6, z + dz + 0.45, 1.2, 0.15, '#cbd5e1');
  }
}

/** Parede: o topo escuro e, nas paredes de cima de cada sala, a face da frente com rodapé. */
function wall(b: Brush, w: Rect, color: string, faceBelow: boolean) {
  rect(b, w.x, w.z, w.w, w.d, tint(color, -0.55));
  if (!faceBelow) return;
  rect(b, w.x, w.z + w.d, w.w, FACE, tint(color, -0.15));
  rect(b, w.x, w.z + w.d + FACE - 0.12, w.w, 0.12, tint(color, -0.4));
  for (let i = 0.8; i < w.w - 0.4; i += 2.4) rect(b, w.x + i, w.z + w.d + 0.15, 0.5, 0.3, tint(color, 0.15)); // quadros/janelas
}

/** Desenha o andar inteiro (sem os personagens). */
export function drawFloor(b: Brush, layout: Layout, floorKey: string, t: number, elevatorBusy: boolean) {
  const plan = layout.floorPlans.find((p) => p.f.key === floorKey);
  if (!plan) return;
  const bd = plan.b, P = layout.P, C = layout.C;
  const W = 3 * P - 3, D = bd.rows * P - 3;
  rect(b, bd.ox - 2, bd.oz - 2, W + 4, D + 4, '#1d3a24'); // gramado em volta
  for (let i = 0; i < W + 4; i += 1.7) for (let j = (i * 7) % 3; j < D + 4; j += 2.9) rect(b, bd.ox - 2 + i, bd.oz - 2 + j, 0.15, 0.25, '#2b5233');
  checker(b, bd.ox, bd.oz, W, D, '#3a4258', '#343b50'); // corredores
  // núcleo e elevador
  const core = { x: bd.ox + P, z: bd.oz + P };
  checker(b, core.x, core.z, C, C, '#475569', '#424e62', 0.5);
  const el = layout.elevator(plan.f.y, bd);
  rect(b, el.in.x - 1, el.in.z - 0.9, 2, 1.4, '#94a3b8');
  rect(b, el.in.x - 0.04, el.in.z - 0.9, 0.08, 1.4, '#475569');
  rect(b, el.in.x - 0.2, el.in.z - 1.15, 0.4, 0.18, elevatorBusy && Math.floor(t * 3) % 2 ? '#fbbf24' : '#78716c');
  // salas
  for (const c of plan.cells) {
    if (c.copa) checker(b, c.x, c.z, C, C, '#e2e8f0', '#cbd5e1', 0.8);
    else if (c.reuniao) rect(b, c.x, c.z, C, C, tint('#4338ca', -0.55));
    else if (c.recepcao) checker(b, c.x, c.z, C, C, '#d6c7a1', '#c9b98f', 1);
    else planks(b, c.x, c.z, C, C, mixWood(c.color));
  }
  for (const e of plan.empties) {
    if (e.kind === 'reuniao') planks(b, e.x, e.z, C, C, '#6b4f3a');
    else rect(b, e.x, e.z, C, C, '#3b3a52');
  }
  // paredes (as de cima de cada caixa ganham a face da frente)
  for (const box of floorBoxes(layout, floorKey)) {
    const color = (box as any).color ?? '#64748b';
    for (const w of boxWalls(box, C)) wall(b, w, color, w.z === box.z && w.d === WALL && w.w !== WALL);
  }
  // móveis
  for (const c of plan.cells) {
    if (c.copa) pantry(b, c.x, c.z, C);
    else if (c.reuniao) { meetingTable(b, c.x + C / 2, c.z + C / 2 + 0.6, C - 3); rect(b, c.x + C / 2 - 1.5, c.z + WALL + FACE + 0.1, 3, 0.35, '#0f172a'); }
    else if (c.recepcao) { rect(b, c.x + C / 2 - 2, c.z + C / 2 - 0.5, 4, 1, '#7c5a3a'); rect(b, c.x + C / 2 - 2, c.z + C / 2 - 0.5, 4, 0.15, '#a37a4f'); }
    plant(b, c.x + 0.8, c.z + C - 0.6);
    plant(b, c.x + C - 0.8, c.z + C - 0.6);
  }
  for (const e of plan.empties) {
    if (e.kind === 'reuniao') meetingTable(b, e.x + C / 2, e.z + C / 2 + 0.4, C - 4);
    else lounge(b, e.x, e.z, C);
    plant(b, e.x + C - 0.8, e.z + WALL + FACE + 1);
  }
}

/** Madeira puxada levemente para a cor do departamento. */
function mixWood(color?: string) {
  const wood = [150, 110, 72];
  const n = parseInt((color ?? '#64748b').replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const c = [n >> 16 & 255, n >> 8 & 255, n & 255];
  const m = wood.map((v, i) => Math.round(v * 0.72 + c[i] * 0.28));
  return `#${m.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
