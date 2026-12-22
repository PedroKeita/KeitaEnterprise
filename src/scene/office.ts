// Low-poly isometric 3D office (Three.js)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Layout, GAP, FH, cellKey } from '../app/layout.ts';
import type { SceneView, AgentPlan } from '../app/views.ts';
import { planMeeting, planMeetingEnd, planVisit, planCoffee, type Step } from '../app/director.ts';
import { deskState, deskStateColors, DESK_STATE_TEXT } from '../app/deskState.ts';
import * as pieces from './pieces.ts';

const MARGIN = 1; // thickness of the facade around the rooms
const SPEED = 2.6;
// Performance: with nobody moving the camera, the scene runs at 20 frames/s (the characters only type and breathe).
const IDLE_MS = 1500;
const IDLE_FPS = 20;
// Automatic quality: if FPS stays low while you move around, lower the sharpness and then turn off shadows.
const MIN_FPS = 35;
const MEASURE_WINDOW_S = 3;
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d4a373'];
// shirt color per agent (Figma renders); the department shows on the room walls
const SHIRTS = ['#3d73c9', '#1f9e8f', '#e0a321', '#5a9b3c', '#7a5cc4', '#c8553d', '#4a5a6a', '#2f8fb8'];
const HAIR = ['#2b1d14', '#4a3222', '#0f0f0f', '#a0522d', '#d6b370', '#6b4f3a'];
const STATUS_COLOR = { livre: '#9ca3af', trabalhando: '#22c55e', aguardando: '#f59e0b', pensando: '#3b82f6' };

// Performance: identical materials and geometries are shared (thousands of boxes become a few dozen materials).
// Whatever needs to change color later (the employee's shirt) uses matProprio.
const ownMaterial = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...extra });
const MATERIALS = new Map<string, THREE.MeshStandardMaterial>();
const mat = (color, extra = {}) => {
  const apiKey = `${color}|${JSON.stringify(extra)}`;
  let m = MATERIALS.get(apiKey);
  if (!m) { m = ownMaterial(color, extra); MATERIALS.set(apiKey, m); }
  return m;
};
/** Shared unlit materials (lamps, signs): one per color, so they merge and don't each cost a draw call. */
const BASICS = new Map<string, THREE.MeshBasicMaterial>();
const basic = (color: string) => { let m = BASICS.get(color); if (!m) { m = new THREE.MeshBasicMaterial({ color }); BASICS.set(color, m); } return m; };
const BOXES = new Map<string, THREE.BoxGeometry>();
const boxNode = (w, h, d) => {
  const keyName = `${w}|${h}|${d}`;
  let g = BOXES.get(keyName);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); BOXES.set(keyName, g); }
  return g;
};
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const toV = (p) => V(p.x, p.y, p.z);
const tint = (hex, amt) => new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), amt);

function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxNode(w, h, d), typeof color === 'object' ? color : mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Performance: inside each world group (room, floor, building), merges the static pieces that use the same
 * material into a single mesh. Hundreds of boxes become a few draw calls. The groups stay separate,
 * so cutting by floor/building (which hides whole groups) works the same. Pendant lamps are left out
 * (they show and hide on their own) and employees are not in the world.
 */
export function mergeStatics(worldGroup: THREE.Object3D): number {
  let removed = 0;
  for (const group of worldGroup.children) removed += mergeGroup(group);
  return removed;
}

/**
 * Performance (3D-L3): world groups that the floor/building cut always shows and hides together (same building,
 * floor and flags) go under one parent, so mergeStatics joins a whole floor instead of room by room.
 * The parent carries the same flags; positions stay the same (the world sits at the origin).
 */
export function bucketByVisibility(world: THREE.Object3D) {
  const keyOf = (c: THREE.Object3D) => {
    const u = c.userData;
    const y = Math.round((u.floorY ?? c.position.y) * 2) / 2;
    return JSON.stringify([u.buildingId ?? null, y, !!u.roof, !!u.front, !!u.bridge, !!u.slab, !!u.allFloors]);
  };
  const buckets = new Map<string, THREE.Object3D[]>();
  for (const c of [...world.children]) {
    if ((c as any).isCSS2DObject || c.userData?.pendant || c.userData?.keepAlone) continue;
    const k = keyOf(c);
    (buckets.get(k) ?? buckets.set(k, []).get(k)).push(c);
  }
  for (const [k, list] of buckets) {
    if (list.length < 2) continue;
    const [buildingId, y, roof, front, bridge, slab, allFloors] = JSON.parse(k);
    const parent = new THREE.Group();
    Object.assign(parent.userData, { buildingId, floorY: y, roof, front, bridge, slab, allFloors, bucket: true });
    for (const c of list) {
      const u = c.userData;
      if (u.floorY == null) u.floorY = c.position.y;
      parent.add(c); // the world is at the origin: the child's position does not change
    }
    world.add(parent);
  }
}

