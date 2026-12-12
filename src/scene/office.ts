// Escritório 3D isométrico low-poly (Three.js)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { planCampus, footprintOf, buildMesh, dijkstra } from './campus.ts';

const GAP = 3; // largura dos corredores
const FH = 6; // altura de cada andar
const MARGIN = 1; // espessura da fachada em volta das salas
const RANK_ICON = { diretora: '👑', chefe: '⭐', braco: '🤝', agente: '' };
const SPEED = 2.6;
// Desempenho: sem ninguém mexendo a câmera, a cena roda a 20 quadros/s (os bonecos só digitam e respiram).
const IDLE_MS = 1500;
const IDLE_FPS = 20;
// Qualidade automática: se o FPS ficar baixo enquanto você mexe, baixa a nitidez e depois desliga a sombra.
const MIN_FPS = 35;
const MEASURE_WINDOW_S = 3;
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d4a373'];
const HAIR = ['#2b1d14', '#4a3222', '#0f0f0f', '#a0522d', '#d6b370', '#6b4f3a'];
const STATUS_COLOR = { livre: '#9ca3af', trabalhando: '#22c55e', aguardando: '#f59e0b', pensando: '#3b82f6' };

// Desempenho: materiais e geometrias iguais são compartilhados (milhares de caixas viram poucas dezenas de materiais).
// Quem precisa mudar a cor depois (camisa do funcionário) usa matProprio.
const ownMaterial = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...extra });
const MATERIALS = new Map<string, THREE.MeshStandardMaterial>();
const mat = (color, extra = {}) => {
  const apiKey = `${color}|${JSON.stringify(extra)}`;
  let m = MATERIALS.get(apiKey);
  if (!m) { m = ownMaterial(color, extra); MATERIALS.set(apiKey, m); }
  return m;
};
const BOXES = new Map<string, THREE.BoxGeometry>();
const boxNode = (w, h, d) => {
  const keyName = `${w}|${h}|${d}`;
  let g = BOXES.get(keyName);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); BOXES.set(keyName, g); }
  return g;
};
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const tint = (hex, amt) => new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), amt);

function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxNode(w, h, d), typeof color === 'object' ? color : mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Desempenho: dentro de cada grupo do mundo (sala, andar, prédio), junta as peças paradas que usam o mesmo
 * material numa malha só. Centenas de caixas viram poucas chamadas de desenho. Os grupos continuam separados,
 * então cortar andar/prédio (que esconde grupos inteiros) funciona igual. Luminárias pendentes ficam de fora
 * (aparecem e somem sozinhas) e funcionários não estão no mundo.
 */
export function mergeStatics(worldGroup: THREE.Object3D): number {
  let removed = 0;
  const inverse = new THREE.Matrix4();
  for (const group of worldGroup.children) {
    group.updateMatrixWorld(true);
    inverse.copy(group.matrixWorld).invert();
    const batches = new Map<string, THREE.Mesh[]>();
    const visitPlace = (o: THREE.Object3D) => {
      if (o.userData?.pendant || (o as any).isCSS2DObject || !o.visible) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as any).isInstancedMesh && !Array.isArray(m.material)) {
        const g = m.geometry;
        const keyName = [m.material.uuid, m.castShadow, m.receiveShadow, !!g.index, Object.keys(g.attributes).sort().join(',')].join('|');
        const batch = batches.get(keyName) ?? [];
        batch.push(m);
        batches.set(keyName, batch);
      }
      for (const childNode of o.children) visitPlace(childNode);
    };
    for (const childEl of group.children) visitPlace(childEl);
    for (const batchItems of batches.values()) {
      if (batchItems.length < 2) continue;
      const geos = batchItems.map((m) => m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, m.matrixWorld)));
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue; // atributos incompatíveis: deixa como estava
      const mesh = new THREE.Mesh(merged, batchItems[0].material);
      mesh.castShadow = batchItems[0].castShadow;
      mesh.receiveShadow = batchItems[0].receiveShadow;
      group.add(mesh);
      for (const m of batchItems) m.parent?.remove(m);
      removed += batchItems.length - 1;
    }
  }
  return removed;
}

function label(html, cls) {
  const el = document.createElement('div');
  el.className = cls;
  el.innerHTML = html;
  return new CSS2DObject(el);
}

export class Office {
  // campos (declarados para o TypeScript; os valores são criados no construtor e nos métodos)
  declare screens: Map<string, any>;
  // desempenho (taxa ociosa e qualidade automática)
  declare lastInteraction: number;
  declare accumulated: number;
  declare measurement: { quadros: number; tempo: number };
  declare qualityLevel: number;
  declare reduceMotion: boolean;
  declare onQuality?: (tier: number, fps: number) => void;
  declare _glass: THREE.MeshStandardMaterial;
  declare onSelectMeeting?: () => void;
  declare onFloorChange?: (floor: number, firstPersonView: boolean, stuck: boolean, tower: string) => void;
  declare C: number;
  declare D: number;
  declare activeCam: any;
  declare actors: Map<any, any>;
  declare buildings: any;
  declare camera: THREE.OrthographicCamera;
  declare campus: any;
  declare cells: Map<any, any>;
  declare centered: boolean;
  declare colliders: any[];
  declare controls: any;
  declare pantrySpots: any;
  declare currentBuilding: any;
  declare currentFloor: any;
  declare floorY: any;
  declare floors: any[];
  declare fp: any;
  declare holes: Map<any, any>;
  declare grid: any;
  declare ground: any;
  declare home: any;
  declare labels: any;
  declare mesh: any;
  declare meetingCEO: any;
  declare onLayout: any;
  declare onSelectAgent: any;
  declare onSelectDept: any;
  declare onSelectRoom: any;
  declare panTo: any;
  declare walkways: any[];
  declare pointer: THREE.Vector2;
  declare raycaster: THREE.Raycaster;
  declare renderer: THREE.WebGLRenderer;
  declare scene: THREE.Scene;
  declare selected: any;
  declare signature: string;
  declare size: any;
  declare span: number;
  declare state: any;
  declare sun: THREE.DirectionalLight;
  declare timer: THREE.Timer;
  declare towerSpan: number;
  declare world: THREE.Group;

