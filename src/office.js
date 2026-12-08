// Escritório 3D isométrico low-poly (Three.js)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

const W = 8; // largura de uma sala
const GAP = 3; // largura dos corredores
const FH = 9; // altura de cada andar
const EX = -GAP - 1.2; // x do elevador
const RANK_ICON = { diretora: '👑', chefe: '⭐', braco: '🤝', agente: '' };
const SPEED = 2.6;
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d4a373'];
const HAIR = ['#2b1d14', '#4a3222', '#0f0f0f', '#a0522d', '#d6b370', '#6b4f3a'];
const STATUS_COLOR = { livre: '#9ca3af', trabalhando: '#22c55e', aguardando: '#f59e0b', pensando: '#3b82f6' };

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...extra });
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const tint = (hex, amt) => new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), amt);

function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof color === 'object' ? color : mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function label(html, cls) {
  const el = document.createElement('div');
  el.className = cls;
  el.innerHTML = html;
  return new CSS2DObject(el);
}

export class Office {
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
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels-layer';
    container.appendChild(this.labels.domElement);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -200, 400);
    this.camera.zoom = 1;
    this.controls = new OrbitControls(this.camera, this.labels.domElement);
    this.controls.enableDamping = true;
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
  // Cada departamento é uma fileira: primeiro a "Chefia" (chefe, braço direito e quem não tem sala),
  // depois uma sala para cada subdivisão. Entre as fileiras há corredores e à esquerda um corredor central.
  static cellKey(agent, state) {
    return agent.roomId && state.rooms?.some((r) => r.id === agent.roomId) ? agent.roomId : `chefia:${agent.departmentId}`;
  }
  origin(cell) {
    return new THREE.Vector3(cell.x, cell.y, cell.z);
  }
  door(cell) {
    return new THREE.Vector3(cell.x + W / 2, cell.y, cell.z + this.D + GAP / 2);
  }
  deskPos(cell, k) {
    return new THREE.Vector3(cell.x + 2 + (k % 2) * 4, cell.y, cell.z + 1.8 + Math.floor(k / 2) * 3.3);
  }
  seatPos(cell, k) {
    return this.deskPos(cell, k).add(new THREE.Vector3(0, 0, 1.05));
  }
  cellOfPoint(p) {
    for (const c of this.cells.values()) {
      if (Math.abs(p.y - c.y) < 1 && p.x >= c.x - 0.1 && p.x <= c.x + W + 0.1 && p.z >= c.z - 0.1 && p.z <= c.z + this.D + 0.1) return c;
    }
    return null;
  }
  route(from, to) {
    const a = this.cellOfPoint(from), b = this.cellOfPoint(to);
    if (a && a === b) return [to.clone()];
    const pts = [];
    if (a) pts.push(this.door(a));
    const start = pts.at(-1) ?? from;
    const end = b ? this.door(b) : to;
    if (Math.abs(start.y - end.y) > 0.01) {
      // pega o elevador: vai até ele, sobe/desce e sai no andar certo
      pts.push(new THREE.Vector3(EX, start.y, start.z), new THREE.Vector3(EX, end.y, end.z));
    }
    if (b) pts.push(end);
    pts.push(to.clone());
    return pts;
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
      state.departments.map((d) => [d.id, d.name, d.color]),
      (state.rooms ?? []).map((r) => [r.id, r.name, r.departmentId]),
      state.agents.map((a) => [a.id, a.name, a.departmentId, a.roomId, a.rank]),
    ]);
    if (sig !== this.signature) {
      this.signature = sig;
      this.D = Math.max(7, 1.6 + maxRows * 3.3 + 0.4);
      this.rebuild(state);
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
      child.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
      this.world.remove(child);
    }
    this.cells.clear();
    // diretoria primeiro (com a copa), depois os outros departamentos
    const deps = [...state.departments].sort((a, b) => (a.id === 'dep_diretoria' ? -1 : b.id === 'dep_diretoria' ? 1 : 0));
    let maxCols = 1;
    this.floors = [];
    deps.forEach((d, i) => {
      const row = deps.length - 1 - i; // diretoria na cobertura
      const z = 0, y = row * FH;
      this.floors.push({ index: row, y, name: d.name, color: d.color, deptId: d.id });
      const cells = [{ key: `chefia:${d.id}`, name: deps.length && d.id === 'dep_diretoria' ? d.name : `${d.name} · Chefia`, deptId: d.id, roomId: null }];
      for (const r of (state.rooms ?? []).filter((r) => r.departmentId === d.id)) cells.push({ key: r.id, name: r.name, deptId: d.id, roomId: r.id });
      if (i === 0) cells.push({ key: 'copa', copa: true, deptId: null });
      cells.forEach((c, col) => {
        Object.assign(c, { x: col * (W + GAP), y, z, color: d.color, row });
        this.cells.set(c.key, c);
        if (c.copa) this.buildCopa(c); else this.buildRoom(c);
      });
      maxCols = Math.max(maxCols, cells.length);
    });
    this.grid = { cols: maxCols, rows: Math.max(1, deps.length) };
    this.floors.sort((a, b) => b.index - a.index);
    this.buildBuilding();
    this.buildOutdoors();
    this.onLayout?.(this.floors);
    this.setCut(this.currentFloor);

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
      if (actor.home && actor.home.distanceTo(home) > 0.05 && !actor.visiting) actor.queue = [{ walk: this.route(actor.group.position, home) }];
      actor.home = home;
      actor.screen = this.screens.get(a.id);
      actor.nameEl.textContent = a.name;
      actor.rankEl.textContent = RANK_ICON[a.rank] ?? '';
      if (!actor.queue.length && actor.group.position.distanceTo(home) > 0.05) actor.queue.push({ walk: this.route(actor.group.position, home) });
    }

    // câmera e sombras centralizadas no escritório
    const { cols, rows } = this.grid;
    const width = cols * (W + GAP) - GAP;
    const center = new THREE.Vector3(width / 2 - 2, (rows * FH) / 2 - 1, this.D / 2 + 2);
    this.span = Math.max(width + 10, rows * FH * 1.55);
    if (!this.centered) {
      this.controls.target.copy(center);
      this.camera.position.copy(center).add(new THREE.Vector3(40, 40, 40));
      this.home = { target: center.clone(), cam: this.camera.position.clone() };
      this.centered = true;
    }
    this.resize();
    this.sun.position.copy(center).add(new THREE.Vector3(25, 30, 60)); // sol baixo e de frente: ilumina dentro dos andares
    this.sun.target.position.copy(center);
    const s = this.span * 0.8;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 300 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  buildRoom(cell) {
    const dep = { color: cell.color, name: cell.name };
    const o = this.origin(cell);
    const g = new THREE.Group();
    g.position.copy(o);
    const D = this.D;
    g.add(box(W, 0.2, D, tint(dep.color, 0.82).getStyle(), W / 2, -0.1, D / 2));
    // tapete
    const rug = box(W - 3, 0.03, D - 3, tint(dep.color, 0.55).getStyle(), W / 2, 0.02, D / 2 + 0.3);
    rug.castShadow = false;
    g.add(rug);
    // paredes do fundo + faixa colorida
    g.add(box(W, 2, 0.25, '#f8fafc', W / 2, 1, 0.12));
    g.add(box(0.25, 2, D, '#f1f5f9', 0.12, 1, D / 2));
    g.add(box(W, 0.18, 0.3, dep.color, W / 2, 2.05, 0.12));
    g.add(box(0.3, 0.18, D, dep.color, 0.12, 2.05, D / 2));
    // quadro na parede
    g.add(box(2.4, 1.1, 0.05, '#ffffff', W / 2, 1.25, 0.28));
    g.add(box(2.2, 0.9, 0.02, tint(dep.color, 0.3).getStyle(), W / 2, 1.25, 0.31));
    // planta
    g.add(this.plant(W - 0.8, D - 0.8));
    g.add(this.plant(0.8, D - 0.8));
    // placa com o nome
    const sign = label(`<span class="sw" style="background:${dep.color}"></span>${escape(dep.name)}`, cell.roomId ? 'dept-sign sala' : 'dept-sign');
    sign.position.set(W / 2, 3.9, 0.2);
    sign.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    sign.element.addEventListener('click', () => (cell.roomId ? this.onSelectRoom?.(cell.roomId) : this.onSelectDept?.(cell.deptId)));
    g.add(sign);
    this.world.add(g);
  }

  buildCopa(cell) {
    const o = this.origin(cell);
    const g = new THREE.Group();
    g.position.copy(o);
    const D = this.D;
    g.add(box(W, 0.2, D, '#efe6d8', W / 2, -0.1, D / 2));
    g.add(box(W, 2, 0.25, '#fff7ed', W / 2, 1, 0.12));
    g.add(box(0.25, 2, D, '#fff7ed', 0.12, 1, D / 2));
    // balcão e máquina de café
    g.add(box(3.4, 1, 0.9, '#a16207', 2.2, 0.5, 0.75));
    g.add(box(3.5, 0.1, 1, '#e7e5e4', 2.2, 1.05, 0.75));
    g.add(box(0.6, 0.8, 0.5, '#1f2937', 1.1, 1.5, 0.7));
    g.add(box(0.2, 0.08, 0.08, '#ef4444', 1.1, 1.7, 0.97));
    // mesa redonda
    const table = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.1, 10), mat('#fafaf9'));
    table.position.set(5.6, 0.8, D / 2);
    table.castShadow = table.receiveShadow = true;
    g.add(table, box(0.15, 0.8, 0.15, '#57534e', 5.6, 0.4, D / 2));
    // sofá
    g.add(box(3.2, 0.5, 1, '#0ea5e9', 2.4, 0.35, D - 1.2), box(3.2, 0.8, 0.3, '#0284c7', 2.4, 0.6, D - 0.6));
    g.add(this.plant(W - 0.8, 0.8));
    const sign = label('☕ Copa', 'dept-sign copa');
    sign.position.set(W / 2, 3.9, 0.2);
    g.add(sign);
    this.world.add(g);
    this.copaSpots = [
      new THREE.Vector3(1.2, 0, 1.7), new THREE.Vector3(2.8, 0, 1.8),
      new THREE.Vector3(4.1, 0, D / 2), new THREE.Vector3(7.1, 0, D / 2),
      new THREE.Vector3(5.6, 0, D / 2 + 1.6), new THREE.Vector3(5.6, 0, D / 2 - 1.6),
    ].map((p) => p.add(o));
  }

  buildBuilding() {
    const width = this.grid.cols * (W + GAP) - GAP;
    const x0 = EX - 1.6, x1 = width + 0.6, depth = this.D + GAP;
    const bw = x1 - x0, cx = (x0 + x1) / 2;
    const top = this.grid.rows * FH;
    for (const f of this.floors) {
      const g = new THREE.Group();
      g.position.y = f.y;
      g.userData.floorY = f.y;
      g.add(box(bw, 0.3, depth + 0.6, '#e7e5e4', cx, -0.25, depth / 2 - 0.3)); // laje
      g.add(box(bw, 0.32, 0.12, f.color, cx, -0.25, depth + 0.02)); // faixa colorida na borda
      if (f.index > 0) g.add(box(bw, 0.05, depth + 0.6, '#f8fafc', cx, -0.42, depth / 2 - 0.3)); // forro do andar de baixo
      // janelas na parede da esquerda
      for (let z = 1.5; z < depth - 1; z += 2.6) g.add(box(0.08, 1.6, 1.6, '#93c5fd', x0 - 0.02, 2.8, z));
      g.userData.slab = true;
      this.world.add(g);
      const n = f.index === 0 ? 'Térreo' : `${f.index}º andar`;
      const sign = label(`<b>${n}</b> · ${escape(f.name)}`, 'floor-sign');
      sign.position.set(x0 + 0.4, f.y + 2.6, depth - 0.4);
      sign.userData.floorY = f.y;
      this.world.add(sign);
    }
    // estrutura que atravessa todos os andares: fachada, pilares e elevador
    const all = new THREE.Group();
    all.userData.allFloors = true;
    all.add(box(bw, top, 0.3, '#f1f5f9', cx, top / 2 - 0.1, -0.45));
    all.add(box(0.3, top, depth + 0.6, '#e2e8f0', x0 - 0.2, top / 2 - 0.1, depth / 2 - 0.3));
    all.add(box(0.5, top, 0.5, '#cbd5e1', x0 + 0.2, top / 2 - 0.1, depth + 0.05));
    const glass = new THREE.MeshStandardMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.18, roughness: 0.1, depthWrite: false });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) all.add(box(0.1, top, 0.1, '#64748b', EX + dx, top / 2 - 0.1, depth - GAP / 2 + dz));
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(2, top, 2), glass);
    shaft.position.set(EX, top / 2 - 0.1, depth - GAP / 2);
    all.add(shaft);
    this.world.add(all);
    // cobertura
    const roof = new THREE.Group();
    roof.userData.roof = true;
    roof.userData.floorY = top;
    roof.userData.slab = true;
    roof.add(box(bw + 0.6, 0.5, depth + 1.2, '#cbd5e1', cx, top - 0.25, depth / 2 - 0.3));
    roof.add(box(bw * 0.3, 1.2, 2.5, '#94a3b8', cx + bw * 0.25, top + 0.6, 2));
    const nome = label('🏢 Escritório IA', 'floor-sign roof');
    nome.position.set(cx, top + 2.2, depth / 2);
    roof.add(nome);
    this.world.add(roof);
  }

  buildOutdoors() {
    const g = new THREE.Group();
    g.userData.allFloors = true;
    const w = this.grid.cols * (W + GAP), d = this.D + GAP;
    // calçada em volta do prédio
    g.add(box(w + 14, 0.12, d + 16, '#d6d3d1', w / 2 - 4, -0.17, d / 2 + 3));
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + 0.3;
      const r = Math.max(w, d) * 0.6 + 10 + (hash('t' + i) % 10);
      g.add(this.tree(w / 2 + Math.cos(ang) * r, d / 2 + Math.sin(ang) * r, 0.8 + (hash('s' + i) % 5) / 6));
    }
    this.world.add(g);
  }

  /** Centraliza a câmera num andar (ou no prédio todo, com null). */
  focusFloor(index) {
    if (this.fp.on) return this.enterFirstPerson(index);
    const f = this.floors?.find((x) => x.index === index);
    this.setCut(f ? index : null);
    const target = f ? new THREE.Vector3(this.home.target.x, f.y + 1.5, this.home.target.z) : this.home.target.clone();
    const delta = target.sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone(), zoom: [this.camera.zoom, f ? 2.2 : 1] };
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
    const shirt = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.62, 7), mat(color));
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
    g.traverse((o) => (o.userData.agentId = a.id));
    lbl.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    lbl.element.addEventListener('click', () => this.onSelectAgent?.(a.id));
    this.scene.add(g);
    return {
      id: a.id, group: g, body, legs, arms, head, shirt, ring, status: a.status, queue: [], walking: 0,
      labelEl: lbl.element, nameEl: lbl.element.querySelector('.nm'), rankEl: lbl.element.querySelector('.rk'), bubble, bubbleTimer: null,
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
    for (const a of this.actors.values()) a.labelEl.classList.toggle('selected', a.id === agentId);
    this.selected = agentId;
  }
  focus(agentId) {
    const a = this.actors.get(agentId);
    if (!a) return;
    if (this.fp.on) return;
    const fl = this.floors?.find((f) => Math.abs(f.y - (a.home?.y ?? a.group.position.y)) < 1);
    if (fl) this.setCut(fl.index);
    const delta = a.group.position.clone().sub(this.controls.target);
    this.panTo = { delta, t: 0, start: this.controls.target.clone(), cam: this.camera.position.clone() };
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
    if (!a || !b) return;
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
  setCut(index) {
    const f = this.floors?.find((x) => x.index === index);
    this.currentFloor = f ? index : null;
    this.floorY = f ? f.y : null;
    this.applyVisibility();
    this.onFloorChange?.(this.currentFloor, this.fp.on, this.fp.controls.isLocked);
  }

  /** Prédio todo: tudo aparece. Andar escolhido: só ele (e, na 1ª pessoa, a laje de cima como teto). */
  applyVisibility() {
    const fy = this.floorY;
    for (const child of this.world.children) {
      const y = child.userData.floorY ?? child.position.y;
      if (fy === null || fy === undefined) child.visible = true;
      else if (child.userData.allFloors) child.visible = true;
      else if (Math.abs(y - fy) < 0.5) child.visible = !child.userData.roof;
      else if (this.fp.on && child.userData.slab && Math.abs(y - (fy + FH)) < 0.5) child.visible = true; // teto
      else child.visible = false;
    }
  }
  onFloor(y) {
    return this.floorY === null || this.floorY === undefined || Math.abs(y - this.floorY) < 0.5;
  }

  // ---------- 1ª pessoa ----------
  setupFirstPerson() {
    const cam = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);
    const controls = new PointerLockControls(cam, this.labels.domElement);
    this.fp = { on: false, cam, controls, keys: new Set(), vel: new THREE.Vector3() };
    controls.addEventListener('lock', () => this.onFloorChange?.(this.currentFloor, true, true));
    controls.addEventListener('unlock', () => this.onFloorChange?.(this.currentFloor, true, false));
    const isTyping = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    addEventListener('keydown', (e) => {
      if (!this.fp.on || isTyping()) return;
      const k = e.key.toLowerCase();
      if (k === 'e' || k === 'pageup') this.changeFloor(+1);
      else if (k === 'q' || k === 'pagedown') this.changeFloor(-1);
      else this.fp.keys.add(k);
    });
    addEventListener('keyup', (e) => this.fp.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.fp.keys.clear());
  }

  enterFirstPerson(index = this.currentFloor ?? this.floors?.at(-1)?.index ?? 0) {
    const f = this.floors.find((x) => x.index === index) ?? this.floors.at(-1);
    const fp = this.fp;
    const first = !fp.on;
    fp.on = true;
    this.activeCam = fp.cam;
    this.controls.enabled = false;
    if (first) {
      const width = this.grid.cols * (W + GAP) - GAP;
      fp.cam.position.set(Math.min(width / 2, 14), f.y + 1.65, this.D + GAP - 0.6);
      fp.cam.rotation.set(0, 0, 0, 'YXZ'); // olhando para dentro das salas
    } else {
      fp.cam.position.y = f.y + 1.65;
    }
    this.setCut(f.index);
    this.resize();
  }

  exitFirstPerson() {
    const fp = this.fp;
    if (!fp.on) return;
    fp.on = false;
    fp.keys.clear();
    if (fp.controls.isLocked) fp.controls.unlock();
    this.activeCam = this.camera;
    this.controls.enabled = true;
    this.setCut(this.currentFloor);
    this.resize();
  }

  changeFloor(dir) {
    const idx = (this.currentFloor ?? 0) + dir;
    if (!this.floors?.some((f) => f.index === idx)) return;
    const fp = this.fp;
    // sai pelo elevador
    fp.cam.position.x = Math.max(fp.cam.position.x, EX + 1.8);
    this.enterFirstPerson(idx);
  }

  moveFirstPerson(dt) {
    const fp = this.fp, k = fp.keys;
    const dir = new THREE.Vector3(
      (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0), 0,
      (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0),
    );
    const speed = k.has('shift') ? 9 : 4.5;
    const target = dir.lengthSq() ? dir.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), fp.cam.rotation.y).multiplyScalar(speed) : new THREE.Vector3();
    fp.vel.lerp(target, Math.min(1, dt * 10));
    const p = fp.cam.position.addScaledVector(fp.vel, dt);
    const width = this.grid.cols * (W + GAP) - GAP;
    p.x = THREE.MathUtils.clamp(p.x, EX - 0.6, width - 0.3);
    p.z = THREE.MathUtils.clamp(p.z, 0.4, this.D + GAP - 0.2);
    // não atravessa as paredes das salas (só entra pela frente, perto da porta)
    if (p.z < this.D) {
      const local = ((p.x % (W + GAP)) + (W + GAP)) % (W + GAP);
      if (p.x < 0) p.z = Math.max(p.z, this.D + 0.3); // corredor do elevador
      else if (local > W) p.x = p.x - local + (local > W + GAP / 2 ? W + GAP + 0.35 : W - 0.35);
      else if (local < 0.35) p.x += 0.35 - local;
    }
  }

  // ---------- animação ----------
  resize() {
    const w = innerWidth, h = innerHeight;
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
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = this.timer.getElapsed();
    if (this.panTo) {
      const p = this.panTo;
      p.t = Math.min(1, p.t + dt * 2);
      const k = 1 - (1 - p.t) ** 3;
      this.controls.target.copy(p.start).addScaledVector(p.delta, k);
      this.camera.position.copy(p.cam).addScaledVector(p.delta, k);
      if (p.zoom) { this.camera.zoom = p.zoom[0] + (p.zoom[1] - p.zoom[0]) * k; this.camera.updateProjectionMatrix(); }
      if (p.t >= 1) this.panTo = null;
    }
    for (const a of this.actors.values()) {
      this.updateActor(a, dt, t);
      a.group.visible = this.onFloor(a.group.position.y);
      if (this.fp.on) a.labelEl.style.opacity = a.group.position.distanceTo(this.fp.cam.position) < 16 && Math.abs(a.group.position.y + 1.6 - this.fp.cam.position.y) < 2 ? '1' : '0';
      else a.labelEl.style.opacity = '';
    }
    if (this.fp.on) this.moveFirstPerson(dt);
    else this.controls.update();
    this.renderer.render(this.scene, this.activeCam);
    this.labels.render(this.scene, this.activeCam);
  }

  updateActor(a, dt, t) {
    const pos = a.group.position;
    // se chegou trabalho e ele está passeando na copa, volta pra mesa
    if (a.status !== 'livre' && !a.visiting && a.home && pos.distanceTo(a.home) > 0.1 && !a.queue.some((s) => s.walkHome || s.walk)) {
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
          if (Math.random() < 0.45 && this.copaSpots) {
            const spot = this.copaSpots[Math.floor(Math.random() * this.copaSpots.length)];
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
