// Personagens em pixel art (estilo RPG visto de cima), desenhados do zero aqui mesmo: nenhum arquivo de imagem.
// Cada boneco é uma grade 16×16 de letras; o modo 32×32 dobra a grade e acrescenta detalhes (contorno fino, brilho no cabelo, olhos).
import type { Dir } from './walkers.ts';

export type HairStyle = 'curto' | 'longo' | 'coque' | 'careca';
export interface Look { skin: string; hair: HairStyle; hairColor: string; shirt: string; pants: string }
export type Frame = 0 | 1 | 2; // parado, passo A, passo B

export const SKINS = ['#f6d5b8', '#e8b48f', '#c98d63', '#9a6440', '#6b4128'];
export const HAIR_COLORS = ['#2b1d16', '#5a3a22', '#a0662c', '#e0b85a', '#c2410c', '#9ca3af'];
export const HAIR_STYLES: HairStyle[] = ['curto', 'longo', 'coque', 'careca'];
export const HAIR_LABEL: Record<HairStyle, string> = { curto: 'Curto', longo: 'Longo', coque: 'Coque', careca: 'Careca' };

// o contorno, s pele, S pele na sombra, h cabelo, H cabelo na sombra, e olho, c camisa, C camisa na sombra, p calça, k sapato
const FRONT = [
  '................',
  '....oooooooo....',
  '...ohhhhhhhho...',
  '...ohhhhhhhho...',
  '...ohssssssho...',
  '...osesssseso...',
  '...osssssssso...',
  '....oSSSSSSo....',
  '...occcccccco...',
  '..osccccccccso..',
  '..osCccccccCso..',
  '...oCCCCCCCCo...',
  '...oppppppppo...',
  '...opppoopppo...',
  '...okko..okko...',
  '...oooo..oooo...',
];
const BACK = FRONT.map((r, i) => (i === 4 || i === 5 ? '...ohhhhhhhho...' : i === 6 ? '...oHhhhhhhHo...' : r));
const SIDE = [
  '................',
  '....oooooooo....',
  '...ohhhhhhhho...',
  '...ohhhhhhhho...',
  '...ohhhhsssso...',
  '...ohhhsssseo...',
  '...ohhsssssso...',
  '....oSSSSSo.....',
  '....occcccco....',
  '....occsscco....',
  '....oCcsscCo....',
  '....oCCCCCCo....',
  '....oppppppo....',
  '....oppoppo.....',
  '....okkokko.....',
  '....oooooo......',
];
const LEGS: Record<'front' | 'side', [string[], string[]]> = {
  // linhas 13 a 15 nos dois passos (um pé de cada vez sobe)
  front: [['...opppoopppo...', '...okko..oooo...', '...oooo.........'], ['...opppoopppo...', '...oooo..okko...', '.........oooo...']],
  side: [['...oppo.oppo....', '...okko.okko....', '...oooo.oooo....'], ['....oppoppo.....', '....okkokko.....', '....oooooo......']],
};

const mirror = (rows: string[]) => rows.map((r) => [...r].reverse().join(''));
const set = (rows: string[][], y: number, x: number, ch: string) => { if (rows[y]?.[x] !== undefined) rows[y][x] = ch; };

/** Grade 16×16 de um quadro (pura: dá para testar sem tela). */
export function charGrid(dir: Dir, frame: Frame, hair: HairStyle): string[] {
  const side = dir === 'left' || dir === 'right';
  let base = side ? SIDE : dir === 'up' ? BACK : FRONT;
  if (frame) base = [...base.slice(0, 13), ...LEGS[side ? 'side' : 'front'][frame - 1]];
  const g = base.map((r) => [...r]);
  if (hair === 'careca') for (let y = 2; y <= 6; y++) for (let x = 0; x < 16; x++) if (g[y][x] === 'h' || g[y][x] === 'H') g[y][x] = dir === 'up' && y < 4 ? 'S' : 's';
  if (hair === 'coque') { for (let x = 6; x <= 9; x++) { set(g, 0, x, 'o'); set(g, 1, x, 'h'); } }
  if (hair === 'longo') {
    if (side) for (let y = 5; y <= 9; y++) { set(g, y, 3, 'o'); set(g, y, 4, 'h'); }
    else for (let y = 5; y <= 9; y++) { set(g, y, 2, 'o'); set(g, y, 3, 'h'); set(g, y, 13, 'o'); set(g, y, 12, 'h'); }
    if (dir === 'up') for (let y = 6; y <= 9; y++) for (let x = 4; x <= 11; x++) if ('sSc'.includes(g[y][x])) g[y][x] = 'h';
  }
  const rows = g.map((r) => r.join(''));
  return dir === 'left' ? mirror(rows) : rows;
}

