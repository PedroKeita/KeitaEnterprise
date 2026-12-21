// Piece library of the 3D office in the style of the Figma renders (page 13 / 3D Experience):
// soft-cornered blocks, warm wood, dark frames and blocky characters.
// Shared geometries and materials keep the scene cheap; office.ts merges the static pieces per room.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Reads a color from the design tokens (src/tokens.css), with a fallback outside the browser. */
export function token(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export const palette = () => ({
  bg: token('--scene-bg', '#f3f0e9'),
  floor: token('--scene-floor', '#ece6da'),
  wood: token('--scene-wood', '#e2a564'),
  woodDark: token('--scene-wood-dark', '#b8763e'),
  frame: token('--scene-frame', '#3f4f5c'),
  glass: token('--scene-glass', '#bfd6d8'),
  sofa: token('--scene-sofa', '#6d6fc4'),
  chair: token('--scene-chair', '#2f3b46'),
});

const MATERIALS = new Map<string, THREE.MeshStandardMaterial>();
export const softMat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => {
  const key = `${color}|${JSON.stringify(extra)}`;
  let m = MATERIALS.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra }); MATERIALS.set(key, m); }
  return m;
};

const GEOS = new Map<string, THREE.BufferGeometry>();
const rounded = (w: number, h: number, d: number, r: number) => {
  const key = `${w}|${h}|${d}|${r}`;
  let g = GEOS.get(key);
  if (!g) { g = r > 0 ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d); GEOS.set(key, g); }
  return g;
};

/** Block with slightly rounded corners (radius scales with the smallest side). */
export function block(w: number, h: number, d: number, color: string | THREE.Material, x = 0, y = 0, z = 0, r = Math.min(w, h, d) * 0.18) {
  // 3D-L3: rounded corners only where they show; small parts (books, keys, papers) stay 12-triangle boxes
  const radius = Math.min(w, h, d) >= 0.15 ? Math.min(r, 0.06) : 0;
  const m = new THREE.Mesh(rounded(w, h, d, radius), typeof color === 'string' ? softMat(color) : color);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Desk with drawer unit, monitor, keyboard, papers and mug. Returns the group and the screen (its glow shows work). */
export function desk(screenColor: string) {
  const p = palette();
  const g = new THREE.Group();
  g.add(block(2.3, 0.1, 1.15, p.wood, 0, 0.8, 0));
  // legs on the left, drawer unit on the right
  g.add(block(0.09, 0.76, 0.09, p.woodDark, -1.05, 0.38, -0.45), block(0.09, 0.76, 0.09, p.woodDark, -1.05, 0.38, 0.45));
  g.add(block(0.62, 0.74, 1.0, p.woodDark, 0.78, 0.38, 0));
  for (const y of [0.2, 0.44, 0.66]) g.add(block(0.5, 0.18, 0.02, p.wood, 0.78, y, 0.51, 0.01));
  // monitor
  g.add(block(0.1, 0.28, 0.1, '#1f2729', 0, 0.98, -0.32), block(0.4, 0.03, 0.25, '#1f2729', 0, 0.86, -0.32));
  g.add(block(1.05, 0.64, 0.07, '#1f2729', 0, 1.38, -0.34, 0.03));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.54), new THREE.MeshStandardMaterial({ color: '#16202a', emissive: screenColor, emissiveIntensity: 0.35 }));
  screen.position.set(0, 1.38, -0.3);
  g.add(screen);
  // keyboard, papers, mug
  g.add(block(0.72, 0.035, 0.24, '#2b3436', 0, 0.865, 0.15, 0.01));
  g.add(block(0.42, 0.02, 0.32, '#f7f5ef', -0.72, 0.86, 0.08, 0.005), block(0.36, 0.02, 0.28, '#e9e3d4', -0.74, 0.875, 0.1, 0.005));
  g.add(block(0.12, 0.14, 0.12, '#f7f5ef', 0.85, 0.92, -0.15, 0.03));
  return { group: g, screen };
}

/** Office chair with a five-arm base. */
export function chair() {
  const c = palette().chair;
  const g = new THREE.Group();
  g.add(block(0.66, 0.12, 0.62, c, 0, 0.5, 0), block(0.62, 0.66, 0.1, c, 0, 0.9, 0.3));
  g.add(block(0.08, 0.38, 0.08, '#1b2328', 0, 0.26, 0));
  for (let i = 0; i < 5; i++) {
    const leg = block(0.38, 0.05, 0.07, '#1b2328', 0, 0.06, 0, 0.02);
    leg.geometry = leg.geometry.clone().translate(0.19, 0, 0);
    leg.rotation.y = (i / 5) * Math.PI * 2;
    g.add(leg);
  }
  return g;
}

/** Bookshelf in warm wood with books of varied heights (seed keeps each shelf the same between loads). */
export function shelf(seed: number) {
  const p = palette();
  const g = new THREE.Group();
  g.add(block(1.8, 2, 0.45, p.woodDark, 0, 1, 0));
  const books = ['#3f7d6e', '#c9a14a', '#5d6fb8', '#b85a3e', '#e7e0cf', '#30403d', '#7aa36a'];
  for (let r = 0; r < 3; r++) {
    g.add(block(1.66, 0.05, 0.4, p.wood, 0, 0.35 + r * 0.6, 0.04, 0.01));
    let bx = -0.74;
    for (let i = 0; bx < 0.68; i++) {
      const w = 0.12 + ((seed >> (i + r)) % 3) * 0.04, h = 0.34 + ((seed >> (i * 2 + r)) % 3) * 0.06;
      const b = block(w, h, 0.3, books[(seed + i * 3 + r * 5) % books.length], bx + w / 2, 0.38 + r * 0.6 + h / 2, 0.1, 0.01);
      b.castShadow = false;
      g.add(b);
      bx += w + 0.02;
    }
  }
  return g;
}