  constructor(container, { onSelectAgent, onSelectDept, onSelectRoom, onLayout }) {
    this.onLayout = onLayout;
    this.onSelectAgent = onSelectAgent;
    this.onSelectDept = onSelectDept;
    this.onSelectRoom = onSelectRoom;
    this.actors = new Map();
    this.cells = new Map(); // chave da sala -> { key, x, z, name, color, deptId, roomId }
    this.signature = '';
    this.selected = null;
    this.D = 7;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#dbeafe');
    this.scene.fog = new THREE.Fog('#dbeafe', 160, 320);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); // 2x em tela grande pesa muito no campus inteiro
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // prédios não se mexem: a sombra é recalculada só quando a cena muda (setCut/rebuild), não a cada quadro
    this.renderer.shadowMap.autoUpdate = false;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels-layer';
    container.appendChild(this.labels.domElement);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -200, 400);
    this.camera.zoom = 1;
    this.controls = new OrbitControls(this.camera, this.labels.domElement);
    this.controls.enableDamping = true;
    this.lastInteraction = performance.now();
    const touched = () => (this.lastInteraction = performance.now());
    this.controls.addEventListener('start', touched);
    this.controls.addEventListener('change', touched);
    addEventListener('resize', touched);
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.35;
    this.controls.minZoom = 0.5;
    this.controls.maxZoom = 4;
    this.controls.screenSpacePanning = false;

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#b9a88f', 1.6));
    this.sun = new THREE.DirectionalLight('#fff6e5', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(140, 48), mat('#a7d08c'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.21;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;

    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.activeCam = this.camera;
    this.floorY = null; // andar em foco (null = prédio todo)
    this.setupFirstPerson();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    let down = null;
    const dom = this.labels.domElement;
    dom.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    dom.addEventListener('pointerup', (e) => {
      if (this.fp.on) {
        if (!this.fp.controls.isLocked) return this.fp.controls.lock();
        const id = this.hit(null);
        if (id) { this.fp.controls.unlock(); this.onSelectAgent?.(id); }
        return;
      }
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!this.fp.on) dom.style.cursor = this.hit(e) ? 'pointer' : '';
    });

    addEventListener('resize', () => this.resize());
    this.resize();
    this.timer = new THREE.Timer();
    this.timer.connect(document);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ---------- layout ----------
  // Planta quadrada: cada andar é uma grade 3x3 de salas com o núcleo (elevador e escada) no meio.
  // Entre as salas correm corredores em cruz; cada sala abre a porta para o corredor mais próximo do núcleo.
  static SLOTS = [[1, 0], [0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2], [1, 2]];
  static cellKey(agent, state) {
    return agent.roomId && state.rooms?.some((r) => r.id === agent.roomId) ? agent.roomId : `chefia:${agent.departmentId}`;
  }
  get P() {
    return this.C + GAP;
  }
  slotsFor(n) {
    const s = [...Office.SLOTS];
    for (let r = 3; s.length < n; r++) for (let c = 0; c < 3; c++) s.push([c, r]);
    return s;
  }
  static sideOf(col, row) {
    if (row === 0) return 's';
    if (row === 1) return col === 0 ? 'e' : 'w';
    return 'n';
  }
  origin(cell) {
    return V(cell.x, cell.y, cell.z);
  }
  /** Porta da sala: ponto de dentro, ponto no meio do corredor e a linha do corredor. */
  doorInfo(cell) {
    const C = this.C, cx = cell.x + C / 2, cz = cell.z + C / 2, y = cell.y, h = GAP / 2;
    switch (cell.side) {
      case 'n': return { inner: V(cx, y, cell.z + 0.9), outer: V(cx, y, cell.z - h), line: ['h', cell.z - h] };
      case 'e': return { inner: V(cell.x + C - 0.9, y, cz), outer: V(cell.x + C + h, y, cz), line: ['v', cell.x + C + h] };
      case 'w': return { inner: V(cell.x + 0.9, y, cz), outer: V(cell.x - h, y, cz), line: ['v', cell.x - h] };
      default: return { inner: V(cx, y, cell.z + C - 0.9), outer: V(cx, y, cell.z + C + h), line: ['h', cell.z + C + h] };
    }
  }
  /** Elevador no núcleo: "out" é a frente dele no corredor, "in" é dentro da cabine. */
  elevator(y, b = this.b0) {
    const P = this.P, x = b.ox + P + this.C / 2, zl = b.oz + 2 * P - GAP / 2;
    return { out: V(x, y, zl), in: V(x, y, b.oz + P + this.C - 1.3), line: ['h', zl] };
  }
  /** Edifício padrão (torre única na origem): usado sem campus (testes) e como reserva. */
  get b0() {
    return this.buildings?.[0] ?? { id: '_', ox: 0, oz: 0, rows: this.grid?.rows ?? 3 };
  }
  bOf(id) {
    return this.buildings?.find((b) => b.id === id) ?? this.b0;
  }
  /** Linhas dos corredores de um edifício (horizontais h e verticais v), em coordenadas absolutas. */
  linesOf(b = this.b0) {
    const P = this.P;
    return {
      h: Array.from({ length: (b.rows ?? this.grid.rows) - 1 }, (_, i) => b.oz + (i + 1) * P - GAP / 2),
      v: [b.ox + P - GAP / 2, b.ox + 2 * P - GAP / 2],
    };
  }
  /** Edifício que contém o ponto (com a fachada), ou null se o ponto está do lado de fora. */
  buildingOf(p) {
    if (!this.buildings) return this.b0;
    return this.buildings.find((b) => p.x >= b.x0 - 0.2 && p.x <= b.x1 + 0.2 && p.z >= b.z0 - 0.2 && p.z <= b.z1 + 0.2) ?? null;
  }
  get hLines() {
    return this.linesOf().h;
  }
  get vLines() {
    return this.linesOf().v;
  }
  lineOf(p, net = this.linesOf()) {
    for (const h of net.h) if (Math.abs(p.z - h) < 0.8) return ['h', h];
    for (const v of net.v) if (Math.abs(p.x - v) < 0.8) return ['v', v];
    return null;
  }
  /** Caminho pelos corredores de a (na linha la) até b (na linha lb). */
  corridorPath(a, la, b, lb, net = this.linesOf()) {
    const y = a.y, out = [];
    const near = (list, p, q) => list.reduce((best, v) => (Math.abs(p - v) + Math.abs(q - v) < Math.abs(p - best) + Math.abs(q - best) ? v : best));
    if (la[0] === lb[0] && Math.abs(la[1] - lb[1]) < 0.01) {
      // mesmo corredor: reto
    } else if (la[0] !== lb[0]) {
      const [h, v] = la[0] === 'h' ? [la[1], lb[1]] : [lb[1], la[1]];
      out.push(V(v, y, h));
    } else if (la[0] === 'h') {
      const v = near(net.v, a.x, b.x);
      out.push(V(v, y, la[1]), V(v, y, lb[1]));
    } else {
      const h = near(net.h, a.z, b.z);
      out.push(V(la[1], y, h), V(lb[1], y, h));
    }
    out.push(b.clone());
    return out;
  }
  deskPos(cell, k) {
    return V(cell.x + this.C / 2 - 2 + (k % 2) * 4, cell.y, cell.z + 1.8 + Math.floor(k / 2) * 3.3);
  }
  seatPos(cell, k) {
    return this.deskPos(cell, k).add(V(0, 0, 1.05));
  }
  cellOfPoint(p) {
    for (const c of this.cells.values()) {
      if (Math.abs(p.y - c.y) < 1 && p.x >= c.x - 0.1 && p.x <= c.x + this.C + 0.1 && p.z >= c.z - 0.1 && p.z <= c.z + this.C + 0.1) return c;
    }
    return null;
  }
  /** Rota por dentro de um edifício: corredores, elevador e portas das salas. */
  routeInside(b, from, to) {
    const net = this.linesOf(b);
    const a = this.cellOfPoint(from), c = this.cellOfPoint(to);
    if (a && a === c) return [to.clone()];
    const pts = [];
    let cur = from.clone(), line = this.lineOf(from, net);
    if (a) {
      const d = this.doorInfo(a);
      pts.push(d.inner, d.outer);
      cur = d.outer;
      line = d.line;
    }
    const leg = (target, tline) => {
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
  route(from, to) {
    if (!this.buildings || !this.mesh) return this.routeInside(this.b0, from, to);
    const ba = this.buildingOf(from), bb = this.buildingOf(to);
    if (ba && ba === bb) return this.routeInside(ba, from, to);
    const comp = (start, pts) => pts.reduce((s, q, i) => s + q.distanceTo(i ? pts[i - 1] : start), 0);
    const nodes = [...this.mesh.nos.values()];
    const endpointsOf = (b, p, leaving) => {
      if (!b) {
        // fora dos prédios (pátio, calçada): liga no ponto de calçada mais próximo
        const d = (x) => Math.hypot(x.x - p.x, x.z - p.z);
        const n = nodes.filter((x) => !x.edificio && x.y < 0.5).reduce((m, x) => (d(x) < d(m) ? x : m));
        return [{ no: n.id, custo: d(n), pts: [] }];
      }
      return nodes.filter((x) => x.edificio === b.id).map((x) => {
        const inner = V(x.entrada.x, x.entrada.y, x.entrada.z);
        const pts = leaving ? this.routeInside(b, p, inner) : this.routeInside(b, inner, p);
        return { no: x.id, custo: comp(leaving ? p : inner, pts), pts, inner };
      });
    };
    const startIdx = endpointsOf(ba, from, true), endAt = endpointsOf(bb, to, false);
    const r = dijkstra(this.mesh, startIdx, endAt);
    if (!r) return this.routeInside(ba ?? bb ?? this.b0, from, to);
    const o = startIdx.find((x) => x.no === r.origem), d: any = endAt.find((x) => x.no === r.destino);
    const halfway = r.caminho.map((id) => { const n = this.mesh.nos.get(id); return V(n.x, n.y, n.z); });
    return [...o.pts, ...halfway, ...(bb ? [d.inner.clone(), ...d.pts] : [to.clone()])];
  }
  /**
   * Linha de base do campus (etapa 0): mede o custo de desenho do último quadro e grava as rotas de
   * até `maxPares` pares fixos de salas (copa e reunião incluídas), em ordem determinística.
   * Uso no console: copy(JSON.stringify(__office.auditRoutes(), null, 2))
   */
  auditRoutes(maxPairs = 20) {
    const r2 = (n) => Math.round(n * 100) / 100;
    const point = (p) => [r2(p.x), r2(p.y), r2(p.z)];
    const centerPt = (c) => V(c.x + this.C / 2, c.y, c.z + this.C / 2);
    const colliderList = this.colliders ?? [];
    // segmento contra caixa (AABB) no mesmo andar; encostar na borda não conta como cruzar
    const crosses = (p, q, c) => {
      if (Math.abs(p.y - c.y) > 0.5 || Math.abs(q.y - c.y) > 0.5) return false;
      let t0 = 0, t1 = 1;
      for (const [p0, d, lo, hi] of [[p.x, q.x - p.x, c.x0, c.x1], [p.z, q.z - p.z, c.z0, c.z1]]) {
        if (Math.abs(d) < 1e-9) {
          if (p0 <= lo || p0 >= hi) return false;
          continue;
        }
        let a = (lo - p0) / d, b = (hi - p0) / d;
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
        if (t0 >= t1) return false;
      }
      return true;
    };
    const keys = [...this.cells.keys()].sort();
    const pairs = [];
    const add = (a, b) => {
      if (a === b || !this.cells.has(b) || pairs.length >= maxPairs) return;
      if (!pairs.some(([x, y]) => x === a && y === b)) pairs.push([a, b]);
    };
    const midPoint = Math.ceil(keys.length / 2);
    keys.forEach((k, i) => { add(k, 'copa'); add(k, keys[(i + midPoint) % keys.length]); add(k, 'reuniao'); });
    const routes = pairs.map(([a, b]) => {
      const from = centerPt(this.cells.get(a)), to = centerPt(this.cells.get(b));
      const pts = [from, ...this.route(from, to)];
      let segLength = 0, floorChanges = 0, crossingSegments = 0;
      for (let i = 1; i < pts.length; i++) {
        segLength += pts[i].distanceTo(pts[i - 1]);
        if (Math.abs(pts[i].y - pts[i - 1].y) > 0.01) floorChanges++;
        else if (colliderList.some((c) => crosses(pts[i - 1], pts[i], c))) crossingSegments++;
      }
      return { de: a, para: b, comprimento: r2(segLength), trocasDeAndar: floorChanges, segmentosCruzando: crossingSegments, pontos: pts.map(point) };
    });
    let meshList = 0;
    const materials = new Set<any>();
    this.world.traverse((o: any) => {
      if (!o.isMesh) return;
      meshList++;
      for (const m of ([] as any[]).concat((o as any).material)) materials.add(m);
    });
    const { render, memory } = this.renderer.info;
    return {
      quando: new Date().toISOString(),
      visao: this.fp?.on ? 'primeira-pessoa' : this.currentFloor == null ? 'geral' : `andar ${this.currentFloor}`,
      desenho: { calls: render.calls, triangles: render.triangles, geometries: memory.geometries, textures: memory.textures, malhas: meshList, materiais: materials.size },
      modulo: { C: r2(this.C), P: r2(this.P), rows: this.grid?.rows, floors: this.grid?.floors, size: this.size, colisores: colliderList.length },
      rotas: routes,
    };
  }
  // ---------- construção do cenário ----------
  setState(state) {
    this.state = state;
    const perCell = new Map();
    for (const a of state.agents) {
      const k = Office.cellKey(a, state);
      perCell.set(k, (perCell.get(k) ?? 0) + 1);
    }
    const maxRows = Math.max(2, ...[...perCell.values()].map((n) => Math.ceil(n / 2)));
    const sig = JSON.stringify([
      maxRows,
      state.departments.map((d) => [d.id, d.name, d.color, d.grupo]),
      (state.grupos ?? []).map((g) => [g.id, g.nome]),
      (state.rooms ?? []).map((r) => [r.id, r.name, r.departmentId]),
      state.agents.map((a) => [a.id, a.name, a.departmentId, a.roomId, a.rank]),
    ]);
    if (sig !== this.signature) {
      this.signature = sig;
      this.D = Math.max(7, 1.6 + maxRows * 3.3 + 0.4);
      this.rebuild(state);
      this.renderer.shadowMap.needsUpdate = true;
    }
    for (const a of state.agents) {
      const actor = this.actors.get(a.id);
      if (!actor) continue;
      actor.status = a.status;
      actor.ring.material.color.set(STATUS_COLOR[a.status] ?? '#9ca3af');
      actor.labelEl.querySelector('.dot').style.background = STATUS_COLOR[a.status] ?? '#9ca3af';
      actor.labelEl.querySelector('.st').textContent = a.status === 'livre' ? '' : a.status;
      actor.screen.material.emissiveIntensity = a.status === 'trabalhando' ? 1.4 : 0.35;
    }
  }

  rebuild(state) {
    for (const child of [...this.world.children]) {
      child.traverse((o: any) => { if (o.isCSS2DObject) o.element.remove(); });
      this.world.remove(child);
    }
    this.cells.clear();
    this.colliders = [];
    this.walkways = [];
    this.pantrySpots = {};
    this.C = Math.max(8.6, this.D);
    const P = this.P;
    const byId = new Map(state.departments.map((d) => [d.id, d]));
    const roomsOf = (d) => [
      { key: `chefia:${d.id}`, name: d.id === 'dep_diretoria' ? d.name : `${d.name} · Chefia`, deptId: d.id, roomId: null },
      ...(state.rooms ?? []).filter((r) => r.departmentId === d.id).map((r) => ({ key: r.id, name: r.name, deptId: d.id, roomId: r.id })),
    ];
    const cellsOf = (b, f) => {
      const cells = f.kind === 'dept' ? roomsOf(byId.get(f.deptId))
        : f.kind === 'reuniao' ? [{ key: 'reuniao', reuniao: true, deptId: null }]
        : [{ key: 'recepcao', recepcao: true, name: 'Recepção', deptId: null }];
      if (f.copa) cells.splice(1, 0, { key: `copa:${b.id}`, copa: true, deptId: null }); // uma copa no térreo de cada prédio
      return cells;
    };
    // a grade precisa de linhas para o andar mais cheio; depois o campus é montado com essa base
    let gridRows = 3;
    for (const b of planCampus(state, footprintOf(this.C, 3)).buildings) for (const f of b.floors) {
      const n = cellsOf(b, f).length;
      gridRows = Math.max(gridRows, ...this.slotsFor(n).slice(0, n).map(([, row]) => row + 1));
    }
    const campus = planCampus(state, footprintOf(this.C, gridRows));
    this.campus = campus;
    this.buildings = campus.buildings.map((b) => ({ ...b, rows: gridRows }));
    this.mesh = buildMesh({ ...campus, buildings: this.buildings });
    this.grid = { cols: 3, rows: gridRows, floors: Math.max(1, ...this.buildings.map((b) => b.floors.length)) };
    this.size = { x: 3 * P - GAP, z: gridRows * P - GAP };
    // aberturas nas fachadas: portas no térreo e as duas pontas de cada passarela
    this.holes = new Map();
    const OPPOSITE = { s: 'n', n: 's', e: 'w', w: 'e' };
    const hole = (bid, face, y, p) => {
      const b = this.bOf(bid);
      const u = face === 's' || face === 'n' ? p.x - b.ox : p.z - b.oz;
      this.holes.set(bid, [...(this.holes.get(bid) ?? []), { face, y, u }]);
    };
    const central = this.buildings[0];
    for (const b of this.buildings) {
      for (const pt of b.portas) hole(b.id, pt.face, 0, pt.inner);
      if (b.ponte) { hole(b.id, b.ponte.face, FH, b.ponte.inner); hole(central.id, OPPOSITE[b.ponte.face], FH, b.ponte.cInner); }
    }
    this.floors = [];
    for (const b of this.buildings) {
      for (const f of b.floors) {
        const y = f.y;
        this.floors.push({ key: f.key, index: f.level, level: f.level, y, name: f.name, color: f.color, deptId: f.deptId, b: b.id, bname: b.name });
        const cells = cellsOf(b, f);
        const slots = this.slotsFor(cells.length);
        cells.forEach((c, k) => {
          const [col, row] = slots[k];
          Object.assign(c, { col, row, x: b.ox + col * P, y, z: b.oz + row * P, b: b.id, color: f.color, side: Office.sideOf(col, row) });
          this.cells.set(c.key, c);
          if (c.copa) this.buildPantry(c);
          else if (c.reuniao) this.buildMeetingRoom(c);
          else if (c.recepcao) this.buildDecor(c, 'recepcao');
          else this.buildRoom(c);
        });
        // espaços vazios viram sala de reunião ou lounge
        const used = new Set(cells.map((c) => `${c.col},${c.row}`));
        for (let row = 0; row < gridRows; row++) {
          for (let col = 0; col < 3; col++) {
            if ((col === 1 && row === 1) || used.has(`${col},${row}`)) continue;
            const kind = hash(`${f.key}${col}${row}`) % 2 ? 'reuniao' : 'lounge';
            this.buildDecor({ col, row, x: b.ox + col * P, y, z: b.oz + row * P, b: b.id, color: f.color, side: Office.sideOf(col, row) }, kind);
          }
        }
        this.buildCore(b, y, f.color);
      }
      this.buildBuilding(b);
      this.buildRoof(b, b === central);
    }
    for (const pa of campus.passarelas) this.buildWalkway(pa);
    this.buildOutdoors();
    // o que não disse de qual prédio é (salas, mesas) herda pela posição
    for (const child of this.world.children) if (!('buildingId' in child.userData) && !child.userData.allFloors) child.userData.buildingId = this.buildingOf(child.position)?.id ?? null;
    mergeStatics(this.world);
    if (this.currentFloor && !this.floors.some((f) => f.key === this.currentFloor)) this.currentFloor = null;
    if (this.currentBuilding && !this.buildings.some((b) => b.id === this.currentBuilding)) this.currentBuilding = null;
    this.onLayout?.(this.floors);
    if (this.fp.on) this.setFpY(this.floorY ?? 0);
    else this.setCut(this.currentFloor, this.currentBuilding);

    // funcionários
    const alive = new Set(state.agents.map((a) => a.id));
    for (const [id, actor] of this.actors) {
      if (!alive.has(id)) {
        actor.group.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
        this.scene.remove(actor.group);
        this.actors.delete(id);
      }
    }
    const order = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
    const agents = [...state.agents].sort((a, b) => (order[a.rank] ?? 3) - (order[b.rank] ?? 3));
    const count = new Map();
    for (const a of agents) {
      const cell = this.cells.get(Office.cellKey(a, state));
      if (!cell) continue;
      const k = count.get(cell.key) ?? 0;
      count.set(cell.key, k + 1);
      this.buildDesk(cell, k, cell.color, a.id);
      let actor = this.actors.get(a.id);
      const home = this.seatPos(cell, k);
      if (!actor) {
        actor = this.buildAgent(a, cell.color);
        actor.group.position.copy(home);
        this.actors.set(a.id, actor);
      } else if (actor.deptId !== a.departmentId) {
        actor.shirt.material.color.set(cell.color);
      }
      actor.deptId = a.departmentId;
      if (actor.home && actor.home.distanceTo(home) > 0.05 && !actor.visiting && !actor.meeting) actor.queue = [{ walk: this.route(actor.group.position, home) }];
      actor.home = home;
      actor.screen = this.screens.get(a.id);
      actor.nameEl.textContent = a.name;
      actor.rankEl.textContent = RANK_ICON[a.rank] ?? '';
      if (!actor.meeting && !actor.queue.length && actor.group.position.distanceTo(home) > 0.05) actor.queue.push({ walk: this.route(actor.group.position, home) });
    }

    // câmera e sombras no campus todo
    const bbox = campus.bbox;
    const W = bbox.x1 - bbox.x0, Dz = bbox.z1 - bbox.z0;
    const center = V((bbox.x0 + bbox.x1) / 2, (this.grid.floors * FH) / 2 + 2, (bbox.z0 + bbox.z1) / 2);
    const { x: sx } = this.size;
    this.towerSpan = Math.max(sx * 1.9, (this.grid.floors * FH + sx * 0.9) * 1.25);
    this.span = Math.max(this.towerSpan, Math.max(W, Dz) * 1.1);
    this.controls.maxZoom = Math.max(4, (3 * this.span) / this.towerSpan);
    if (!this.centered) {
      this.controls.target.copy(center);
      this.camera.position.copy(center).add(V(40, 30, 40));
      this.home = { target: center.clone(), cam: this.camera.position.clone() };
      this.centered = true;
    } else if (this.home.target.distanceTo(center) > 0.5) this.home = { target: center.clone(), cam: center.clone().add(V(40, 30, 40)) };
    this.resize();
    this.sun.position.copy(center).add(V(35, 45, 55));
    this.sun.target.position.copy(center);
    const s = this.span * 0.8;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 400 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.ground.scale.setScalar(Math.max(1, (Math.max(W, Dz) / 2 + 60) / 140));
  }

  // ---------- peças do cenário ----------
  get glass() {
    return (this._glass ??= new THREE.MeshStandardMaterial({ color: '#bae6fd', transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.2, depthWrite: false }));
  }

  /** Paredes de uma sala: fundo e esquerda opacas, frente e direita de vidro; a porta abre no lado da sala. */
  roomWalls(g, cell, color, wallColor = '#f8fafc') {
    const C = this.C, H = 2.6, t = 0.18, gap = 1.8;
    const sides: Record<string, [number, number, boolean]> = { n: [C / 2, 0, true], s: [C / 2, C, true], w: [0, C / 2, false], e: [C, C / 2, false] };
    for (const [s, [px, pz, alongX]] of Object.entries(sides)) {
      const solid = s === 'n' || s === 'w';
      const segs = s === cell.side ? [[-C / 2, -gap / 2], [gap / 2, C / 2]] : [[-C / 2, C / 2]];
      for (const [u0, u1] of segs) {
        const len = u1 - u0, mid = (u0 + u1) / 2;
        const [w, d, x, z] = alongX ? [len, t, px + mid, pz] : [t, len, px, pz + mid];
        if (solid) {
          g.add(box(w, H, d, wallColor, x, H / 2, z));
          g.add(box(alongX ? len : t + 0.04, 0.16, alongX ? t + 0.04 : len, color, x, H + 0.08, z)); // faixa colorida no topo
          g.add(box(alongX ? len : t + 0.06, 0.14, alongX ? t + 0.06 : len, '#cbd5e1', x, 0.07, z)); // rodapé
        } else {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, H - 0.25, d), this.glass);
          m.position.set(x, (H - 0.25) / 2 + 0.13, z);
          g.add(m);
          g.add(box(alongX ? len : t + 0.02, 0.13, alongX ? t + 0.02 : len, '#64748b', x, 0.065, z));
          g.add(box(alongX ? len : t + 0.02, 0.1, alongX ? t + 0.02 : len, color, x, H - 0.05, z));
        }
        this.colliders.push({ y: cell.y, x0: cell.x + x - w / 2, x1: cell.x + x + w / 2, z0: cell.z + z - d / 2, z1: cell.z + z + d / 2 });
      }
      // batentes da porta
      if (s === cell.side) {
        for (const u of [-gap / 2, gap / 2]) {
          const [x, z] = alongX ? [px + u, pz] : [px, pz + u];
          g.add(box(0.14, H, 0.3, '#475569', x, H / 2, z));
        }
        g.add(box(alongX ? gap : 0.3, 0.2, alongX ? 0.3 : gap, '#475569', px, H - 0.1, pz));
      }
    }
  }

  roomFloor(g, color, base = 0.82) {
    const C = this.C;
    g.add(box(C, 0.12, C, tint(color, base).getStyle(), C / 2, 0.06, C / 2));
  }

  roomSign(g, cell, html, cls, onClick?: () => void) {
    const sign = label(html, cls);
    sign.position.set(cell.side === 'n' ? this.C - 2 : this.C / 2, 3.2, 0.3);
    sign.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    if (onClick) sign.element.addEventListener('click', onClick);
    g.add(sign);
  }

  buildRoom(cell) {
    const g = new THREE.Group();
    g.position.copy(this.origin(cell));
    const C = this.C, color = cell.color;
    this.roomFloor(g, color);
    const rug = box(C - 3, 0.03, C - 3.4, tint(color, 0.55).getStyle(), C / 2, 0.135, C / 2 + 0.2);
    rug.castShadow = false;
    g.add(rug);
    this.roomWalls(g, cell, color);
    // quadro branco na parede do fundo (desvia da porta)
    const qx = cell.side === 'n' ? C - 2 : C / 2;
    g.add(box(2.4, 1.1, 0.05, '#ffffff', qx, 1.55, 0.13));
    g.add(box(2.2, 0.9, 0.02, tint(color, 0.3).getStyle(), qx, 1.55, 0.16));
    for (let i = 0; i < 3; i++) g.add(box(0.5 + (i % 2) * 0.4, 0.06, 0.02, '#334155', qx - 0.6 + i * 0.1, 1.75 - i * 0.18, 0.18));
    // estante e plantas
    g.add(this.shelf(cell.side === 'w' ? C - 0.35 : 0.35, cell.side === 'w' ? C - 1.6 : C / 2 + 1.4, cell.side === 'w' ? -Math.PI / 2 : Math.PI / 2, hash(cell.key)));
    g.add(this.plant(C - 0.7, C - 0.7), this.plant(0.7, C - 0.7), this.plant(C - 0.7, 0.7));
    // luminária pendente
    g.add(this.pendant(C / 2, C / 2, color));
    this.roomSign(g, cell, `<span class="sw" style="background:${color}"></span>${escape(cell.name)}`, cell.roomId ? 'dept-sign sala' : 'dept-sign',
      () => (cell.roomId ? this.onSelectRoom?.(cell.roomId) : this.onSelectDept?.(cell.deptId)));
    this.world.add(g);
  }

  buildPantry(cell) {
    const o = this.origin(cell);
    const g = new THREE.Group();
    g.position.copy(o);
    const C = this.C;
    g.add(box(C, 0.12, C, '#efe6d8', C / 2, 0.06, C / 2));
    // piso xadrez
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) { const t = box(C / 4, 0.02, C / 4, '#e7dccb', (i + 0.5) * (C / 4), 0.125, (j + 0.5) * (C / 4)); t.castShadow = false; g.add(t); }
    this.roomWalls(g, cell, '#f59e0b', '#fff7ed');
    // balcão, máquina de café, geladeira
    g.add(box(3.6, 1, 0.9, '#a16207', 2.3, 0.5, 0.65));
    g.add(box(3.7, 0.1, 1, '#e7e5e4', 2.3, 1.05, 0.65));
    g.add(box(0.6, 0.8, 0.5, '#1f2937', 1.1, 1.5, 0.6));
    g.add(box(0.2, 0.08, 0.08, '#ef4444', 1.1, 1.7, 0.87));
    g.add(box(0.5, 0.3, 0.4, '#f8fafc', 2.2, 1.25, 0.6), box(0.3, 0.25, 0.3, '#dc2626', 3.2, 1.22, 0.6));
    g.add(box(1, 2.2, 0.9, '#e2e8f0', C - 1, 1.1, 0.65), box(0.05, 0.6, 0.05, '#64748b', C - 1.4, 1.4, 1.12));
    // armários na parede
    g.add(box(3.6, 0.8, 0.45, '#fde68a', 2.3, 2.1, 0.35));
    // mesa redonda e banquetas
    const table = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.1, 12), mat('#fafaf9'));
    table.position.set(C - 2.6, 0.8, C / 2 + 0.3);
    table.castShadow = table.receiveShadow = true;
    g.add(table, box(0.15, 0.8, 0.15, '#57534e', C - 2.6, 0.4, C / 2 + 0.3));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.55, 8), mat('#f97316'));
      st.position.set(C - 2.6 + Math.cos(a) * 1.7, 0.4, C / 2 + 0.3 + Math.sin(a) * 1.7);
      st.castShadow = true;
      g.add(st);
    }
    // sofá
    g.add(box(3.2, 0.5, 1, '#0ea5e9', 2.2, 0.4, C - 1.6), box(3.2, 0.8, 0.3, '#0284c7', 2.2, 0.65, C - 1));
    g.add(this.plant(0.7, C / 2), this.pendant(C / 2, C / 2, '#f59e0b'));
    this.roomSign(g, cell, '☕ Copa', 'dept-sign copa');
    this.world.add(g);
    this.pantrySpots[cell.b ?? '_'] = [
      V(1.2, 0, 1.6), V(2.8, 0, 1.7),
      V(C - 4.2, 0, C / 2 + 0.3), V(C - 1, 0, C / 2 + 0.3),
      V(C - 2.6, 0, C / 2 + 1.9), V(C - 2.6, 0, C / 2 - 1.3),
    ].map((p) => p.add(o));
  }

  /** Sala de Reunião Geral (andar da Diretoria): palco do CEO, telão e espaço para todo mundo em pé. */
  buildMeetingRoom(cell) {
    const g = new THREE.Group();
    g.position.copy(this.origin(cell));
    const C = this.C;
    g.add(box(C, 0.12, C, '#e0e7ff', C / 2, 0.06, C / 2));
    const rug = box(C - 1.6, 0.03, C - 3.4, '#c7d2fe', C / 2, 0.135, C / 2 + 1.2);
    rug.castShadow = false;
    g.add(rug);
    this.roomWalls(g, cell, '#6366f1', '#eef2ff');
    // palco e púlpito do CEO
    g.add(box(C - 2, 0.25, 2, '#475569', C / 2, 0.2, 1.3));
    g.add(box(0.9, 1.1, 0.5, '#1e293b', C / 2 + 2.2, 0.85, 1.1), box(1, 0.08, 0.6, '#6366f1', C / 2 + 2.2, 1.42, 1.1));
    // telão
    g.add(box(4.4, 2.2, 0.1, '#0f172a', C / 2, 2.25, 0.15));
    const view = new THREE.Mesh(new THREE.PlaneGeometry(4.1, 1.9), new THREE.MeshStandardMaterial({ color: '#1e1b4b', emissive: '#6366f1', emissiveIntensity: 0.55 }));
    view.position.set(C / 2, 2.25, 0.21);
    g.add(view);
    for (let i = 0; i < 4; i++) g.add(box(0.5, 0.15 + i * 0.25, 0.02, ['#22c55e', '#eab308', '#ec4899', '#38bdf8'][i], C / 2 - 1.2 + i * 0.7, 1.6 + (0.15 + i * 0.25) / 2, 0.23));
    g.add(this.plant(0.7, 0.7), this.plant(C - 0.7, 0.7), this.plant(0.7, C - 0.7), this.plant(C - 0.7, C - 0.7));
    g.add(this.pendant(C / 2 - 2, C / 2 + 1, '#6366f1'), this.pendant(C / 2 + 2, C / 2 + 1, '#6366f1'));
    this.roomSign(g, cell, '📣 Reunião Geral', 'dept-sign sala', () => this.onSelectMeeting?.());
    this.world.add(g);
    this.meetingCEO = V(cell.x + C / 2, cell.y, cell.z + 1.3);
  }

  /** Lugares em fileiras na sala de reunião (quem é mais importante fica na frente). */
  meetingSpots(n) {
    const cell = this.cells.get('reuniao');
    if (!cell) return [];
    // cabe todo mundo dentro da sala: até 8 por fileira, espaçamento encolhe se precisar
    const C = this.C, perRow = Math.max(3, Math.min(8, n)), rows = Math.ceil(n / perRow);
    const gx = Math.min(1.15, (C - 1) / perRow), gz = Math.min(1.15, (C - 4.2) / Math.max(1, rows));
    const spots = [];
    for (let k = 0; k < n; k++) {
      const row = Math.floor(k / perRow), col = k % perRow;
      const inRow = Math.min(perRow, n - row * perRow);
      const x = C / 2 + (col - (inRow - 1) / 2) * gx;
      spots.push(V(cell.x + x, cell.y, cell.z + 3.4 + row * gz));
    }
    return spots;
  }
  /** Chama todo mundo para a sala de reunião. ids já em ordem de importância. */
  startMeeting(ids) {
    const spots = this.meetingSpots(ids.length);
    ids.forEach((id, k) => {
      const a = this.actors.get(id);
      if (!a || !spots[k]) return;
      a.meeting = spots[k];
      a.visiting = false;
      // sai em ondas, para não formar fila no elevador
      a.queue = [{ wait: (k % 6) * 0.5 }, { walk: this.route(a.group.position, spots[k]) }];
    });
  }

  endMeeting() {
    for (const a of this.actors.values()) {
      if (!a.meeting) continue;
      a.meeting = null;
      a.thinking = false;
      a.queue = [{ wait: Math.random() * 1.5 }, { walkHome: true }];
    }
  }

  setThinking(agentId, on) {
    for (const a of this.actors.values()) a.thinking = a.id === agentId && on;
  }

  /** Mostra o andar da reunião; na 1ª pessoa, coloca você no palco olhando para a equipe. */
  goToMeeting(firstPerson = false) {
    const cell = this.cells.get('reuniao');
    if (!cell) return;
    const f = this.floors.find((x) => x.b === cell.b && Math.abs(x.y - cell.y) < 0.5);
    if (!f) return;
    if (firstPerson) {
      this.enterFirstPerson(f.key);
      this.fp.cam.position.set(this.meetingCEO.x, cell.y + 2.05, cell.z + 0.75);
      this.fp.cam.rotation.set(-0.18, Math.PI, 0, 'YXZ'); // do palco, olhando para a plateia
    } else this.focusFloor(f.key);
  }
  /** Salas sem departamento: reunião (mesa grande e TV) ou lounge (sofás e estante). */
  buildDecor(cell, kind) {
    const g = new THREE.Group();
    g.position.copy(this.origin(cell));
    const C = this.C;
    this.roomFloor(g, cell.color, 0.9);
    this.roomWalls(g, cell, '#94a3b8');
    if (kind === 'reuniao') {
      g.add(box(4.6, 0.12, 2, '#78350f', C / 2, 0.86, C / 2 + 0.4), box(0.3, 0.8, 1, '#44403c', C / 2, 0.42, C / 2 + 0.4));
      for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
        const x = C / 2 - 1.6 + i * 1.6, z = C / 2 + 0.4 + s * 1.5;
        g.add(box(0.6, 0.1, 0.6, '#1e293b', x, 0.5, z), box(0.6, 0.6, 0.1, '#1e293b', x, 0.85, z + s * 0.28));
      }
      const tx = cell.side === 'n' ? C - 2 : C / 2;
      g.add(box(2.8, 1.6, 0.08, '#0f172a', tx, 1.6, 0.15));
      const tv = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.4), new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: cell.color, emissiveIntensity: 0.5 }));
      tv.position.set(tx, 1.6, 0.2);
      g.add(tv);
      this.roomSign(g, cell, '📊 Reunião', 'dept-sign sala');
    } else {
      g.add(box(3, 0.45, 1, '#6366f1', C / 2, 0.35, 1.2), box(3, 0.7, 0.3, '#4f46e5', C / 2, 0.6, 0.75));
      g.add(box(1, 0.45, 2.4, '#6366f1', 1.1, 0.35, C / 2 + 0.6), box(0.3, 0.7, 2.4, '#4f46e5', 0.65, 0.6, C / 2 + 0.6));
      g.add(box(1.6, 0.1, 1, '#fafaf9', C / 2, 0.5, C / 2 + 0.3), box(0.1, 0.4, 0.1, '#57534e', C / 2, 0.25, C / 2 + 0.3));
      const rug = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.03, 16), mat(tint(cell.color, 0.5).getStyle()));
      rug.position.set(C / 2, 0.135, C / 2 + 0.3);
      g.add(rug);
      g.add(this.shelf(C - 0.35, C / 2, -Math.PI / 2, hash(cell.x + '' + cell.z + cell.y)));
      g.add(this.plant(C - 0.8, C - 0.8), this.plant(0.8, C - 0.8), this.plant(0.8, 0.8));
      this.roomSign(g, cell, kind === 'recepcao' ? '🛎️ Recepção' : '🛋️ Lounge', kind === 'recepcao' ? 'dept-sign' : 'dept-sign sala');
    }
    g.add(this.pendant(C / 2, C / 2, cell.color));
    this.world.add(g);
  }

  /** Núcleo central: elevador de vidro, escada e paredes de concreto. */
  buildCore(b, y, color) {
    const P = this.P, C = this.C, ox = b.ox + P, oz = b.oz + P;
    const cell = { x: ox, y, z: oz, side: 's' };
    const g = new THREE.Group();
    g.position.set(ox, y, oz);
    g.userData.buildingId = b.id;
    g.add(box(C, 0.12, C, '#cbd5e1', C / 2, 0.06, C / 2));
    this.roomWalls(g, cell, color, '#e2e8f0');
    // poço do elevador (vidro, com cabine)
    const ex = C / 2, ez = C - 1.3;
    for (const [dx, dz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) g.add(box(0.12, FH, 0.12, '#334155', ex + dx, FH / 2, ez + dz));
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(2.2, FH, 2.2), this.glass);
    shaft.position.set(ex, FH / 2, ez);
    g.add(shaft);
    g.add(box(2, 0.15, 2, '#94a3b8', ex, 0.2, ez));
    const ind = box(0.6, 0.22, 0.05, '#0f172a', ex, 2.85, C + 0.12);
    const light = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.14), new THREE.MeshBasicMaterial({ color: '#22c55e' }));
    light.position.set(ex, 2.85, C + 0.15);
    g.add(ind, light);
    // escada em zigue-zague no fundo do núcleo
    for (let i = 0; i < 8; i++) g.add(box(1.4, 0.3 + i * 0.3, 0.45, '#a8a29e', 1.2, (0.3 + i * 0.3) / 2, 0.6 + i * 0.45));
    g.add(box(0.08, 1, 3.6, '#475569', 1.95, 1.9, 2.2));
    // banheiros
    g.add(box(2.6, 2.6, 2.6, '#f1f5f9', C - 1.5, 1.3, 1.5));
    const wc = label('🚻', 'floor-sign wc');
    wc.position.set(C - 1.5, 2.9, 2.9);
    wc.userData.decor = true;
    g.add(wc);
    this.colliders.push({ y, x0: ox + C - 2.8, x1: ox + C - 0.2, z0: oz + 0.2, z1: oz + 2.8 }, { y, x0: ox + 0.5, x1: ox + 2, z0: oz + 0.3, z1: oz + 4.2 });
    this.world.add(g);
  }
  buildBuilding(b) {
    const { x: sx, z: sz } = this.size;
    const m = MARGIN, x0 = -m, x1 = sx + m, z0 = -m, z1 = sz + m;
    const bw = x1 - x0, bd = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const H = FH - 0.4, ox = b.ox, oz = b.oz;
    const L = this.linesOf({ ox: 0, oz: 0, rows: this.grid.rows });
    const W = 1.5; // meia largura das aberturas (porta e passarela)
    const holes = (face, y) => (this.holes?.get(b.id) ?? []).filter((h) => h.face === face && Math.abs(h.y - y) < 0.5).map((h) => h.u);
    const parts = (a, c, us) => {
      let out = [[a, c]];
      for (const u of us) out = out.flatMap(([s, e]) => (u + W <= s || u - W >= e ? [[s, e]] : [[s, u - W], [u + W, e]].filter(([p, q]) => q - p > 0.05)));
      return out;
    };
    const isFree = (v, us, slack = 0.9) => us.every((u) => Math.abs(v - u) > W + slack);
    const ext = (s, e, a, c) => [s === a ? s - 1 : s, e === c ? e + 1 : e]; // colisores passam dos cantos
    const frame = (fr, face, u) => {
      // batentes e verga de uma abertura na fachada
      const along = face === 's' || face === 'n';
      const zf = face === 's' ? z1 : face === 'n' ? z0 : null, xf = face === 'e' ? x1 : face === 'w' ? x0 : null;
      const post = (d) => (along ? box(0.25, 3, 0.4, '#1f2937', u + d, 1.5, zf) : box(0.4, 3, 0.25, '#1f2937', xf, 1.5, u + d));
      fr.add(post(-W), post(W), along ? box(2 * W + 0.25, 0.3, 0.4, '#1f2937', u, 3, zf) : box(0.4, 0.3, 2 * W + 0.25, '#1f2937', xf, 3, u));
    };
    for (const f of b.floors) {
      const g = new THREE.Group();
      g.position.set(ox, f.y, oz);
      Object.assign(g.userData, { floorY: f.y, slab: true, buildingId: b.id });
      g.add(box(bw, 0.4, bd, '#e7e5e4', cx, -0.2, cz)); // laje (piso dos corredores)
      // passadeira colorida nos corredores
      for (const h of L.h) { const r = box(sx, 0.02, 1.2, tint(f.color, 0.72).getStyle(), sx / 2, 0.01, h); r.castShadow = false; g.add(r); }
      for (const v of L.v) { const r = box(1.2, 0.025, sz, tint(f.color, 0.72).getStyle(), v, 0.012, sz / 2); r.castShadow = false; g.add(r); }
      // faixa colorida na borda da laje
      g.add(box(bw + 0.08, 0.36, 0.1, f.color, cx, -0.2, z1 + 0.02), box(0.1, 0.36, bd + 0.08, f.color, x1 + 0.02, -0.2, cz));
      g.add(box(bw + 0.08, 0.36, 0.1, f.color, cx, -0.2, z0 - 0.02), box(0.1, 0.36, bd + 0.08, f.color, x0 - 0.02, -0.2, cz));
      // fachadas do fundo (norte e oeste): parede com janelas, aberta onde há porta ou passarela
      const fN = holes('n', f.y), fW = holes('w', f.y);
      for (const [s0, e0] of parts(x0, x1, fN)) {
        g.add(box(e0 - s0, H, 0.3, '#e2e8f0', (s0 + e0) / 2, H / 2, z0 + 0.15));
        const [s, e] = ext(s0, e0, x0, x1);
        this.colliders.push({ y: f.y, x0: ox + s, x1: ox + e, z0: oz + z0 - 1, z1: oz + z0 + 0.35 });
      }
      for (const [s0, e0] of parts(z0, z1, fW)) {
        g.add(box(0.3, H, e0 - s0, '#e2e8f0', x0 + 0.15, H / 2, (s0 + e0) / 2));
        const [s, e] = ext(s0, e0, z0, z1);
        this.colliders.push({ y: f.y, x0: ox + x0 - 1, x1: ox + x0 + 0.35, z0: oz + s, z1: oz + e });
      }
      for (let x = x0 + 2; x < x1 - 1.5; x += 2.6) if (isFree(x, fN)) g.add(box(1.7, 2.4, 0.34, '#60a5fa', x, 2.1, z0 + 0.15));
      for (let z = z0 + 2; z < z1 - 1.5; z += 2.6) if (isFree(z, fW)) g.add(box(0.34, 2.4, 1.7, '#60a5fa', x0 + 0.15, 2.1, z));
      for (const u of fN) frame(g, 'n', u);
      for (const u of fW) frame(g, 'w', u);
      // pilares de canto
      for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) g.add(box(0.8, FH, 0.8, '#475569', px, FH / 2 - 0.4, pz));
      // forro com luminárias (é o teto do andar de baixo)
      if (f.level > 0) this.ceilingLights(g, -0.42);
      this.world.add(g);

      // fachadas da frente (sul e leste): pele de vidro com caixilhos e brise (some quando o andar está em foco)
      const fr = new THREE.Group();
      fr.position.set(ox, f.y, oz);
      Object.assign(fr.userData, { floorY: f.y, front: true, buildingId: b.id });
      const fS = holes('s', f.y), fE = holes('e', f.y);
      for (const [s0, e0] of parts(x0, x1, fS)) {
        const gs = new THREE.Mesh(new THREE.BoxGeometry(e0 - s0, H, 0.08), this.glass);
        gs.position.set((s0 + e0) / 2, H / 2, z1);
        fr.add(gs, box(e0 - s0, 0.1, 0.16, '#334155', (s0 + e0) / 2, 1.1, z1));
        const [s, e] = ext(s0, e0, x0, x1);
        this.colliders.push({ y: f.y, x0: ox + s, x1: ox + e, z0: oz + z1 - 0.35, z1: oz + z1 + 1 });
      }
      for (const [s0, e0] of parts(z0, z1, fE)) {
        const ge = new THREE.Mesh(new THREE.BoxGeometry(0.08, H, e0 - s0), this.glass);
        ge.position.set(x1, H / 2, (s0 + e0) / 2);
        fr.add(ge, box(0.16, 0.1, e0 - s0, '#334155', x1, 1.1, (s0 + e0) / 2));
        const [s, e] = ext(s0, e0, z0, z1);
        this.colliders.push({ y: f.y, x0: ox + x1 - 0.35, x1: ox + x1 + 1, z0: oz + s, z1: oz + e });
      }
      for (let x = x0 + 2.6; x < x1 - 0.5; x += 2.6) if (isFree(x, fS, 0.1)) fr.add(box(0.12, H, 0.16, '#334155', x, H / 2, z1));
      for (let z = z0 + 2.6; z < z1 - 0.5; z += 2.6) if (isFree(z, fE, 0.1)) fr.add(box(0.16, H, 0.12, '#334155', x1, H / 2, z));
      fr.add(box(bw + 0.6, 0.12, 0.7, tint(f.color, 0.15).getStyle(), cx + 0.3, H - 0.1, z1 + 0.35), box(0.7, 0.12, bd, tint(f.color, 0.15).getStyle(), x1 + 0.35, H - 0.1, cz));
      for (const u of fS) frame(fr, 's', u);
      for (const u of fE) frame(fr, 'e', u);
      this.world.add(fr);

      const n = f.level === 0 ? 'Térreo' : `${f.level}º andar`;
      const sign = label(`<b>${n}</b> · ${escape(f.name)}`, 'floor-sign');
      sign.position.set(ox + x0 - 0.6, f.y + FH / 2, oz + z1 + 0.6);
      Object.assign(sign.userData, { floorY: f.y, buildingId: b.id });
      this.world.add(sign);
    }
  }
  ceilingLights(g, y) {
    const L = this.linesOf({ ox: 0, oz: 0, rows: this.grid.rows }); // dentro do grupo do prédio (coordenadas locais)
    for (const h of L.h) for (let x = 2; x < this.size.x; x += 4) g.add(this.lightPanel(x, y, h, 1.4, 0.5));
    for (const v of L.v) for (let z = 2; z < this.size.z; z += 4) g.add(this.lightPanel(v, y, z, 0.5, 1.4));
  }
  lightPanel(x, y, z, w, d) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), new THREE.MeshBasicMaterial({ color: '#fef9c3' }));
    m.position.set(x, y, z);
    return m;
  }

  buildRoof(b, central = false) {
    const { x: sx, z: sz } = this.size;
    const m = MARGIN, x0 = -m, x1 = sx + m, z0 = -m, z1 = sz + m;
    const bw = x1 - x0, bd = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const top = b.floors.length * FH;
    const g = new THREE.Group();
    Object.assign(g.userData, { roof: true, floorY: top, slab: true, buildingId: b.id });
    g.position.set(b.ox, top, b.oz);
    g.add(box(bw + 0.4, 0.5, bd + 0.4, '#94a3b8', cx, -0.2, cz));
    g.add(box(bw - 0.4, 0.04, bd - 0.4, '#a8a29e', cx, 0.07, cz));
    this.ceilingLights(g, -0.47);
    // platibanda
    for (const [w, d, x, z] of [[bw + 0.4, 0.4, cx, z0], [bw + 0.4, 0.4, cx, z1], [0.4, bd + 0.4, x0, cz], [0.4, bd + 0.4, x1, cz]]) {
      g.add(box(w, 1, d, '#e2e8f0', x, 0.5, z), box(w + 0.1, 0.12, d + 0.1, '#475569', x, 1.05, z));
    }
    // placas solares
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
      const p = new THREE.Group();
      p.add(box(2, 0.08, 1.3, '#1e3a8a'), box(2.1, 0.04, 1.4, '#cbd5e1', 0, -0.05, 0));
      p.position.set(2 + i * 2.6, 0.75, 1.5 + j * 1.9);
      p.rotation.x = -0.45;
      g.add(p, box(0.1, 0.6, 0.1, '#64748b', 2 + i * 2.6, 0.35, 1.5 + j * 1.9));
    }
    // casa de máquinas do elevador sobre o núcleo
    const P = this.P, C = this.C;
    g.add(box(C - 1, 2.6, C - 1, '#e2e8f0', P + C / 2, 1.3, P + C / 2), box(C - 0.6, 0.25, C - 0.6, '#475569', P + C / 2, 2.7, P + C / 2));
    g.add(box(1.2, 2, 0.1, '#64748b', P + C / 2, 1, P + C - 0.45));
    if (central) {
      // heliponto, caixa d'água e antena: só no prédio Central
      const hx = sx * 0.72, hz = sz * 0.72, r = Math.min(sx, sz) * 0.2;
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.12, 24), mat('#334155'));
      pad.position.set(hx, 0.12, hz);
      pad.receiveShadow = true;
      const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.78, r * 0.88, 32), new THREE.MeshBasicMaterial({ color: '#facc15' }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(hx, 0.19, hz);
      g.add(pad, ring);
      const hw = r * 0.18, hh = r * 0.9;
      for (const dx of [-hh / 3, hh / 3]) { const bx = box(hw, 0.03, hh, '#f8fafc', hx + dx, 0.2, hz); bx.castShadow = false; g.add(bx); }
      { const bx = box(hh * 0.66, 0.03, hw, '#f8fafc', hx, 0.2, hz); bx.castShadow = false; g.add(bx); }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 2.2, 14), mat('#38bdf8'));
      tank.position.set(P + C / 2 - 1.6, 4.3, P + C / 2);
      tank.castShadow = true;
      const lid = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.5, 14), mat('#0284c7'));
      lid.position.set(P + C / 2 - 1.6, 5.65, P + C / 2);
      g.add(tank, lid);
      g.add(box(0.12, 4, 0.12, '#475569', P + C / 2 + 2, 4.8, P + C / 2 + 1));
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: '#ef4444' }));
      tip.position.set(P + C / 2 + 2, 6.9, P + C / 2 + 1);
      g.add(tip);
    }
    // ar-condicionado
    for (let i = 0; i < 3; i++) {
      const ax = sx * 0.15 + i * 2.2, az = sz - 1.5;
      g.add(box(1.8, 1.1, 1.2, '#d1d5db', ax, 0.6, az));
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 12), mat('#1f2937'));
      fan.position.set(ax, 1.18, az);
      g.add(fan);
    }
    const roofSign = label(central ? '🏢 Keita Enterprise' : `🏢 ${escape(b.name)}`, 'floor-sign roof');
    roofSign.position.set(P + C / 2, central ? 7.6 : 4.2, P + C / 2);
    g.add(roofSign);
    this.world.add(g);
  }

  /** Passarela de vidro no 1º andar, ligando um prédio ao Central. */
  buildWalkway(p) {
    const g = new THREE.Group();
    Object.assign(g.userData, { floorY: FH, bridge: true, buildingId: null });
    g.position.y = FH;
    const alongX = Math.abs(p.a.x - p.b.x) > Math.abs(p.a.z - p.b.z);
    const lo = (alongX ? Math.min(p.a.x, p.b.x) : Math.min(p.a.z, p.b.z)) - 1.6;
    const hi = (alongX ? Math.max(p.a.x, p.b.x) : Math.max(p.a.z, p.b.z)) + 1.6;
    const len = hi - lo, mid = (lo + hi) / 2, c = alongX ? p.a.z : p.a.x, w = p.largura ?? 3;
    // B(comprimento, altura, largura, cor, posição ao longo, y, posição de lado)
    const B = (Lx, h, Wd, color, u, y, v) => (alongX ? box(Lx, h, Wd, color, u, y, v) : box(Wd, h, Lx, color, v, y, u));
    g.add(B(len, 0.35, w + 0.4, '#cbd5e1', mid, -0.18, c), B(len, 0.04, 1.2, '#93c5fd', mid, 0.02, c));
    for (const sgn of [-1, 1]) {
      const side = c + (sgn * w) / 2;
      const vg = new THREE.Mesh(alongX ? new THREE.BoxGeometry(len, 1.1, 0.06) : new THREE.BoxGeometry(0.06, 1.1, len), this.glass);
      vg.position.set(alongX ? mid : side, 0.6, alongX ? side : mid);
      g.add(vg, B(len, 0.08, 0.12, '#475569', mid, 1.18, side));
      this.colliders.push(alongX ? { y: FH, x0: lo, x1: hi, z0: side - 0.1, z1: side + 0.1 } : { y: FH, x0: side - 0.1, x1: side + 0.1, z0: lo, z1: hi });
    }
    g.add(B(len, 0.12, w + 0.8, '#e2e8f0', mid, 3.1, c));
    for (const t of [0.3, 0.7]) {
      const u = lo + len * t;
      g.add(B(0.5, FH, 0.5, '#64748b', u, -FH / 2, c));
      this.colliders.push(alongX ? { y: 0, x0: u - 0.3, x1: u + 0.3, z0: c - 0.3, z1: c + 0.3 } : { y: 0, x0: c - 0.3, x1: c + 0.3, z0: u - 0.3, z1: u + 0.3 });
    }
    this.walkways = [...(this.walkways ?? []), { alongX, lo, hi, c, w }];
    this.world.add(g);
  }
  onWalkway(p) {
    return (this.walkways ?? []).some(({ alongX, lo, hi, c, w }) => {
      const u = alongX ? p.x : p.z, v = alongX ? p.z : p.x;
      return u >= lo && u <= hi && Math.abs(v - c) <= w / 2;
    });
  }
  buildOutdoors() {
    const g = new THREE.Group();
    Object.assign(g.userData, { allFloors: true, buildingId: null });
    const { nos: nodeMap, arestas: edges } = this.mesh;
    const pa = this.campus.patio, half = pa.size / 2, bb = this.campus.bbox;
    // calçadas sobre a malha de ruas (as rotas dos funcionários andam por elas)
    const segs = [];
    const sidewalk = (a, b, w = 3) => {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 0.05) return;
      segs.push([a, b]);
      const s = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z)
        ? box(len + w, 0.14, w, '#d6d3d1', (a.x + b.x) / 2, -0.15, a.z)
        : box(w, 0.14, len + w, '#d6d3d1', a.x, -0.15, (a.z + b.z) / 2);
      s.castShadow = false;
      g.add(s);
    };
    const doneItems = new Set();
    for (const [id, entries] of edges) for (const { para: toPath } of entries) {
      const k = [id, toPath].sort().join('|');
      if (doneItems.has(k)) continue;
      doneItems.add(k);
      const a = nodeMap.get(id), b = nodeMap.get(toPath);
      if (a.y > 0.5 || b.y > 0.5) continue; // passarela
      if (Math.abs(a.x - b.x) > 0.05 && Math.abs(a.z - b.z) > 0.05) { const q = { x: b.x, z: a.z }; sidewalk(a, q); sidewalk(q, b); } else sidewalk(a, b);
    }
    // pátio com chafariz, bancos e plantas
    g.add(box(pa.size, 0.16, pa.size, '#e7e5e4', pa.cx, -0.13, pa.cz));
    for (let d = -half + 3; d < half; d += 3) {
      const l1 = box(0.05, 0.02, pa.size, '#d6d3d1', pa.cx + d, -0.04, pa.cz), l2 = box(pa.size, 0.02, 0.05, '#d6d3d1', pa.cx, -0.04, pa.cz + d);
      l1.castShadow = l2.castShadow = false;
      g.add(l1, l2);
    }
    const source = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 0.6, 20), mat('#94a3b8'));
    source.position.set(pa.cx, 0.1, pa.cz);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.1, 20), new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.25 }));
    water.position.set(pa.cx, 0.42, pa.cz);
    g.add(source, water, box(0.3, 1.6, 0.3, '#bae6fd', pa.cx, 1.1, pa.cz));
    this.colliders.push({ y: 0, x0: pa.cx - 2.7, x1: pa.cx + 2.7, z0: pa.cz - 2.7, z1: pa.cz + 2.7 });
    for (const [dx, dz, routine] of [[0, -5, 0], [0, 5, 0], [-5, 0, 1], [5, 0, 1]]) {
      g.add(routine ? box(0.7, 0.45, 2.4, '#a16207', pa.cx + dx, 0.25, pa.cz + dz) : box(2.4, 0.45, 0.7, '#a16207', pa.cx + dx, 0.25, pa.cz + dz));
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(this.plant(pa.cx + sx * (half - 1.5), pa.cz + sz * (half - 1.5)));
    // marquise na porta principal do Central
    const d0 = this.buildings[0].portas[0].outer;
    g.add(box(7, 0.25, 4, '#334155', d0.x, 3.4, d0.z + 1.5), box(7.1, 0.08, 4.1, '#f59e0b', d0.x, 3.25, d0.z + 1.5));
    for (const dx of [-3.2, 3.2]) {
      g.add(box(0.2, 3.4, 0.2, '#475569', d0.x + dx, 1.6, d0.z + 3.3));
      this.colliders.push({ y: 0, x0: d0.x + dx - 0.2, x1: d0.x + dx + 0.2, z0: d0.z + 3.1, z1: d0.z + 3.5 });
    }
    // rua ao sul do pátio
    const ry = pa.cz + half + 9, rx = (bb.x0 + bb.x1) / 2, rw = bb.x1 - bb.x0 + 120;
    sidewalk({ x: pa.cx, z: pa.cz + half }, { x: pa.cx, z: ry - 4.6 });
    g.add(box(rw, 0.1, 9, '#374151', rx, -0.12, ry));
    g.add(box(rw, 0.25, 0.4, '#9ca3af', rx, -0.08, ry - 4.6), box(rw, 0.25, 0.4, '#9ca3af', rx, -0.08, ry + 4.6));
    for (let x = -rw / 2; x < rw / 2; x += 5) { const d = box(2.4, 0.02, 0.25, '#f8fafc', rx + x, -0.06, ry); d.castShadow = false; g.add(d); }
    for (let i = 0; i < 6; i++) { const f = box(0.6, 0.02, 8, '#f8fafc', pa.cx - 3 + i * 1.2, -0.06, ry); f.castShadow = false; g.add(f); }
    for (let x = bb.x0; x <= bb.x1; x += 12) g.add(this.lamp(x, ry - 5.3));
    const cars = ['#ef4444', '#3b82f6', '#f8fafc', '#facc15', '#10b981'];
    [bb.x0 - 12, bb.x0 + 6, pa.cx + 14, bb.x1 - 8, bb.x1 + 14].forEach((x, i) => g.add(this.car(x, ry + (i % 2 ? 2.2 : -2.2), cars[i], i % 2 ? Math.PI : 0)));
    // árvores longe dos prédios, das calçadas, do pátio e da rua
    const distSeg = (x, z, [a, b]) => {
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
      return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
    };
    const vacant = (x, z) => !this.buildings.some((b) => x > b.x0 - 3 && x < b.x1 + 3 && z > b.z0 - 3 && z < b.z1 + 3)
      && !(Math.abs(x - pa.cx) < half + 2 && Math.abs(z - pa.cz) < half + 2)
      && !(z > ry - 7.5 && z < ry + 7.5)
      && segs.every((sg) => distSeg(x, z, sg) > 3.5);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.z0 + bb.z1) / 2, R = Math.max(bb.x1 - bb.x0, bb.z1 - bb.z0) / 2;
    for (let i = 0; i < 44; i++) {
      const ang = (i / 44) * Math.PI * 2 + 0.3, r = R + 8 + (hash('t' + i) % 14);
      const x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
      if (vacant(x, z)) g.add(this.tree(x, z, 0.8 + (hash('s' + i) % 5) / 6));
    }
    for (let x = bb.x0; x <= bb.x1; x += 7) for (let z = bb.z0; z <= bb.z1; z += 7) {
      if (hash(`a${x | 0}:${z | 0}`) % 3 === 0 && vacant(x, z)) g.add(this.tree(x, z, 0.7 + (hash(`b${x | 0}`) % 4) / 6));
    }
    this.world.add(g);
  }
  lamp(x, z) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4.4, 6), mat('#334155'));
    pole.position.y = 2.2;
    pole.castShadow = true;
    g.add(pole, box(1.2, 0.1, 0.1, '#334155', 0.5, 4.35, 0));
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), new THREE.MeshBasicMaterial({ color: '#fde68a' }));
    bulb.position.set(1, 4.27, 0);
    g.add(bulb);
    g.position.set(x, 0, z);
    g.rotation.y = -Math.PI / 2;
    return g;
  }

  car(x, z, color, rotation) {
    const g = new THREE.Group();
    g.add(box(3.4, 0.7, 1.6, color, 0, 0.55, 0), box(1.9, 0.6, 1.4, color, -0.2, 1.15, 0));
    g.add(box(1.75, 0.5, 1.45, '#1e293b', -0.2, 1.15, 0));
    for (const [dx, dz] of [[-1.1, -0.8], [1.1, -0.8], [-1.1, 0.8], [1.1, 0.8]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.25, 10), mat('#111827'));
      w.rotation.x = Math.PI / 2;
      w.position.set(dx, 0.33, dz);
      g.add(w);
    }
    g.add(box(0.05, 0.18, 0.35, '#fef08a', 1.72, 0.65, -0.5), box(0.05, 0.18, 0.35, '#fef08a', 1.72, 0.65, 0.5));
    g.position.set(x, 0, z);
    g.rotation.y = rotation;
    return g;
  }

  shelf(x, z, rotation, seed) {
    const g = new THREE.Group();
    g.add(box(1.8, 2, 0.45, '#92400e', 0, 1, 0));
    const colors = ['#ef4444', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#f97316', '#0ea5e9'];
    for (let r = 0; r < 3; r++) {
      g.add(box(1.7, 0.05, 0.42, '#78350f', 0, 0.35 + r * 0.6, 0.03));
      let bx = -0.75;
      for (let i = 0; bx < 0.7; i++) {
        const w = 0.12 + ((seed >> (i + r)) % 3) * 0.04, h = 0.35 + ((seed >> (i * 2 + r)) % 3) * 0.06;
        const b = box(w, h, 0.3, colors[(seed + i * 3 + r * 5) % colors.length], bx + w / 2, 0.38 + r * 0.6 + h / 2, 0.08);
        b.castShadow = false;
        g.add(b);
        bx += w + 0.02;
      }
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotation;
    return g;
  }

  pendant(x, z, color) {
    const g = new THREE.Group();
    g.add(box(0.03, 1.2, 0.03, '#334155', 0, FH - 1.05, 0));
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.4, 10, 1, true), mat(color, { side: THREE.DoubleSide }));
    shade.position.y = FH - 1.65;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: '#fef3c7' }));
    bulb.position.y = FH - 1.82;
    g.add(shade, bulb);
    g.position.set(x, 0, z);
    g.userData.pendant = true;
    return g;
  }

  /** Centraliza a câmera num andar (ou no prédio todo, com null). */
  focusFloor(key) {
    if (this.fp.on) return key == null ? undefined : this.enterFirstPerson(key);
    const f = key != null ? this.floors?.find((x) => x.key === key) : null;
    this.setCut(f ? f.key : null);
    this.panToBuilding(f ? this.bOf(f.b) : null, f ? f.y + 1.5 : null, 'andar');
  }
  /** Mostra um prédio inteiro (todos os andares); os outros somem. */
  focusBuilding(id) {
    if (this.fp.on) return;
    const b = this.buildings?.find((x) => x.id === id);
    this.setCut(null, b?.id ?? null);
    this.panToBuilding(b ?? null, null, 'edificio');
  }
  panToBuilding(b, y, taskMode) {
    let target, zoom;
    if (!b) { target = this.home.target.clone(); zoom = 1; } else {
      target = V(b.cx, y ?? (b.floors.length * FH) / 2 + 1, b.cz);
      zoom = (taskMode === 'andar' ? 1.35 : 0.95) * (this.span / this.towerSpan);
    }
    const delta = target.sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone(), zoom: [this.camera.zoom, zoom] };
  }
  plant(x, z) {
    const g = new THREE.Group();
    g.add(box(0.5, 0.5, 0.5, '#b45309', 0, 0.25, 0));
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), mat('#16a34a'));
    leaves.position.y = 0.95;
    leaves.castShadow = true;
    g.add(leaves);
    g.position.set(x, 0, z);
    return g;
  }

  tree(x, z, s) {
    const g = new THREE.Group();
    g.add(box(0.4, 1.4, 0.4, '#78350f', 0, 0.7, 0));
    const top = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.8, 6), mat('#15803d'));
    top.position.y = 2.6;
    top.castShadow = true;
    g.add(top);
    g.position.set(x, 0, z);
    g.scale.setScalar(s);
    return g;
  }

  buildDesk(cell, k, color, agentId) {
    this.screens ??= new Map();
    const p = this.deskPos(cell, k);
    const g = new THREE.Group();
    g.position.copy(p);
    g.add(box(2.2, 0.1, 1.1, '#d6a76c', 0, 0.78, 0));
    for (const [x, z] of [[-1, -0.45], [1, -0.45], [-1, 0.45], [1, 0.45]]) g.add(box(0.08, 0.76, 0.08, '#57534e', x, 0.38, z));
    g.add(box(0.12, 0.3, 0.12, '#374151', 0, 0.98, -0.3));
    g.add(box(1.0, 0.6, 0.07, '#1f2937', 0, 1.32, -0.32));
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.5), new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: color, emissiveIntensity: 0.35 }));
    screen.position.set(0, 1.32, -0.28);
    g.add(screen);
    g.add(box(0.7, 0.04, 0.25, '#e5e7eb', 0, 0.85, 0.15));
    g.add(box(0.15, 0.04, 0.2, '#e5e7eb', 0.55, 0.85, 0.15));
    // cadeira
    g.add(box(0.7, 0.1, 0.7, '#334155', 0, 0.5, 1.15), box(0.7, 0.8, 0.1, '#334155', 0, 0.95, 1.5), box(0.1, 0.45, 0.1, '#111827', 0, 0.25, 1.15));
    this.world.add(g);
    this.screens.set(agentId, screen);
  }

  buildAgent(a, color) {
    const h = hash(a.id);
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const legs = [box(0.16, 0.5, 0.18, '#1e293b', -0.1, 0.25, 0), box(0.16, 0.5, 0.18, '#1e293b', 0.1, 0.25, 0)];
    body.add(...legs);
    const shirt = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.62, 7), ownMaterial(color));
    shirt.position.y = 0.8;
    shirt.castShadow = true;
    body.add(shirt);
    const arms = [box(0.12, 0.5, 0.14, color, -0.33, 0.82, 0), box(0.12, 0.5, 0.14, color, 0.33, 0.82, 0)];
    arms.forEach((m) => (m.material = shirt.material));
    body.add(...arms);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 1), mat(SKIN[h % SKIN.length]));
    head.position.y = 1.36;
    head.castShadow = true;
    body.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat(HAIR[(h >>> 3) % HAIR.length]));
    hair.position.y = 1.4;
    hair.rotation.x = -0.25;
    body.add(hair);
    for (const x of [-0.09, 0.09]) {
      const eye = box(0.05, 0.07, 0.02, '#111827', x, 1.38, 0.25);
      eye.castShadow = false;
      body.add(eye);
    }
    const mouth = box(0.13, 0.035, 0.03, '#7f1d1d', 0, 1.255, 0.235);
    mouth.castShadow = false;
    body.add(mouth);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.52, 24), new THREE.MeshBasicMaterial({ color: '#9ca3af', transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    g.add(ring);
    const lbl = label(`<span class="dot"></span><span class="rk">${RANK_ICON[a.rank] ?? ''}</span><b class="nm">${escape(a.name)}</b><span class="st"></span>`, 'agent-label');
    lbl.position.y = 2.35;
    g.add(lbl);
    const bubble = label('', 'bubble');
    bubble.position.y = 2.95;
    bubble.visible = false;
    g.add(bubble);
    body.scale.setScalar(1.25);
    g.traverse((o: any) => { o.userData.agentId = a.id; o.castShadow = false; });
    lbl.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    lbl.element.addEventListener('click', () => this.onSelectAgent?.(a.id));
    this.scene.add(g);
    return {
      id: a.id, group: g, body, legs, arms, head, mouth, shirt, ring, speaking: false, pulse: 0, status: a.status, queue: [], walking: 0,
      labelObj: lbl, labelEl: lbl.element, nameEl: lbl.element.querySelector('.nm'), rankEl: lbl.element.querySelector('.rk'), bubble, bubbleTimer: null,
      idleTimer: 8 + Math.random() * 25, phase: Math.random() * 10,
    };
  }

  // ---------- interação ----------
  hit(e) {
    if (!e) this.pointer.set(0, 0); // 1ª pessoa: mira no centro
    else {
      const r = this.labels.domElement.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    }
    this.raycaster.setFromCamera(this.pointer, this.activeCam);
    const meshes = [...this.actors.values()].filter((a) => a.group.visible).map((a) => a.body);
    const hit = this.raycaster.intersectObjects(meshes, true)[0];
    return hit?.object.userData.agentId ?? null;
  }
  pick(e) {
    const id = this.hit(e);
    if (id) this.onSelectAgent?.(id);
  }
  select(agentId) {
    const prev = this.actors.get(this.selected);
    if (prev && prev.id !== agentId && prev.attn) {
      // volta a sentar
      prev.attn = null;
      if (!prev.queue.length) prev.queue = [{ walk: [prev.home.clone()] }];
    }
    for (const a of this.actors.values()) a.labelEl.classList.toggle('selected', a.id === agentId);
    this.selected = agentId;
  }
  focus(agentId) {
    const a = this.actors.get(agentId);
    if (!a) return;
    if (this.fp.on) return;
    const p = a.home ?? a.group.position;
    const b = this.buildingOf(p);
    const fl = b && this.floors?.find((f) => f.b === b.id && Math.abs(f.y - p.y) < 1);
    if (fl) this.setCut(fl.key);
    const zoom = Math.max(this.camera.zoom, (1.35 * this.span) / (this.towerSpan ?? this.span));
    const delta = a.group.position.clone().sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone(), zoom: [this.camera.zoom, zoom] };
  }
  /** Boca mexendo enquanto a voz do funcionário toca. */
  setSpeaking(agentId, on) {
    const a = this.actors.get(agentId);
    if (a) a.speaking = on;
  }
  pulseMouth(agentId) {
    const a = this.actors.get(agentId);
    if (a) a.pulse = 1;
  }

  speech(agentId, text, secs = 5) {
    const a = this.actors.get(agentId);
    if (!a) return;
    a.bubble.element.textContent = text;
    a.bubble.visible = true;
    clearTimeout(a.bubbleTimer);
    a.bubbleTimer = setTimeout(() => (a.bubble.visible = false), secs * 1000);
  }

  /** Um agente vai até a mesa de outro, fala com ele e volta. */
  visit(fromId, toId, text) {
    const a = this.actors.get(fromId), b = this.actors.get(toId);
    if (!a || !b || a.meeting || b.meeting) return;
    const spot = b.home.clone().add(new THREE.Vector3(0.9, 0, 0.3));
    a.queue = [
      { walk: this.route(a.group.position, spot) },
      { face: b.home },
      { fn: () => { this.speech(fromId, text, 4); } },
      { wait: 2.5 },
      { fn: () => this.speech(toId, 'Pode deixar! 👍', 3) },
      { wait: 1.5 },
      { walkHome: true },
    ];
    a.visiting = true;
  }

  // ---------- corte por andar ----------
  setCut(key, buildingId = null) {
    const f = key != null ? this.floors?.find((x) => x.key === key) : null;
    this.currentFloor = f ? f.key : null;
    this.currentBuilding = f ? f.b : this.buildings?.some((b) => b.id === buildingId) ? buildingId : null;
    this.floorY = f ? f.y : null;
    this.applyVisibility();
    this.onFloorChange?.(this.currentFloor, this.fp.on, this.fp.controls.isLocked, this.currentBuilding);
  }
  /** Prédio todo: tudo aparece. Andar escolhido: só ele, sem a fachada da frente (e, na 1ª pessoa, a laje de cima como teto). */
  applyVisibility() {
    const fy = this.floorY, bid = this.currentBuilding;
    const all = !this.fp.on && fy == null && bid == null;
    for (const child of this.world.children) {
      const u = child.userData, y = u.floorY ?? child.position.y, cb = u.buildingId ?? null;
      if (all || u.allFloors) child.visible = true;
      else if (this.fp.on) {
        // 1ª pessoa: o nível onde você está, em todos os prédios, mais a laje de cima como teto
        const f = fy ?? 0;
        child.visible = u.bridge || (Math.abs(y - f) < 0.5 ? !u.roof : !!u.slab && Math.abs(y - (f + FH)) < 0.5);
      } else if (fy == null) child.visible = cb === bid && !u.bridge; // um prédio inteiro
      else child.visible = cb === bid && Math.abs(y - fy) < 0.5 && !u.roof && !u.front; // um andar, sem a fachada da frente
    }
    // luminárias pendentes só aparecem com um andar aberto (no prédio todo atravessariam a laje de cima)
    const isOpen = this.fp.on || fy != null;
    for (const child of this.world.children) child.traverse?.((o) => { if (o.userData?.pendant) o.visible = isOpen; });
    this.labels.domElement.classList.toggle('overview', !isOpen);
    // escondidas pelo CSS na visão geral: marcar como invisíveis poupa o reposicionamento delas a cada quadro
    for (const a of this.actors.values()) if (a.labelObj) a.labelObj.visible = isOpen;
    for (const child of this.world.children) child.traverse?.((o: any) => {
      if (o.isCSS2DObject && /\b(dept-sign|wc)\b/.test(o.element.className)) o.visible = isOpen;
    });
    this.renderer.shadowMap.needsUpdate = true;
  }
  /** O funcionário aparece? Depende do modo: campus (todos), prédio, andar ou 1ª pessoa. */
  visibleAt(p) {
    if (this.fp.on) return Math.abs(p.y - (this.floorY ?? 0)) < 0.5;
    if (this.floorY == null && this.currentBuilding == null) return true;
    const b = this.buildingOf(p);
    if (b?.id !== this.currentBuilding) return false;
    return this.floorY == null || Math.abs(p.y - this.floorY) < 0.5;
  }
  // ---------- 1ª pessoa ----------
  setupFirstPerson() {
    const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 400); // o resize() acerta a proporção
    const controls = new PointerLockControls(cam, this.labels.domElement);
    this.fp = { on: false, cam, controls, keys: new Set(), vel: new THREE.Vector3() };
    controls.addEventListener('lock', () => this.onFloorChange?.(this.currentFloor, true, true, this.currentBuilding));
    controls.addEventListener('unlock', () => this.onFloorChange?.(this.currentFloor, true, false, this.currentBuilding));
    const isTyping = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    addEventListener('keydown', (e) => {
      if (!this.fp.on || isTyping()) return;
      const k = e.key.toLowerCase();
      if (k === 'e' || k === 'pageup') this.changeFloor(+1);
      else if (k === 'q' || k === 'pagedown') this.changeFloor(-1);
      else if (k === 'p') this.toPatio();
      else this.fp.keys.add(k);
    });
    addEventListener('keyup', (e) => this.fp.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.fp.keys.clear());
  }

  enterFirstPerson(key = this.currentFloor ?? (this.currentBuilding ? `${this.currentBuilding}:0` : null)) {
    const f = key != null ? this.floors?.find((x) => x.key === key) : null;
    const fp = this.fp;
    const first = !fp.on;
    fp.on = true;
    this.activeCam = fp.cam;
    this.controls.enabled = false;
    if (!f) {
      this.toPatio();
    } else {
      if (first || this.buildingOf(fp.cam.position)?.id !== f.b) {
        // sai do elevador do prédio, olhando para o corredor
        const e = this.elevator(f.y, this.bOf(f.b));
        fp.cam.position.set(e.out.x, f.y + 1.65, e.out.z + 0.4);
        fp.cam.rotation.set(0, Math.PI, 0, 'YXZ');
      } else fp.cam.position.y = f.y + 1.65;
      this.setFpY(f.y);
    }
    this.resize();
  }
  /** Tecla P: volta ao pátio, olhando para o prédio Central. */
  toPatio() {
    if (!this.fp.on || !this.campus) return;
    const pa = this.campus.patio;
    this.fp.cam.position.set(pa.cx, 1.65, pa.cz + 6);
    this.fp.cam.rotation.set(0, 0, 0, 'YXZ');
    this.setFpY(0);
  }
  /** Na 1ª pessoa: guarda o nível e descobre em que prédio e andar você está. */
  setFpY(y) {
    this.floorY = y;
    const b = this.buildingOf(this.fp.cam.position);
    this.currentBuilding = b?.id ?? null;
    this.currentFloor = (b && this.floors?.find((x) => x.b === b.id && Math.abs(x.y - y) < 0.5)?.key) ?? null;
    this.applyVisibility();
    this.onFloorChange?.(this.currentFloor, true, this.fp.controls.isLocked, this.currentBuilding);
  }
  exitFirstPerson() {
    const fp = this.fp;
    if (!fp.on) return;
    fp.on = false;
    fp.keys.clear();
    if (fp.controls.isLocked) fp.controls.unlock();
    this.activeCam = this.camera;
    this.controls.enabled = true;
    this.setCut(this.currentFloor, this.currentBuilding);
    this.resize();
  }

  changeFloor(dir) {
    const b = this.buildingOf(this.fp.cam.position);
    if (!b) return; // fora dos prédios não há elevador
    const lvl = Math.round((this.floorY ?? 0) / FH) + dir;
    const f = this.floors?.find((x) => x.b === b.id && x.level === lvl);
    if (!f) return;
    this.fp.cam.position.y = f.y + 1.65;
    this.setFpY(f.y);
  }
  moveFirstPerson(dt) {
    const fp = this.fp, k = fp.keys;
    const dir = V(
      (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0), 0,
      (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0),
    );
    const speed = k.has('shift') ? 9 : 4.5;
    const target = dir.lengthSq() ? dir.normalize().applyAxisAngle(V(0, 1, 0), fp.cam.rotation.y).multiplyScalar(speed) : V(0, 0, 0);
    fp.vel.lerp(target, Math.min(1, dt * 10));
    const prev = fp.cam.position.clone();
    const p = fp.cam.position.addScaledVector(fp.vel, dt);
    const bb = this.campus?.bbox ?? { x0: -MARGIN, x1: this.size.x + MARGIN, z0: -MARGIN, z1: this.size.z + MARGIN };
    p.x = THREE.MathUtils.clamp(p.x, bb.x0 - 8, bb.x1 + 8);
    p.z = THREE.MathUtils.clamp(p.z, bb.z0 - 8, bb.z1 + 14);
    // não atravessa paredes: empurra para fora pelo lado mais próximo
    const r = 0.3, fy = this.floorY ?? 0;
    for (const c of this.colliders ?? []) {
      if (Math.abs(c.y - fy) > 0.5) continue;
      if (p.x < c.x0 - r || p.x > c.x1 + r || p.z < c.z0 - r || p.z > c.z1 + r) continue;
      const pushes = [[c.x0 - r - p.x, 0], [c.x1 + r - p.x, 0], [0, c.z0 - r - p.z], [0, c.z1 + r - p.z]];
      const [dx, dz] = pushes.reduce((a, b) => (Math.abs(a[0] + a[1]) < Math.abs(b[0] + b[1]) ? a : b));
      p.x += dx;
      p.z += dz;
    }
      // acima do térreo só há chão dentro dos prédios e nas passarelas
    if ((this.floorY ?? 0) > 0.5 && !this.buildingOf(p) && !this.onWalkway(p)) { p.x = prev.x; p.z = prev.z; }
    if ((this.buildingOf(p)?.id ?? null) !== this.currentBuilding) this.setFpY(this.floorY ?? 0);
  }
  // ---------- animação ----------
  resize() {
    // tamanho da área da cena (no layout novo ela não ocupa a janela toda)
    const area = this.renderer.domElement.parentElement;
    const w = area?.clientWidth || innerWidth, h = area?.clientHeight || innerHeight;
    const size = (this.span ?? 40) * 0.42;
    const aspect = w / h;
    Object.assign(this.camera, { left: -size * aspect, right: size * aspect, top: size, bottom: -size });
    this.camera.updateProjectionMatrix();
    this.fp.cam.aspect = aspect;
    this.fp.cam.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  tick() {
    this.timer.update();
    this.accumulated = (this.accumulated ?? 0) + this.timer.getDelta();
    const idle = !this.fp.on && !this.panTo && performance.now() - this.lastInteraction > IDLE_MS;
    if (idle && this.accumulated < 1 / IDLE_FPS) return;
    if (!idle) this.measureQuality(this.accumulated);
    const dt = Math.min(this.accumulated, 0.05);
    this.accumulated = 0;
    const t = this.timer.getElapsed();
    if (this.panTo) {
      const p = this.panTo;
      p.t = this.reduceMotion ? 1 : Math.min(1, p.t + dt * 2);
      const k = 1 - (1 - p.t) ** 3;
      this.controls.target.copy(p.start).addScaledVector(p.delta, k);
      this.camera.position.copy(p.cam).addScaledVector(p.delta, k);
      if (p.zoom) { this.camera.zoom = p.zoom[0] + (p.zoom[1] - p.zoom[0]) * k; this.camera.updateProjectionMatrix(); }
      if (p.t >= 1) this.panTo = null;
    }
    for (const a of this.actors.values()) {
      this.updateActor(a, dt, t);
      a.group.visible = this.visibleAt(a.group.position);
      if (this.fp.on) a.labelEl.style.opacity = a.group.position.distanceTo(this.fp.cam.position) < 16 && Math.abs(a.group.position.y + 1.6 - this.fp.cam.position.y) < 2 ? '1' : '0';
      else a.labelEl.style.opacity = '';
    }
    if (this.fp.on) this.moveFirstPerson(dt);
    else this.controls.update();
    this.renderer.render(this.scene, this.activeCam);
    this.labels.render(this.scene, this.activeCam);
  }

  /** Modo PC fraco: nitidez 1x e sem sombras, sem esperar o medidor de FPS. */
  setLowPower(on: boolean) {
    if (!on) return;
    this.qualityLevel = 2;
    this.renderer.setPixelRatio(1);
    this.sun.castShadow = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Menos movimento: a câmera vai direto ao destino e para sem deslizar. */
  setReduceMotion(on: boolean) {
    this.reduceMotion = on;
    this.controls.enableDamping = !on;
  }

  /** Mede o FPS só enquanto a cena está em movimento e baixa a qualidade um degrau se ficar abaixo do mínimo. */
  measureQuality(dt: number) {
    const m = (this.measurement ??= { quadros: 0, tempo: 0 });
    m.quadros++;
    m.tempo += dt;
    if (m.tempo < MEASURE_WINDOW_S) return;
    const fps = m.quadros / m.tempo;
    this.measurement = { quadros: 0, tempo: 0 };
    if (fps >= MIN_FPS || (this.qualityLevel ?? 0) >= 2) return;
    this.qualityLevel = (this.qualityLevel ?? 0) + 1;
    if (this.qualityLevel === 1) this.renderer.setPixelRatio(1);
    else { this.sun.castShadow = false; this.renderer.shadowMap.needsUpdate = true; }
    this.onQuality?.(this.qualityLevel, Math.round(fps));
  }

  updateActor(a, dt, t) {
    const pos = a.group.position;
    // selecionado (conversando com você): para onde está e vira para a câmera
    if (a.id === this.selected) {
      const cam = this.activeCam.position;
      const look = this.fp.on ? cam : pos.clone().add(V(this.camera.position.x - this.controls.target.x, 0, this.camera.position.z - this.controls.target.z));
      // se está sentado, levanta e dá um passo para fora da cadeira, na sua direção
      if (a.home && (a.attn || pos.distanceTo(a.home) < 0.1)) {
        if (!a.attn) {
          const d = V(look.x - a.home.x, 0, look.z - a.home.z);
          if (d.lengthSq() < 0.01) d.set(0, 0, 1);
          d.normalize();
          a.attn = a.home.clone().add(V(d.x * 0.7, 0, Math.max(0.5, d.z * 0.9)));
        }
        pos.lerp(a.attn, Math.min(1, dt * 5));
      }
      const ang = Math.atan2(look.x - pos.x, look.z - pos.z);
      a.group.rotation.y += angleDiff(a.group.rotation.y, ang) * Math.min(1, dt * 8);
      a.walking += (0 - a.walking) * Math.min(1, dt * 10);
      const flat = Math.hypot(cam.x - pos.x, cam.z - pos.z);
      const pitch = this.fp.on ? Math.atan2(cam.y - (pos.y + 1.7), flat) : 0.25;
      a.head.rotation.x += (THREE.MathUtils.clamp(-pitch, -0.5, 0.4) - a.head.rotation.x) * Math.min(1, dt * 6);
      a.head.rotation.z = 0;
      a.body.position.y = 0;
      for (const l of a.legs) l.rotation.x = 0;
      // gesticula de leve enquanto fala
      const g = a.speaking ? Math.sin(t * 4 + a.phase) * 0.25 : 0;
      a.arms[0].rotation.x += (-0.15 + g - a.arms[0].rotation.x) * Math.min(1, dt * 6);
      a.arms[1].rotation.x += (-0.15 - g * 0.6 - a.arms[1].rotation.x) * Math.min(1, dt * 6);
      this.animateMouth(a, dt, t);
      return;
    }
    // na reunião: chegou ao lugar, fica em pé olhando para o CEO (ou para você, na 1ª pessoa)
    if (a.meeting && !a.queue.length) {
      const fpHere = this.fp.on && Math.abs(this.activeCam.position.y - 1.65 - pos.y) < 1;
      const look = fpHere ? this.activeCam.position : this.meetingCEO ?? pos;
      const ang = Math.atan2(look.x - pos.x, look.z - pos.z);
      a.group.rotation.y += angleDiff(a.group.rotation.y, ang) * Math.min(1, dt * 6);
      a.walking += (0 - a.walking) * Math.min(1, dt * 10);
      a.body.position.y = 0;
      for (const l of a.legs) l.rotation.x = 0;
      const g = a.speaking ? Math.sin(t * 4 + a.phase) * 0.3 : 0;
      a.arms[0].rotation.x += (g - a.arms[0].rotation.x) * Math.min(1, dt * 6);
      a.arms[1].rotation.x += (-g * 0.6 - a.arms[1].rotation.x) * Math.min(1, dt * 6);
      a.head.rotation.z = a.thinking ? Math.sin(t * 2 + a.phase) * 0.12 : 0;
      a.head.rotation.x += (0 - a.head.rotation.x) * Math.min(1, dt * 6);
      this.animateMouth(a, dt, t);
      return;
    }
    // se chegou trabalho e ele está passeando na copa, volta pra mesa
    if (a.status !== 'livre' && !a.visiting && !a.meeting && a.home && pos.distanceTo(a.home) > 0.1 && !a.queue.some((s) => s.walkHome || s.walk)) {
      a.queue = [{ walkHome: true }];
    }
    const step = a.queue[0];
    let moving = false;
    if (step) {
      if (step.walkHome) {
        a.queue[0] = { walk: this.route(pos, a.home), home: true };
      } else if (step.walk) {
        const target = step.walk[0];
        const dir = target.clone().sub(pos);
        const dist = dir.length();
        if (dist < 0.05) {
          step.walk.shift();
          if (!step.walk.length) {
            a.queue.shift();
            if (step.home) { a.visiting = false; a.group.rotation.y = Math.PI; }
          }
        } else {
          moving = true;
          pos.addScaledVector(dir.normalize(), Math.min(dist, SPEED * dt));
          const ang = Math.atan2(dir.x, dir.z);
          a.group.rotation.y += angleDiff(a.group.rotation.y, ang) * Math.min(1, dt * 12);
        }
      } else if (step.face) {
        const d = step.face.clone().sub(pos);
        a.group.rotation.y = Math.atan2(d.x, d.z);
        a.queue.shift();
      } else if (step.wait !== undefined) {
        step.wait -= dt;
        if (step.wait <= 0) a.queue.shift();
      } else if (step.fn) {
        step.fn();
        a.queue.shift();
      }
    } else if (a.home) {
      // ocioso: de vez em quando vai tomar um café
      if (pos.distanceTo(a.home) < 0.1) a.group.rotation.y += angleDiff(a.group.rotation.y, Math.PI) * Math.min(1, dt * 6);
      if (a.status === 'livre') {
        a.idleTimer -= dt;
        if (a.idleTimer <= 0) {
          a.idleTimer = 25 + Math.random() * 50;
          const spots = this.pantrySpots?.[this.buildingOf(a.home)?.id ?? '_'];
          if (Math.random() < 0.45 && spots?.length) {
            const spot = spots[Math.floor(Math.random() * spots.length)];
            a.queue = [{ walk: this.route(pos, spot) }, { wait: 6 + Math.random() * 8 }, { walkHome: true }];
          }
        }
      }
    }
    // animações
    a.walking += ((moving ? 1 : 0) - a.walking) * Math.min(1, dt * 10);
    const sw = Math.sin(t * 10 + a.phase) * 0.6 * a.walking;
    a.legs[0].rotation.x = sw;
    a.legs[1].rotation.x = -sw;
    a.arms[0].rotation.x = -sw;
    a.arms[1].rotation.x = sw;
    a.body.position.y = Math.abs(Math.sin(t * 10 + a.phase)) * 0.06 * a.walking;
    const typing = a.status === 'trabalhando' && !moving;
    a.head.rotation.x = typing ? Math.sin(t * 3 + a.phase) * 0.08 + 0.15 : 0;
    if (typing) {
      a.arms[0].rotation.x = -0.9 + Math.sin(t * 18) * 0.12;
      a.arms[1].rotation.x = -0.9 + Math.cos(t * 18) * 0.12;
    }
    if (a.status === 'pensando' && !moving) a.head.rotation.z = Math.sin(t * 2 + a.phase) * 0.12;
    else a.head.rotation.z = 0;
    a.ring.scale.setScalar(a.status === 'trabalhando' ? 1 + Math.sin(t * 4) * 0.08 : 1);
    this.animateMouth(a, dt, t);
  }

  animateMouth(a, dt, t) {
    a.pulse = Math.max(0, a.pulse - dt * 4);
    const open = a.speaking ? 0.35 + Math.abs(Math.sin(t * 13 + a.phase)) * (0.6 + a.pulse * 0.8) : 0;
    a.mouth.scale.y += (1 + open * 3.2 - a.mouth.scale.y) * Math.min(1, dt * 20);
  }
}

function angleDiff(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function escape(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