/** Versão 32×32: dobra cada pixel, afina o contorno de fora e põe brilho no cabelo, olhos e sombra na roupa. */
export function detailGrid(g16: string[]): string[] {
  const at = (y: number, x: number) => g16[y]?.[x] ?? '.';
  const out: string[][] = Array.from({ length: 32 }, () => Array(32).fill('.'));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const ch = at(y, x);
    for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
      let c = ch;
      if (ch === 'o') {
        if (sx === 0 && at(y, x - 1) === '.' && at(y, x + 1) !== '.') c = '.';
        else if (sx === 1 && at(y, x + 1) === '.' && at(y, x - 1) !== '.') c = '.';
        if (sy === 0 && at(y - 1, x) === '.' && at(y + 1, x) !== '.') c = '.';
      }
      if (ch === 'h' && sy === 0 && at(y - 1, x) === 'o' && (x + sx) % 3) c = 'l';
      if (ch === 'e') c = sx === 0 && sy === 0 ? 'w' : 'e';
      if (ch === 'c' && sy === 1 && 'Cp'.includes(at(y + 1, x))) c = 'C';
      if (ch === 's' && sy === 1 && at(y + 1, x) === 'S') c = 'S';
      out[y * 2 + sy][x * 2 + sx] = c;
    }
  }
  return out.map((r) => r.join(''));
}

/** Cor mais clara (k > 0) ou mais escura (k < 0). */
export function tint(hex: string, k: number) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k))));
  return `rgb(${f(n >> 16 & 255)},${f(n >> 8 & 255)},${f(n & 255)})`;
}

export function palette(look: Look): Record<string, string> {
  return {
    o: '#1a1220', e: '#1a1220', w: '#ffffff', k: '#2a2030',
    s: look.skin, S: tint(look.skin, -0.18),
    h: look.hairColor, H: tint(look.hairColor, -0.3), l: tint(look.hairColor, 0.35),
    c: look.shirt, C: tint(look.shirt, -0.3),
    p: look.pants, P: tint(look.pants, -0.3),
  };
}

/** Aparência de um funcionário: estável pelo id, com a camisa na cor do departamento. */
export function lookFor(id: string, deptColor: string): Look {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return {
    skin: SKINS[h % SKINS.length],
    hair: HAIR_STYLES[(h >>> 5) % HAIR_STYLES.length],
    hairColor: HAIR_COLORS[(h >>> 9) % HAIR_COLORS.length],
    shirt: deptColor || '#64748b',
    pants: ['#334155', '#1e3a5f', '#3f3f46', '#4a3728'][(h >>> 13) % 4],
  };
}

const DIRS: Dir[] = ['down', 'left', 'right', 'up'];

/** Folha de sprites: 4 direções (linhas) × 3 quadros (colunas), no tamanho 16 ou 32. */
export function buildSheet(look: Look, size: 16 | 32): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = size * 3; cv.height = size * 4;
  const g = cv.getContext('2d');
  const pal = palette(look);
  DIRS.forEach((dir, row) => {
    for (const f of [0, 1, 2] as Frame[]) {
      const grid = size === 32 ? detailGrid(charGrid(dir, f, look.hair)) : charGrid(dir, f, look.hair);
      grid.forEach((line, y) => [...line].forEach((ch, x) => {
        if (ch === '.') return;
        g.fillStyle = pal[ch] ?? '#ff00ff';
        g.fillRect(f * size + x, row * size + y, 1, 1);
      }));
    }
  });
  return cv;
}
export const sheetRow = (dir: Dir) => DIRS.indexOf(dir);