/** Potted plant: terracotta pot and stacked spiky leaves. */
export function plant() {
  const g = new THREE.Group();
  g.add(block(0.46, 0.42, 0.46, '#c06a45', 0, 0.21, 0), block(0.5, 0.06, 0.5, '#a95a39', 0, 0.42, 0, 0.02));
  const leaf = softMat('#3f8a4a', { flatShading: true });
  for (const [y, r, h] of [[0.75, 0.38, 0.6], [1.05, 0.3, 0.55], [1.3, 0.2, 0.45]]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), leaf);
    cone.position.y = y;
    cone.castShadow = true;
    g.add(cone);
  }
  return g;
}

/** Two sofas facing a round coffee table on a rug (lounge corner of the Research floor). */
export function loungeSet() {
  const p = palette();
  const g = new THREE.Group();
  const rug = block(4.2, 0.03, 2.8, '#d8d0bf', 0, 0.015, 0, 0.01);
  rug.castShadow = false;
  g.add(rug);
  for (const s of [-1, 1]) {
    const x = s * 1.55;
    g.add(block(0.9, 0.42, 2.1, p.sofa, x, 0.3, 0), block(0.28, 0.6, 2.1, p.sofa, x + s * 0.32, 0.62, 0));
    g.add(block(0.9, 0.5, 0.24, p.sofa, x, 0.45, -1.0), block(0.9, 0.5, 0.24, p.sofa, x, 0.45, 1.0));
  }
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 24), softMat(p.wood));
  top.position.y = 0.48;
  top.castShadow = true;
  g.add(top, block(0.1, 0.44, 0.1, p.woodDark, 0, 0.24, 0), block(0.4, 0.02, 0.3, '#f7f5ef', 0, 0.53, 0, 0.005));
  return g;
}

/** Whiteboard with a few lines, for the back wall. */
export function board(tintColor: string) {
  const g = new THREE.Group();
  g.add(block(2.4, 1.1, 0.06, '#f7f5ef', 0, 0, 0, 0.02), block(2.2, 0.9, 0.02, tintColor, 0, 0, 0.035, 0.005));
  for (let i = 0; i < 3; i++) g.add(block(0.5 + (i % 2) * 0.4, 0.05, 0.02, '#30403d', -0.6 + i * 0.1, 0.2 - i * 0.18, 0.05, 0.005));
  return g;
}

/** Flat rug under a desk, tinted by the desk state. Own material so it can change color. */
export function stateRug(w: number, d: number) {
  const g = new THREE.Group();
  const rug = new THREE.Mesh(new THREE.BoxGeometry(w, 0.025, d), new THREE.MeshStandardMaterial({ color: '#dcd5c6', roughness: 0.95, transparent: true, opacity: 0.85 }));
  rug.position.y = 0.14;
  rug.receiveShadow = true;
  const edge = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, 0.06), new THREE.MeshBasicMaterial({ color: '#7a8b86' }));
  edge.position.set(0, 0.145, d / 2 - 0.03);
  g.add(rug, edge);
  g.userData.dynamic = true; // office.ts leaves it out of the static merge
  return { group: g, rug, edge };
}

/**
 * Blocky character (Figma renders): square head with a hair cap, shirt in the agent's color, dark trousers.
 * Parts keep the names office.ts animates (legs, arms, head, mouth, shirt).
 */
export function character(shirtColor: string, skin: string, hair: string) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const trousers = '#25324a';
  const legs = [-0.11, 0.11].map((x) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.56, 0);
    leg.add(block(0.18, 0.52, 0.2, trousers, 0, -0.26, 0, 0.02), block(0.2, 0.08, 0.28, '#1b2328', 0, -0.52, 0.04, 0.02));
    return leg;
  });
  body.add(...legs);
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.85 });
  const shirt = block(0.5, 0.56, 0.3, shirtMat, 0, 0.84, 0, 0.04);
  body.add(shirt);
  const arms = [-0.33, 0.33].map((x) => {
    const arm = new THREE.Group();
    arm.position.set(x, 1.08, 0);
    arm.add(block(0.14, 0.46, 0.18, shirtMat, 0, -0.22, 0, 0.03), block(0.12, 0.1, 0.14, skin, 0, -0.49, 0, 0.02));
    return arm;
  });
  body.add(...arms);
  const head = new THREE.Group();
  head.position.y = 1.38;
  head.add(block(0.42, 0.42, 0.4, skin, 0, 0, 0, 0.05));
  head.add(block(0.46, 0.16, 0.44, hair, 0, 0.17, -0.01, 0.04), block(0.46, 0.3, 0.1, hair, 0, 0.05, -0.18, 0.03));
  for (const x of [-0.09, 0.09]) {
    const eye = block(0.05, 0.07, 0.02, '#1b2328', x, 0.02, 0.2, 0.005);
    eye.castShadow = false;
    head.add(eye);
  }
  const mouth = block(0.12, 0.03, 0.02, '#7a2b22', 0, -0.1, 0.2, 0.005);
  mouth.castShadow = false;
  head.add(mouth);
  body.add(head);
  return { group: g, body, legs, arms, head, mouth, shirt };
}