/** Merges the static meshes of one group that share a material (see mergeStatics). */
export function mergeGroup(group: THREE.Object3D): number {
  let removed = 0;
  const inverse = new THREE.Matrix4();
  {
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
      if (!merged) continue; // incompatible attributes: leave it as it was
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

export class Office implements SceneView {
  // fields (declared for TypeScript; the values are created in the constructor and the methods)
  declare screens: Map<string, any>;
  // performance (idle rate and automatic quality)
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
  declare desks: THREE.Group[];
  declare disposed: boolean;
  declare onResize: () => void;
  declare layout: Layout;
  declare activeCam: any;
  declare actors: Map<any, any>;
  declare buildings: any;
  declare lastState: any;
  declare rugs: Map<string, any>;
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
  declare size: any;
  declare span: number;
  declare state: any;
  declare sun: THREE.DirectionalLight;
  declare timer: THREE.Timer;
  declare towerSpan: number;
  declare world: THREE.Group;

  constructor(container) {
    this.actors = new Map();
    this.cells = new Map(); // room key -> { key, x, z, name, color, deptId, roomId }
    this.selected = null;

    this.scene = new THREE.Scene();
    // warm beige background and light, as in the Figma renders (page 13)
    const look = pieces.palette();
    this.scene.background = new THREE.Color(look.bg);
    this.scene.fog = new THREE.Fog(look.bg, 180, 340);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); // 2x on a large screen is too heavy for the whole campus
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // buildings don't move: shadows are recomputed only when the scene changes (setCut/rebuild), not every frame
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

    this.scene.add(new THREE.HemisphereLight('#fffaf0', '#c9b79a', 1.75));
    this.sun = new THREE.DirectionalLight('#ffe9c7', 2.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(140, 48), mat('#9cc27c'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.46;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;

    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.activeCam = this.camera;
    this.floorY = null; // floor in focus (null = whole building)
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

    this.onResize = () => this.resize();
    new ResizeObserver(this.onResize).observe(container); // panels beside the office change its width
    addEventListener('resize', this.onResize);
    this.resize();
    this.timer = new THREE.Timer();
    this.timer.connect(document);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ---------- layout ----------
  // Square plan: each floor is a 3x3 grid of rooms with the core (elevator and stairs) in the middle.
  // Geometry and routes live in src/app/layout.ts (pure); here we only convert to THREE.Vector3.
  static cellKey(agent, state) { return cellKey(agent, state); }
  static sideOf(col, row) { return Layout.sideOf(col, row); }
  get P() { return this.C + GAP; }
  slotsFor(n) { return this.layout.slotsFor(n); }
  origin(cell) { return V(cell.x, cell.y, cell.z); }
  doorInfo(cell) { const d = this.layout.doorInfo(cell); return { ...d, inner: toV(d.inner), outer: toV(d.outer) }; }
  elevator(y, b = this.b0) { const e = this.layout.elevator(y, b); return { ...e, out: toV(e.out), in: toV(e.in) }; }
  get b0() { return this.layout.b0; }
  bOf(id) { return this.layout.bOf(id); }
  linesOf(b = this.b0) { return this.layout.linesOf(b); }
  buildingOf(p) { return this.layout.buildingOf(p); }
  deskPos(cell, k) { return toV(this.layout.deskPos(cell, k)); }
  seatPos(cell, k) { return toV(this.layout.seatPos(cell, k)); }
  cellOfPoint(p) { return this.layout.cellOfPoint(p); }
  route(from, to) { return this.layout.route(from, to).map(toV); }
  /** Converts a director plan into the actor's animation queue (lines become calls to speech). */
  toQueue(steps: Step[], selfId: string, targetId: string | null = null) {
    return steps.map((st: any) => {
      if (st.walk) return { ...st, walk: st.walk.map(toV) };
      if (st.face) return { face: toV(st.face) };
      if (st.say !== undefined) return { fn: () => this.speech(st.who === 'self' ? selfId : targetId, st.say, st.secs) };
      return { ...st };
    });
  }
  /**
   * Campus baseline (stage 0): measures the draw cost of the last frame and records the routes of
   * up to `maxPares` fixed pairs of rooms (kitchen and meeting included), in deterministic order.
   * Console usage: copy(JSON.stringify(__office.auditRoutes(), null, 2))
   */
  auditRoutes(maxPairs = 20) {
    const r2 = (n) => Math.round(n * 100) / 100;
    const point = (p) => [r2(p.x), r2(p.y), r2(p.z)];
    const centerPt = (c) => V(c.x + this.C / 2, c.y, c.z + this.C / 2);
    const colliderList = this.colliders ?? [];
    // segment against box (AABB) on the same floor; touching the edge doesn't count as crossing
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
  // ---------- building the set ----------
  /** Each agent's visible state (ring, label and desk screen). */
  update(state) {
    this.lastState = state;
    this.applyDeskStates();
    for (const a of state.agents) {
      const actor = this.actors.get(a.id);
      if (!actor) continue;
      actor.status = a.status;
      actor.ring.material.color.set(STATUS_COLOR[a.status] ?? '#9ca3af');
      actor.labelEl.querySelector('.dot').style.background = STATUS_COLOR[a.status] ?? '#9ca3af';
      if (actor.screen) actor.screen.material.emissiveIntensity = a.status === 'trabalhando' ? 1.4 : 0.35;
    }
  }

  /** Builds the set (buildings, rooms, decor and camera) from the director's layout. */
  load(layout: Layout, state) {
    for (const child of [...this.world.children]) {
      child.traverse((o: any) => { if (o.isCSS2DObject) o.element.remove(); });
      this.world.remove(child);
    }
    this.colliders = [];
    this.walkways = [];
    this.layout = layout;
    this.C = layout.C;
    this.cells = layout.cells;
    this.campus = layout.campus;
    this.buildings = layout.buildings;
    this.mesh = layout.mesh;
    this.grid = layout.grid;
    this.size = layout.size;
    this.holes = layout.holes;
    this.pantrySpots = Object.fromEntries(Object.entries(layout.pantrySpots).map(([k, v]) => [k, v.map(toV)]));
    const campus = layout.campus, central = this.buildings[0];
    this.floors = layout.floors.map((f) => ({ ...f }));
    for (const b of this.buildings) {
      for (const fp of layout.floorPlans.filter((x) => x.b.id === b.id)) {
        for (const c of fp.cells) {
          if (c.copa) this.buildPantry(c);
          else if (c.reuniao) this.buildMeetingRoom(c);
          else if (c.recepcao) this.buildDecor(c, 'recepcao');
          else this.buildRoom(c);
        }
        for (const e of fp.empties) this.buildDecor(e, e.kind);
        this.buildCore(b, fp.f.y, fp.f.color);
      }
      this.buildBuilding(b);
      this.buildRoof(b, b === central);
    }
    for (const pa of campus.passarelas) this.buildWalkway(pa);
    this.buildOutdoors();
    // whatever didn't say which building it belongs to (rooms, desks) inherits it by position
    for (const child of this.world.children) if (!('buildingId' in child.userData) && !child.userData.allFloors) child.userData.buildingId = this.buildingOf(child.position)?.id ?? null;
    bucketByVisibility(this.world); // 3D-L3: pieces that always show and hide together merge together
    mergeStatics(this.world);
    if (this.currentFloor && !this.floors.some((f) => f.key === this.currentFloor)) this.currentFloor = null;
    if (this.currentBuilding && !this.buildings.some((b) => b.id === this.currentBuilding)) this.currentBuilding = null;
    this.onLayout?.(this.floors);
    if (this.fp.on) this.setFpY(this.floorY ?? 0);
    else this.setCut(this.currentFloor, this.currentBuilding);

    // camera and shadows over the whole campus
    const bbox = this.land;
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
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Receives the director's chairs: creates desks and characters, removes whoever left and walks whoever moved. */
  direct(plans: AgentPlan[]) {
    for (const d of this.desks ?? []) this.world.remove(d);
    this.desks = [];
    this.screens = new Map();
    const alive = new Set(plans.map((p) => p.agent.id));
    for (const [id, actor] of this.actors) {
      if (!alive.has(id)) {
        actor.group.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
        this.scene.remove(actor.group);
        this.actors.delete(id);
      }
    }
    for (const { agent: a, seat } of plans) {
      const cell = this.cells.get(seat.cellKey), k = seat.index;
      this.buildDesk(cell, k, cell.color, a.id);
      let actor = this.actors.get(a.id);
      const home = toV(seat.home);
      if (!actor) {
        actor = this.buildAgent(a, cell.color);
        actor.group.position.copy(home);
        this.actors.set(a.id, actor);
      }
      actor.deptId = a.departmentId;
      if (actor.home && actor.home.distanceTo(home) > 0.05 && !actor.visiting && !actor.meeting) actor.queue = [{ walk: this.route(actor.group.position, home) }];
      actor.home = home;
      actor.screen = this.screens.get(a.id);
      actor.nameEl.textContent = a.name;
      if (!actor.meeting && !actor.queue.length && actor.group.position.distanceTo(home) > 0.05) actor.queue.push({ walk: this.route(actor.group.position, home) });
    }
    this.applyDeskStates();
    this.applyVisibility();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /**
   * Desk states (Figma 13.4): colored rug under each desk and "Name · State" on the label,
   * from the agent's tasks. Free agents get no rug and only their name.
   */
  applyDeskStates() {
    const state = this.lastState;
    if (!state) return;
    const now = Date.now();
    for (const a of state.agents ?? []) {
      const ds = deskState(a, state.tasks ?? [], now);
      const rug = this.rugs?.get(a.id);
      if (rug) {
        rug.group.visible = !!ds;
        if (ds) {
          const c = deskStateColors(ds);
          rug.rug.material.color.set(c.rug);
          rug.edge.material.color.set(c.edge);
        }
      }
      const actor = this.actors.get(a.id);
      if (!actor) continue;
      actor.deskState = ds;
      actor.labelEl.querySelector('.st').textContent = ds ? DESK_STATE_TEXT[ds] : '';
      actor.labelEl.dataset.state = ds ?? 'free';
    }
  }

  /** Stops the animation and releases the canvas (mode switch). */
  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    if (this.fp.on) this.exitFirstPerson();
    for (const a of this.actors.values()) a.group.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
    this.world.traverse((o: any) => { if (o.isCSS2DObject) o.element.remove(); });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
    removeEventListener('resize', this.onResize);
  }

  // ---------- set pieces ----------
  get glass() {
    return (this._glass ??= new THREE.MeshStandardMaterial({ color: '#bae6fd', transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.2, depthWrite: false }));
  }

  /** A room's walls: back and left opaque, front and right glass; the door opens on the room's side. */
  roomWalls(g, cell, color, wallColor = '#f4efe6') {
    const frame = pieces.palette().frame;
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
          g.add(box(alongX ? len : t + 0.04, 0.16, alongX ? t + 0.04 : len, color, x, H + 0.08, z)); // colored strip on top
          g.add(box(alongX ? len : t + 0.06, 0.14, alongX ? t + 0.06 : len, frame, x, 0.07, z)); // baseboard
        } else {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, H - 0.25, d), this.glass);
          m.position.set(x, (H - 0.25) / 2 + 0.13, z);
          g.add(m);
          g.add(box(alongX ? len : t + 0.02, 0.13, alongX ? t + 0.02 : len, frame, x, 0.065, z));
          g.add(box(alongX ? len : t + 0.02, 0.1, alongX ? t + 0.02 : len, color, x, H - 0.05, z));
        }
        this.colliders.push({ y: cell.y, x0: cell.x + x - w / 2, x1: cell.x + x + w / 2, z0: cell.z + z - d / 2, z1: cell.z + z + d / 2 });
      }
      // door frame
      if (s === cell.side) {
        for (const u of [-gap / 2, gap / 2]) {
          const [x, z] = alongX ? [px + u, pz] : [px, pz + u];
          g.add(box(0.14, H, 0.3, frame, x, H / 2, z));
        }
        g.add(box(alongX ? gap : 0.3, 0.2, alongX ? 0.3 : gap, frame, px, H - 0.1, pz));
      }
    }
  }

  roomFloor(g, color, base = 0.82) {
    // warm beige floor with a hint of the department color (Figma renders)
    const C = this.C;
    const floor = new THREE.Color(pieces.palette().floor).lerp(new THREE.Color(color), (1 - base) * 0.45);
    g.add(box(C, 0.12, C, `#${floor.getHexString()}`, C / 2, 0.06, C / 2));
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
    this.roomWalls(g, cell, color);
    // whiteboard on the back wall (avoids the door)
    const qx = cell.side === 'n' ? C - 2 : C / 2;
    const wb = pieces.board(tint(color, 0.55).getStyle());
    wb.position.set(qx, 1.55, 0.14);
    g.add(wb);
    // bookshelf and plants
    g.add(this.shelf(cell.side === 'w' ? C - 0.35 : 0.35, cell.side === 'w' ? C - 1.6 : C / 2 + 1.4, cell.side === 'w' ? -Math.PI / 2 : Math.PI / 2, hash(cell.key)));
    g.add(this.plant(C - 0.7, C - 0.7), this.plant(0.7, C - 0.7), this.plant(C - 0.7, 0.7));
    // pendant lamp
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
    // counter, coffee machine, fridge
    g.add(box(3.6, 1, 0.9, '#a16207', 2.3, 0.5, 0.65));
    g.add(box(3.7, 0.1, 1, '#e7e5e4', 2.3, 1.05, 0.65));
    g.add(box(0.6, 0.8, 0.5, '#1f2937', 1.1, 1.5, 0.6));
    g.add(box(0.2, 0.08, 0.08, '#ef4444', 1.1, 1.7, 0.87));
    g.add(box(0.5, 0.3, 0.4, '#f8fafc', 2.2, 1.25, 0.6), box(0.3, 0.25, 0.3, '#dc2626', 3.2, 1.22, 0.6));
    g.add(box(1, 2.2, 0.9, '#e2e8f0', C - 1, 1.1, 0.65), box(0.05, 0.6, 0.05, '#64748b', C - 1.4, 1.4, 1.12));
    // wall cabinets
    g.add(box(3.6, 0.8, 0.45, '#fde68a', 2.3, 2.1, 0.35));
    // round table and stools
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
    // sofa
    g.add(box(3.2, 0.5, 1, '#0ea5e9', 2.2, 0.4, C - 1.6), box(3.2, 0.8, 0.3, '#0284c7', 2.2, 0.65, C - 1));
    g.add(this.plant(0.7, C / 2), this.pendant(C / 2, C / 2, '#f59e0b'));
    this.roomSign(g, cell, 'Pantry', 'dept-sign copa');
    this.world.add(g);
  }

  /** All-hands Meeting Room (Board floor): the CEO's stage, a big screen and room for everyone standing. */
  buildMeetingRoom(cell) {
    const g = new THREE.Group();
    g.position.copy(this.origin(cell));
    const C = this.C;
    // new style (3D-L2): warm floor, wooden stage and lectern, dark frames
    const look = pieces.palette();
    this.roomFloor(g, '#6d6fc4', 0.9);
    const rug = box(C - 1.6, 0.03, C - 3.4, '#d8d0bf', C / 2, 0.135, C / 2 + 1.2);
    rug.castShadow = false;
    g.add(rug);
    this.roomWalls(g, cell, '#6d6fc4');
    // the CEO's stage and lectern
    g.add(pieces.block(C - 2, 0.25, 2, look.woodDark, C / 2, 0.2, 1.3));
    g.add(pieces.block(0.9, 1.1, 0.5, look.wood, C / 2 + 2.2, 0.85, 1.1), pieces.block(1, 0.08, 0.6, look.woodDark, C / 2 + 2.2, 1.42, 1.1));
    // big screen
    g.add(pieces.block(4.4, 2.2, 0.1, look.frame, C / 2, 2.25, 0.15));
    const view = new THREE.Mesh(new THREE.PlaneGeometry(4.1, 1.9), new THREE.MeshStandardMaterial({ color: '#1e1b4b', emissive: '#6366f1', emissiveIntensity: 0.55 }));
    view.position.set(C / 2, 2.25, 0.21);
    g.add(view);
    for (let i = 0; i < 4; i++) g.add(box(0.5, 0.15 + i * 0.25, 0.02, ['#22c55e', '#eab308', '#ec4899', '#38bdf8'][i], C / 2 - 1.2 + i * 0.7, 1.6 + (0.15 + i * 0.25) / 2, 0.23));
    g.add(this.plant(0.7, 0.7), this.plant(C - 0.7, 0.7), this.plant(0.7, C - 0.7), this.plant(C - 0.7, C - 0.7));
    g.add(this.pendant(C / 2 - 2, C / 2 + 1, '#6366f1'), this.pendant(C / 2 + 2, C / 2 + 1, '#6366f1'));
    this.roomSign(g, cell, 'General meeting', 'dept-sign sala', () => this.onSelectMeeting?.());
    this.world.add(g);
    this.meetingCEO = V(cell.x + C / 2, cell.y, cell.z + 1.3);
  }

  meetingSpots(n) { return this.layout.meetingSpots(n).map(toV); }
  /** Calls everyone to the meeting room. ids already in order of importance. */
  startMeeting(ids) {
    for (const plan of planMeeting(this.layout, ids, (id) => this.actors.get(id)?.group.position ?? null)) {
      const a = this.actors.get(plan.id);
      a.meeting = toV(plan.spot);
      a.visiting = false;
      a.queue = this.toQueue(plan.steps, plan.id);
    }
  }

  endMeeting() {
    for (const a of this.actors.values()) {
      if (!a.meeting) continue;
      a.meeting = null;
      a.thinking = false;
      a.queue = this.toQueue(planMeetingEnd(), a.id);
    }
  }

  setThinking(agentId, on) {
    for (const a of this.actors.values()) a.thinking = a.id === agentId && on;
  }

  /** Shows the meeting floor; in first person, puts you on stage facing the team. */
  goToMeeting(firstPerson = false) {
    const cell = this.cells.get('reuniao');
    if (!cell) return;
    const f = this.floors.find((x) => x.b === cell.b && Math.abs(x.y - cell.y) < 0.5);
    if (!f) return;
    if (firstPerson) {
      this.enterFirstPerson(f.key);
      this.fp.cam.position.set(this.meetingCEO.x, cell.y + 2.05, cell.z + 0.75);
      this.fp.cam.rotation.set(-0.18, Math.PI, 0, 'YXZ'); // from the stage, looking at the audience
    } else this.focusFloor(f.key);
  }
  /** Rooms without a department: meeting (big table and TV) or lounge (sofas and bookshelf). */
  buildDecor(cell, kind) {
    const g = new THREE.Group();
    g.position.copy(this.origin(cell));
    const C = this.C;
    this.roomFloor(g, cell.color, 0.9);
    this.roomWalls(g, cell, '#94a3b8');
    if (kind === 'reuniao') {
      const look = pieces.palette();
      g.add(pieces.block(4.6, 0.12, 2, look.wood, C / 2, 0.86, C / 2 + 0.4), pieces.block(0.3, 0.8, 1, look.woodDark, C / 2, 0.42, C / 2 + 0.4));
      for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
        const ch = pieces.chair();
        ch.position.set(C / 2 - 1.6 + i * 1.6, 0, C / 2 + 0.4 + s * 1.5);
        ch.rotation.y = s > 0 ? 0 : Math.PI; // facing the table
        g.add(ch);
      }
      const tx = cell.side === 'n' ? C - 2 : C / 2;
      g.add(box(2.8, 1.6, 0.08, '#0f172a', tx, 1.6, 0.15));
      const tv = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.4), new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: cell.color, emissiveIntensity: 0.5 }));
      tv.position.set(tx, 1.6, 0.2);
      g.add(tv);
      this.roomSign(g, cell, 'Meeting room', 'dept-sign sala');
    } else {
      // lounge: two sofas around a coffee table (Figma Research floor)
      const lounge = pieces.loungeSet();
      lounge.position.set(C / 2, 0.12, C / 2 + 0.3);
      g.add(lounge);
      g.add(this.shelf(C - 0.35, C / 2, -Math.PI / 2, hash(cell.x + '' + cell.z + cell.y)));
      g.add(this.plant(C - 0.8, C - 0.8), this.plant(0.8, C - 0.8), this.plant(0.8, 0.8));
      this.roomSign(g, cell, kind === 'recepcao' ? 'Reception' : 'Lounge', kind === 'recepcao' ? 'dept-sign' : 'dept-sign sala');
    }
    g.add(this.pendant(C / 2, C / 2, cell.color));
    this.world.add(g);
  }

  /** Central core: glass elevator, stairs and concrete walls. */
  buildCore(b, y, color) {
    const P = this.P, C = this.C, ox = b.ox + P, oz = b.oz + P;
    const cell = { x: ox, y, z: oz, side: 's' };
    const g = new THREE.Group();
    g.position.set(ox, y, oz);
    g.userData.buildingId = b.id;
    g.add(box(C, 0.12, C, '#cbd5e1', C / 2, 0.06, C / 2));
    this.roomWalls(g, cell, color, '#e2e8f0');
    // elevator shaft (glass, with a cab)
    const ex = C / 2, ez = C - 1.3;
    for (const [dx, dz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) g.add(box(0.12, FH, 0.12, '#334155', ex + dx, FH / 2, ez + dz));
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(2.2, FH, 2.2), this.glass);
    shaft.position.set(ex, FH / 2, ez);
    g.add(shaft);
    g.add(box(2, 0.15, 2, '#94a3b8', ex, 0.2, ez));
    const ind = box(0.6, 0.22, 0.05, '#0f172a', ex, 2.85, C + 0.12);
    const light = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.14), basic('#22c55e'));
    light.position.set(ex, 2.85, C + 0.15);
    g.add(ind, light);
    // zigzag stairs at the back of the core
    for (let i = 0; i < 8; i++) g.add(box(1.4, 0.3 + i * 0.3, 0.45, '#a8a29e', 1.2, (0.3 + i * 0.3) / 2, 0.6 + i * 0.45));
    g.add(box(0.08, 1, 3.6, '#475569', 1.95, 1.9, 2.2));
    // banheiros
    g.add(box(2.6, 2.6, 2.6, '#f1f5f9', C - 1.5, 1.3, 1.5));
    const wc = label('WC', 'floor-sign wc');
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
    const W = 1.5; // half width of the openings (door and skybridge)
    const holes = (face, y) => (this.holes?.get(b.id) ?? []).filter((h) => h.face === face && Math.abs(h.y - y) < 0.5).map((h) => h.u);
    const parts = (a, c, us) => {
      let out = [[a, c]];
      for (const u of us) out = out.flatMap(([s, e]) => (u + W <= s || u - W >= e ? [[s, e]] : [[s, u - W], [u + W, e]].filter(([p, q]) => q - p > 0.05)));
      return out;
    };
    const isFree = (v, us, slack = 0.9) => us.every((u) => Math.abs(v - u) > W + slack);
    const ext = (s, e, a, c) => [s === a ? s - 1 : s, e === c ? e + 1 : e]; // colliders extend past the corners
    const frame = (fr, face, u) => {
      // jambs and lintel of a facade opening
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
      // colored strip on the slab edge
      g.add(box(bw + 0.08, 0.36, 0.1, f.color, cx, -0.2, z1 + 0.02), box(0.1, 0.36, bd + 0.08, f.color, x1 + 0.02, -0.2, cz));
      g.add(box(bw + 0.08, 0.36, 0.1, f.color, cx, -0.2, z0 - 0.02), box(0.1, 0.36, bd + 0.08, f.color, x0 - 0.02, -0.2, cz));
      // back facades (north and west): wall with windows, open where there is a door or skybridge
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
      // corner pillars
      for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) g.add(box(0.8, FH, 0.8, '#475569', px, FH / 2 - 0.4, pz));
      // ceiling with lamps (it is the ceiling of the floor below)
      if (f.level > 0) this.ceilingLights(g, -0.42);
      this.world.add(g);

      // front facades (south and east): glass curtain wall with frames and louvers (hidden when the floor is in focus)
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

      const n = f.level === 0 ? 'Ground floor' : `Floor ${f.level}`;
      const sign = label(`<b>${n}</b> · ${escape(f.name)}`, 'floor-sign');
      sign.position.set(ox + x0 - 0.6, f.y + FH / 2, oz + z1 + 0.6);
      Object.assign(sign.userData, { floorY: f.y, buildingId: b.id });
      this.world.add(sign);
    }
  }
  ceilingLights(g, y) {
    const L = this.linesOf({ ox: 0, oz: 0, rows: this.grid.rows }); // inside the building group (local coordinates)
    for (const h of L.h) for (let x = 2; x < this.size.x; x += 4) g.add(this.lightPanel(x, y, h, 1.4, 0.5));
    for (const v of L.v) for (let z = 2; z < this.size.z; z += 4) g.add(this.lightPanel(v, y, z, 0.5, 1.4));
  }
  lightPanel(x, y, z, w, d) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), basic('#fef9c3'));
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
    g.add(box(bw + 0.4, 0.5, bd + 0.4, '#f1ede4', cx, -0.2, cz));
    g.add(box(bw - 0.4, 0.04, bd - 0.4, '#cfd4d8', cx, 0.07, cz));
    this.ceilingLights(g, -0.47);
    // platibanda
    for (const [w, d, x, z] of [[bw + 0.4, 0.4, cx, z0], [bw + 0.4, 0.4, cx, z1], [0.4, bd + 0.4, x0, cz], [0.4, bd + 0.4, x1, cz]]) {
      g.add(box(w, 1, d, '#f1ede4', x, 0.5, z), box(w + 0.1, 0.12, d + 0.1, '#f8f5ee', x, 1.05, z));
    }
    // placas solares
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
      const p = new THREE.Group();
      p.add(box(2, 0.08, 1.3, '#1e3a8a'), box(2.1, 0.04, 1.4, '#cbd5e1', 0, -0.05, 0));
      p.position.set(2 + i * 2.6, 0.75, 1.5 + j * 1.9);
      p.rotation.x = -0.45;
      g.add(p, box(0.1, 0.6, 0.1, '#64748b', 2 + i * 2.6, 0.35, 1.5 + j * 1.9));
    }
    // elevator machine room above the core
    const P = this.P, C = this.C;
    g.add(box(C - 1, 2.6, C - 1, '#e2e8f0', P + C / 2, 1.3, P + C / 2), box(C - 0.6, 0.25, C - 0.6, '#475569', P + C / 2, 2.7, P + C / 2));
    g.add(box(1.2, 2, 0.1, '#64748b', P + C / 2, 1, P + C - 0.45));
    if (central) {
      // helipad, water tank and antenna: Central building only
      const hx = sx * 0.72, hz = sz * 0.72, r = Math.min(sx, sz) * 0.2;
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.12, 24), mat('#334155'));
      pad.position.set(hx, 0.12, hz);
      pad.receiveShadow = true;
      const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.78, r * 0.88, 32), basic('#facc15'));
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
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), basic('#ef4444'));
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
    const roofSign = label(escape(b.name), 'floor-sign roof');
    roofSign.position.set(P + C / 2, central ? 7.6 : 4.2, P + C / 2);
    g.add(roofSign);
    this.world.add(g);
  }

  /** Glass skybridge on floor 1, linking a building to Central. */
  buildWalkway(p) {
    const g = new THREE.Group();
    Object.assign(g.userData, { floorY: FH, bridge: true, buildingId: null });
    g.position.y = FH;
    const alongX = Math.abs(p.a.x - p.b.x) > Math.abs(p.a.z - p.b.z);
    const lo = (alongX ? Math.min(p.a.x, p.b.x) : Math.min(p.a.z, p.b.z)) - 1.6;
    const hi = (alongX ? Math.max(p.a.x, p.b.x) : Math.max(p.a.z, p.b.z)) + 1.6;
    const len = hi - lo, mid = (lo + hi) / 2, c = alongX ? p.a.z : p.a.x, w = p.largura ?? 3;
    // B(length, height, width, color, position along, y, side position)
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
  /** The block of land under the campus: the buildings, a margin of garden and the street on the south edge. */
  get land() {
    const bb = this.campus.bbox, pa = this.campus.patio;
    return { x0: bb.x0 - 10, x1: bb.x1 + 10, z0: bb.z0 - 10, z1: Math.max(bb.z1 + 4, pa.cz + pa.size / 2 + 9 + 5.5) };
  }
  buildOutdoors() {
    const g = new THREE.Group();
    Object.assign(g.userData, { allFloors: true, buildingId: null });
    const { nos: nodeMap, arestas: edges } = this.mesh;
    const pa = this.campus.patio, half = pa.size / 2, bb = this.campus.bbox;
    // sidewalks over the street grid (the employees' routes walk along them)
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
      if (a.y > 0.5 || b.y > 0.5) continue; // skybridge
      if (Math.abs(a.x - b.x) > 0.05 && Math.abs(a.z - b.z) > 0.05) { const q = { x: b.x, z: a.z }; sidewalk(a, q); sidewalk(q, b); } else sidewalk(a, b);
    }
    // courtyard with a fountain, benches and plants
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
    // canopy over Central's main door
    const d0 = this.buildings[0].portas[0].outer;
    g.add(box(7, 0.25, 4, '#334155', d0.x, 3.4, d0.z + 1.5), box(7.1, 0.08, 4.1, '#f59e0b', d0.x, 3.25, d0.z + 1.5));
    for (const dx of [-3.2, 3.2]) {
      g.add(box(0.2, 3.4, 0.2, '#475569', d0.x + dx, 1.6, d0.z + 3.3));
      this.colliders.push({ y: 0, x0: d0.x + dx - 0.2, x1: d0.x + dx + 0.2, z0: d0.z + 3.1, z1: d0.z + 3.5 });
    }
    // street south of the courtyard
    const ry = pa.cz + half + 9;
    const land = this.land, rx = (land.x0 + land.x1) / 2, rw = land.x1 - land.x0;
    g.add(box(rw, 1.6, land.z1 - land.z0, '#a8744a', rx, -1.24, (land.z0 + land.z1) / 2), box(rw, 0.24, land.z1 - land.z0, '#9cc27c', rx, -0.33, (land.z0 + land.z1) / 2));
    sidewalk({ x: pa.cx, z: pa.cz + half }, { x: pa.cx, z: ry - 4.6 });
    g.add(box(rw, 0.1, 9, '#5d6875', rx, -0.12, ry));
    g.add(box(rw, 0.25, 0.4, '#9ca3af', rx, -0.08, ry - 4.6), box(rw, 0.25, 0.4, '#9ca3af', rx, -0.08, ry + 4.6));
    for (let x = -rw / 2 + 2; x < rw / 2 - 1; x += 5) { const d = box(2.4, 0.02, 0.25, '#f8fafc', rx + x, -0.06, ry); d.castShadow = false; g.add(d); }
    for (let i = 0; i < 6; i++) { const f = box(0.6, 0.02, 8, '#f8fafc', pa.cx - 3 + i * 1.2, -0.06, ry); f.castShadow = false; g.add(f); }
    for (let x = bb.x0; x <= bb.x1; x += 12) g.add(this.lamp(x, ry - 5.3));
    const cars = ['#ef4444', '#3b82f6', '#f8fafc', '#facc15', '#10b981'];
    [land.x0 + 4, bb.x0 + 10, pa.cx + 14, bb.x1 - 12, land.x1 - 4].forEach((x, i) => g.add(this.car(x, ry + (i % 2 ? 2.2 : -2.2), cars[i], i % 2 ? Math.PI : 0)));
    // trees away from buildings, sidewalks, the courtyard and the street
    const distSeg = (x, z, [a, b]) => {
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
      return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
    };
    const vacant = (x, z) => inside(x, z) && !this.buildings.some((b) => x > b.x0 - 3 && x < b.x1 + 3 && z > b.z0 - 3 && z < b.z1 + 3)
      && !(Math.abs(x - pa.cx) < half + 2 && Math.abs(z - pa.cz) < half + 2)
      && !(z > ry - 7.5 && z < ry + 7.5)
      && segs.every((sg) => distSeg(x, z, sg) > 3.5);
    const inside = (x, z) => x > land.x0 + 2 && x < land.x1 - 2 && z > land.z0 + 2 && z < land.z1 - 2;
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.z0 + bb.z1) / 2, R = Math.max(bb.x1 - bb.x0, bb.z1 - bb.z0) / 2;
    for (let i = 0; i < 44; i++) {
      const ang = (i / 44) * Math.PI * 2 + 0.3, r = R + 8 + (hash('t' + i) % 14);
      const x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
      if (vacant(x, z)) g.add(this.tree(x, z, 0.8 + (hash('s' + i) % 5) / 6));
    }
    for (let x = land.x0 + 4; x <= land.x1; x += 7) for (let z = land.z0 + 4; z <= land.z1; z += 7) {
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
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), basic('#fde68a'));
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
    const g = pieces.shelf(seed);
    g.position.set(x, 0, z);
    g.rotation.y = rotation;
    return g;
  }

  pendant(x, z, color) {
    const g = new THREE.Group();
    g.add(box(0.03, 1.2, 0.03, '#334155', 0, FH - 1.05, 0));
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.4, 10, 1, true), mat(color, { side: THREE.DoubleSide }));
    shade.position.y = FH - 1.65;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), basic('#fef3c7'));
    bulb.position.y = FH - 1.82;
    g.add(shade, bulb);
    g.position.set(x, 0, z);
    g.userData.pendant = true;
    return g;
  }

  /** Centers the camera on a floor (or the whole building, with null). */
  /** Zoom buttons (W41): multiplies the camera zoom within the limits; returns the zoom (1 = 100%). */
  zoomBy(factor: number) {
    this.camera.zoom = Math.min(this.controls.maxZoom, Math.max(this.controls.minZoom, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
    this.lastInteraction = performance.now();
    return this.camera.zoom;
  }

  focusFloor(key) {
    if (this.fp.on) return key == null ? undefined : this.enterFirstPerson(key);
    const f = key != null ? this.floors?.find((x) => x.key === key) : null;
    this.setCut(f ? f.key : null);
    this.panToBuilding(f ? this.bOf(f.b) : null, f ? f.y + 1.5 : null, 'andar');
  }
  /** Shows a whole building (every floor); the others disappear. */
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
      // beside a panel the area is narrow: resize() already zooms out for the campus, a floor needs less of that
      const el = this.renderer.domElement.parentElement;
      const narrow = Math.max(1, 1.62 / ((el?.clientWidth || innerWidth) / (el?.clientHeight || innerHeight)));
      zoom = (taskMode === 'andar' ? 1.35 : 0.95) * (this.span / this.towerSpan) * (narrow > 1.2 ? narrow ** 0.25 : 1);
    }
    const delta = target.sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone(), zoom: [this.camera.zoom, zoom] };
  }
  plant(x, z) {
    const g = pieces.plant();
    g.position.set(x, 0, z);
    return g;
  }

  tree(x, z, s) {
    const g = new THREE.Group();
    g.add(box(0.4, 1.4, 0.4, '#8a5a34', 0, 0.7, 0));
    const top = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.8, 6), mat('#2f7d4f'));
    top.position.y = 2.6;
    top.castShadow = true;
    g.add(top);
    g.position.set(x, 0, z);
    g.scale.setScalar(s);
    return g;
  }

  buildDesk(cell, k, color, agentId) {
    const p = this.deskPos(cell, k);
    const g = new THREE.Group();
    g.position.copy(p);
    const { group: deskGroup, screen } = pieces.desk(color);
    g.add(deskGroup);
    const ch = pieces.chair();
    ch.position.set(0, 0, 1.15);
    g.add(ch);
    // state rug under desk and chair (Figma 13.4)
    const rug = pieces.stateRug(3.0, 2.7);
    rug.group.position.set(0, 0, 0.6);
    rug.group.visible = false;
    g.add(rug.group);
    (this.rugs ??= new Map()).set(agentId, rug);
    mergeGroup(g); // 3D-L3: a desk is ~25 pieces; merged by material it costs a handful of draw calls
    g.userData.buildingId = this.buildingOf(g.position)?.id ?? null;
    this.world.add(g);
    this.desks?.push(g);
    this.screens.set(agentId, screen);
  }

  buildAgent(a, color) {
    const h = hash(a.id);
    const g = new THREE.Group();
    // blocky character in the style of the Figma renders
    const { body, legs, arms, head, mouth, shirt } = pieces.character(SHIRTS[(h >>> 5) % SHIRTS.length], SKIN[h % SKIN.length], HAIR[(h >>> 3) % HAIR.length]);
    g.add(body);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.52, 24), new THREE.MeshBasicMaterial({ color: '#9ca3af', transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    g.add(ring);
    const lbl = label(`<span class="dot"></span><b class="nm">${escape(a.name)}</b><span class="st"></span>`, 'agent-label');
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
      labelObj: lbl, labelEl: lbl.element, nameEl: lbl.element.querySelector('.nm'), bubble, bubbleTimer: null,
      idleTimer: 8 + Math.random() * 25, phase: Math.random() * 10,
    };
  }

  // ---------- interaction ----------
  hit(e) {
    if (!e) this.pointer.set(0, 0); // first person: aim at the center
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
      // sit back down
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
    const el = this.renderer.domElement.parentElement;
    if (fl && el && el.clientWidth < el.clientHeight * 1.3) return this.panToBuilding(b, fl.y + 1.5, 'andar'); // beside a panel: the whole floor (W05)
    const zoom = Math.max(this.camera.zoom, (1.35 * this.span) / (this.towerSpan ?? this.span));
    const delta = a.group.position.clone().sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone(), zoom: [this.camera.zoom, zoom] };
  }
  /** Agents whose desk is on a floor (Figma "Floor queue"), in desk order. */
  agentsOnFloor(key) {
    const f = this.floors?.find((x) => x.key === key);
    if (!f) return [];
    return [...this.actors.values()]
      .filter((a) => a.home && Math.abs(a.home.y - f.y) < 1 && this.buildingOf(a.home)?.id === f.b)
      .sort((x, y) => x.home.z - y.home.z || x.home.x - y.home.x)
      .map((a) => a.id);
  }
  /** Mouth moving while the employee's voice plays. */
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

  /** An agent goes to another's desk, talks to them and comes back. */
  visit(fromId, toId, text) {
    const a = this.actors.get(fromId), b = this.actors.get(toId);
    if (!a || !b || a.meeting || b.meeting) return;
    a.queue = this.toQueue(planVisit(this.layout, a.group.position, b.home, text), fromId, toId);
    a.visiting = true;
  }

  // ---------- floor cut ----------
  setCut(key, buildingId = null) {
    const f = key != null ? this.floors?.find((x) => x.key === key) : null;
    this.currentFloor = f ? f.key : null;
    this.currentBuilding = f ? f.b : this.buildings?.some((b) => b.id === buildingId) ? buildingId : null;
    this.floorY = f ? f.y : null;
    this.applyVisibility();
    this.onFloorChange?.(this.currentFloor, this.fp.on, this.fp.controls.isLocked, this.currentBuilding);
  }
  /** Whole building: everything shows. Chosen floor: only it, without the front facade (and, in first person, the slab above as ceiling). */
  applyVisibility() {
    const fy = this.floorY, bid = this.currentBuilding;
    this.ground.visible = this.fp.on; // the horizon, only when walking
    const all = !this.fp.on && fy == null && bid == null;
    for (const child of this.world.children) {
      const u = child.userData, y = u.floorY ?? child.position.y, cb = u.buildingId ?? null;
      if (all) child.visible = true;
      else if (u.allFloors) child.visible = this.fp.on; // a building or a floor shows alone (W42, W34)
      else if (this.fp.on) {
        // first person: the level you are on, in every building, plus the slab above as ceiling
        const f = fy ?? 0;
        child.visible = u.bridge || (Math.abs(y - f) < 0.5 ? !u.roof : !!u.slab && Math.abs(y - (f + FH)) < 0.5);
      } else if (fy == null) child.visible = cb === bid && !u.bridge; // a whole building
      else child.visible = cb === bid && Math.abs(y - fy) < 0.5 && !u.roof && !u.front; // one floor, without the front facade
    }
    // pendant lamps only show with a floor open (in the whole building they would poke through the slab above)
    const isOpen = this.fp.on || fy != null;
    for (const child of this.world.children) child.traverse?.((o) => { if (o.userData?.pendant) o.visible = isOpen; });
    this.labels.domElement.classList.toggle('overview', !isOpen);
    // hidden by CSS in the overview: marking them invisible saves repositioning them every frame
    for (const a of this.actors.values()) if (a.labelObj) a.labelObj.visible = isOpen;
    for (const child of this.world.children) child.traverse?.((o: any) => {
      if (o.isCSS2DObject && /\b(dept-sign|wc)\b/.test(o.element.className)) o.visible = isOpen;
    });
    this.renderer.shadowMap.needsUpdate = true;
  }
  /** Is the employee visible? Depends on the mode: campus (all), building, floor or first person. */
  visibleAt(p) {
    if (this.fp.on) return Math.abs(p.y - (this.floorY ?? 0)) < 0.5;
    if (this.floorY == null && this.currentBuilding == null) return true;
    const b = this.buildingOf(p);
    if (b?.id !== this.currentBuilding) return false;
    return this.floorY == null || Math.abs(p.y - this.floorY) < 0.5;
  }
  // ---------- first person ----------
  setupFirstPerson() {
    const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 400); // resize() fixes the aspect ratio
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
        // step out of the building's elevator, facing the corridor
        const e = this.elevator(f.y, this.bOf(f.b));
        fp.cam.position.set(e.out.x, f.y + 1.65, e.out.z + 0.4);
        fp.cam.rotation.set(0, Math.PI, 0, 'YXZ');
      } else fp.cam.position.y = f.y + 1.65;
      this.setFpY(f.y);
    }
    this.resize();
  }
  /** P key: back to the courtyard, facing the Central building. */
  toPatio() {
    if (!this.fp.on || !this.campus) return;
    const pa = this.campus.patio;
    this.fp.cam.position.set(pa.cx, 1.65, pa.cz + 6);
    this.fp.cam.rotation.set(0, 0, 0, 'YXZ');
    this.setFpY(0);
  }
  /** In first person: stores the level and works out which building and floor you are on. */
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
    if (!b) return; // there is no elevator outside the buildings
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
    // no walking through walls: push out through the nearest side
    const r = 0.3, fy = this.floorY ?? 0;
    for (const c of this.colliders ?? []) {
      if (Math.abs(c.y - fy) > 0.5) continue;
      if (p.x < c.x0 - r || p.x > c.x1 + r || p.z < c.z0 - r || p.z > c.z1 + r) continue;
      const pushes = [[c.x0 - r - p.x, 0], [c.x1 + r - p.x, 0], [0, c.z0 - r - p.z], [0, c.z1 + r - p.z]];
      const [dx, dz] = pushes.reduce((a, b) => (Math.abs(a[0] + a[1]) < Math.abs(b[0] + b[1]) ? a : b));
      p.x += dx;
      p.z += dz;
    }
      // above the ground floor there is only floor inside buildings and on skybridges
    if ((this.floorY ?? 0) > 0.5 && !this.buildingOf(p) && !this.onWalkway(p)) { p.x = prev.x; p.z = prev.z; }
    if ((this.buildingOf(p)?.id ?? null) !== this.currentBuilding) this.setFpY(this.floorY ?? 0);
  }
  // ---------- animation ----------
  resize() {
    // size of the scene area (in the new layout it doesn't fill the whole window)
    const area = this.renderer.domElement.parentElement;
    const w = area?.clientWidth || innerWidth, h = area?.clientHeight || innerHeight;
    const aspect = w / h;
    const size = (this.span ?? 40) * 0.42 * Math.max(1, 1.62 / aspect); // a narrow area (Home open) still shows the whole campus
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

  /** Low-end PC mode: 1x sharpness and no shadows, without waiting for the FPS meter. */
  setLowPower(on: boolean) {
    if (!on) return;
    this.qualityLevel = 2;
    this.renderer.setPixelRatio(1);
    this.sun.castShadow = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Reduced motion: the camera jumps straight to its target and stops without gliding. */
  setReduceMotion(on: boolean) {
    this.reduceMotion = on;
    this.controls.enableDamping = !on;
  }

  /** Measures FPS only while the scene is moving and lowers quality one step if it stays below the minimum. */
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
    // selected (talking to you): stops where it is and turns to the camera
    if (a.id === this.selected) {
      const cam = this.activeCam.position;
      const look = this.fp.on ? cam : pos.clone().add(V(this.camera.position.x - this.controls.target.x, 0, this.camera.position.z - this.controls.target.z));
      // if seated, stands up and steps out of the chair toward you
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
      // gestures slightly while talking
      const g = a.speaking ? Math.sin(t * 4 + a.phase) * 0.25 : 0;
      a.arms[0].rotation.x += (-0.15 + g - a.arms[0].rotation.x) * Math.min(1, dt * 6);
      a.arms[1].rotation.x += (-0.15 - g * 0.6 - a.arms[1].rotation.x) * Math.min(1, dt * 6);
      this.animateMouth(a, dt, t);
      return;
    }
    // in the meeting: once at its spot, stands facing the CEO (or you, in first person)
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
    // if work arrived while it is wandering in the kitchen, go back to the desk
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
      // idle: now and then goes for a coffee
      if (pos.distanceTo(a.home) < 0.1) a.group.rotation.y += angleDiff(a.group.rotation.y, Math.PI) * Math.min(1, dt * 6);
      if (a.status === 'livre') {
        a.idleTimer -= dt;
        if (a.idleTimer <= 0) {
          a.idleTimer = 25 + Math.random() * 50;
          const plan = planCoffee(this.layout, pos, a.home);
          if (plan) a.queue = this.toQueue(plan, a.id);
        }
      }
    }
    // animations
    a.walking += ((moving ? 1 : 0) - a.walking) * Math.min(1, dt * 10);
    const sw = Math.sin(t * 10 + a.phase) * 0.6 * a.walking;
    a.legs[0].rotation.x = sw;
    a.legs[1].rotation.x = -sw;
    a.arms[0].rotation.x = -sw;
    a.arms[1].rotation.x = sw;
    a.body.position.y = Math.abs(Math.sin(t * 10 + a.phase)) * 0.06 * a.walking;
    // seated at the desk when home and still (Figma: working agents sit at the computer)
    const seated = !moving && !a.meeting && a.home && pos.distanceTo(a.home) < 0.12;
    a.sit = (a.sit ?? 0) + ((seated ? 1 : 0) - (a.sit ?? 0)) * Math.min(1, dt * 8);
    if (a.sit > 0.01) {
      a.body.position.y -= 0.12 * a.sit;
      a.legs[0].rotation.x = a.legs[0].rotation.x * (1 - a.sit) - 1.45 * a.sit;
      a.legs[1].rotation.x = a.legs[1].rotation.x * (1 - a.sit) - 1.45 * a.sit;
    }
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
