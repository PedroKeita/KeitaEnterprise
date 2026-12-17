// Modo 2D: um andar visto de cima em pixel art (estilo RPG), desenhado em baixa resolução e ampliado sem suavizar.
// Os funcionários seguem os planos do diretor, como no 3D. No modo jogável, você anda com o seu próprio personagem.
import { FH, GAP, type Layout } from '../app/layout.ts';
import { planMeeting, planMeetingEnd, planVisit, visibleState } from '../app/director.ts';
import type { AgentPlan, SceneView } from '../app/views.ts';
import { makeWalker, stepWalker, toQueue, dirOf, type Walker, type Dir } from './walkers.ts';
import { buildSheet, lookFor, sheetRow, type Look } from './sprites.ts';
import { drawFloor, desk, type Brush } from './tiles.ts';
import { floorBounds, floorWalls, inputVector, moveWithCollision, PLAYER_SPEED, type Rect } from './player.ts';
import { loadPrefs, type Avatar } from '../ui/prefs.ts';

const PX_OF = { 16: 12, 32: 24 }; // pixels por unidade do mundo: o personagem tem 16 ou 32 px de altura
const TALK_DIST = 1.8;
const ELEVATOR_DIST = 1.6;
const STATE_TEXT = { livre: 'livre', trabalhando: 'trabalhando', pensando: 'pensando', falando: 'falando', aguardando: 'esperando colega', reuniao: 'em reunião' };
const STATE_DOT = { livre: '#64748b', trabalhando: '#22c55e', pensando: '#a78bfa', falando: '#38bdf8', aguardando: '#f59e0b', reuniao: '#6366f1' };

interface Bubble { text: string; until: number }

export class PixelScene implements SceneView {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  small: HTMLCanvasElement;
  sctx: CanvasRenderingContext2D;
  list: HTMLUListElement;
  live: HTMLElement;
  layout: Layout | null = null;
  state: any = null;
  plans: AgentPlan[] = [];
  walkers = new Map<string, Walker>();
  bubbles = new Map<string, Bubble>();
  thinking: string | null = null;
  speaking = new Set<string>();
  selected: string | null = null;
  currentFloor: string | null = null;
  currentBuilding: string | null = null;
  reduceMotion = false;
  lowPower = false;
  view = { scale: 1, ox: 0, oy: 0, x0: 0, z0: 0 };
  size: 16 | 32 = 16;
  avatar: Avatar;
  sheets = new Map<string, HTMLCanvasElement>();
  playing = false;
  player = { x: 0, z: 0, dir: 'up' as Dir, moving: false, step: 0 };
  keys = new Set<string>();
  walls: Rect[] = [];
  solids: Rect[] = [];
  prompt = '';
  onKeyDown = (e: KeyboardEvent) => this.key(e, true);
  onKeyUp = (e: KeyboardEvent) => this.key(e, false);
  onBlur = () => this.keys.clear();
  raf = 0;
  last = 0;
  listKey = '';
  listAt = 0;
  onSelectAgent?: (id: string) => void;
  onSelectDept?: (id: string) => void;
  onSelectMeeting?: () => void;
  onLayout?: (floors: any[]) => void;
  onFloorChange?: (floor: any, fp: boolean, locked: boolean, building: any) => void;
  fp = { on: false, controls: { isLocked: false } };

  constructor(container: HTMLElement) {
    this.host = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pixel-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d');
    this.small = document.createElement('canvas');
    this.sctx = this.small.getContext('2d');
    // leitor de tela: a cena é desenho, então os agentes do andar também viram uma lista de botões
    this.list = document.createElement('ul');
    this.list.className = 'sr-only';
    this.list.setAttribute('aria-label', 'Funcionários neste andar');
    this.live = document.createElement('div');
    this.live.className = 'sr-only';
    this.live.setAttribute('aria-live', 'polite');
    container.append(this.canvas, this.list, this.live);
    this.canvas.addEventListener('click', (e) => this.click(e));
    this.list.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-agent]')?.dataset.agent;
      if (id) this.onSelectAgent?.(id);
    });
    const prefs = loadPrefs();
    this.size = prefs.pixelSize;
    this.avatar = prefs.avatar;
    addEventListener('keydown', this.onKeyDown);
    addEventListener('keyup', this.onKeyUp);
    addEventListener('blur', this.onBlur);
    this.resize();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (t - (this.last || t)) / 1000);
      if (this.lowPower && t - this.last < 1000 / 30 && this.last) return;
      this.last = t;
      this.tick(dt, t / 1000);
    };
    this.raf = requestAnimationFrame(loop);
  }

  get floors() { return this.layout?.floors ?? []; }
  get buildings() { return this.layout?.buildings ?? []; }
  get floor() { return this.floors.find((f) => f.key === this.currentFloor) ?? null; }
  get PX() { return PX_OF[this.size]; }

  load(layout: Layout, state: any) {
    this.layout = layout;
    this.state = state;
    if (!this.floor) this.currentFloor = this.busiestFloor();
    this.currentBuilding = this.floor?.b ?? null;
    this.onLayout?.(layout.floors);
    this.fit();
  }

  /** Andar com mais gente (o 2D sempre mostra um andar). */
  busiestFloor(): string | null {
    const count = new Map<string, number>();
    for (const f of this.floors) count.set(f.key, 0);
    for (const p of this.plans) {
      const f = this.floorOf(p.seat.home);
      if (f) count.set(f.key, count.get(f.key) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  floorOf(p) {
    const b = this.layout?.buildingOf(p);
    return this.floors.find((f) => f.b === (b?.id ?? f.b) && Math.abs(f.y - p.y) < FH / 2) ?? null;
  }

  direct(plans: AgentPlan[]) {
    const first = !this.plans.length;
    this.plans = plans;
    const ids = new Set(plans.map((p) => p.agent.id));
    for (const id of this.walkers.keys()) if (!ids.has(id)) this.walkers.delete(id);
    for (const p of plans) {
      const w = this.walkers.get(p.agent.id);
      if (!w) { this.walkers.set(p.agent.id, makeWalker(p.agent.id, p.seat.home, p.seat.color)); continue; }
      w.color = p.seat.color;
      if (w.home.distanceTo(p.seat.home) > 0.05) { w.home = p.seat.home.clone(); if (!w.meeting) w.queue = [{ walkHome: true }]; }
    }
    if (!this.floor || first) this.setFloor(this.busiestFloor());
    this.renderList();
  }

  update(state: any) { this.state = state; this.renderList(); }

  // ---------- desenho ----------
  /** Tamanho da imagem pequena = o prédio do andar; a escala é inteira para o pixel ficar nítido. */
  fit() {
    const b = this.layout?.bOf(this.floor?.b);
    if (!b || !this.layout) return;
    const P = this.layout.P;
    const w = 3 * P - GAP + 4, h = b.rows * P - GAP + 4;
    this.view.x0 = b.ox - 2; this.view.z0 = b.oz - 2;
    this.small.width = Math.ceil(w * this.PX); this.small.height = Math.ceil(h * this.PX);
    const cw = this.canvas.width, ch = this.canvas.height;
    const fitK = Math.min(cw / this.small.width, ch / this.small.height);
    const scale = fitK >= 1 ? Math.floor(fitK) : fitK; // escala inteira deixa o pixel nítido
    this.view.scale = scale;
    this.view.ox = Math.floor((cw - this.small.width * scale) / 2);
    this.view.oy = Math.floor((ch - this.small.height * scale) / 2);
  }
  /** Mundo (x, z) para pixel da imagem pequena. */
  sx(x: number) { return Math.round((x - this.view.x0) * this.PX); }
  sy(z: number) { return Math.round((z - this.view.z0) * this.PX); }

  tick(dt: number, t: number) {
    if (!this.layout) return;
    for (const w of this.walkers.values()) {
      const agent = this.state?.agents.find((a) => a.id === w.id);
      stepWalker(w, dt, this.layout, agent?.status === 'livre' || !agent?.status);
    }
    if (this.playing) this.stepPlayer(dt);
    if (t - this.listAt > 1) { this.listAt = t; this.renderList(); } // quem entrou ou saiu do andar
    this.draw(t);
  }

  draw(t: number) {
    const s = this.sctx, f = this.floor, L = this.layout;
    s.imageSmoothingEnabled = false;
    s.fillStyle = '#0b1020';
    s.fillRect(0, 0, this.small.width, this.small.height);
    if (!f || !L) return this.blit();
    const brush: Brush = { s, px: this.PX, sx: (x) => this.sx(x), sy: (z) => this.sy(z) };
    const here = [...this.walkers.values()].filter((w) => this.floorOf(w.pos)?.key === f.key);
    const elBusy = [...this.walkers.values()].some((w) => w.moving && Math.abs(w.pos.y - f.y) > 0.2 && this.layout.buildingOf(w.pos)?.id === f.b);
    drawFloor(brush, L, f.key, t, elBusy);
    for (const p of this.plans) {
      if (this.floorOf(p.seat.home)?.key !== f.key) continue;
      desk(brush, p.seat.home.x, p.seat.home.z, this.visible(p.agent.id) === 'trabalhando', t + p.seat.index);
    }
    // personagens em ordem de profundidade (quem está mais embaixo fica na frente)
    const actors: { z: number; draw: () => void }[] = here.map((w) => ({ z: w.pos.z, draw: () => this.drawWalker(w, t) }));
    if (this.playing) actors.push({ z: this.player.z, draw: () => this.drawSprite(this.sheet('__player', this.avatar), this.player.x, this.player.z, this.player.dir, this.player.moving ? this.player.step : -1, t, 0) });
    actors.sort((a, b) => a.z - b.z).forEach((a) => a.draw());
    this.blit();
    this.drawText(L.floorPlans.find((p) => p.f.key === f.key), t);
  }

  sheet(key: string, look: Look) {
    const k = `${key}|${this.size}|${JSON.stringify(look)}`;
    let sh = this.sheets.get(k);
    if (!sh) { sh = buildSheet(look, this.size); this.sheets.set(k, sh); }
    return sh;
  }

  /** Um quadro da folha: andando alterna passo A / parado / passo B; parado "respira" de leve. */
  drawSprite(sheet: HTMLCanvasElement, x: number, z: number, dir: Dir, step: number, t: number, phase: number) {
    const s = this.sctx, n = this.size;
    const frame = step < 0 ? 0 : [1, 0, 2, 0][Math.floor(step) % 4];
    const breathe = step < 0 && !this.reduceMotion && Math.floor(t * 1.2 + phase) % 2 ? 1 : 0;
    const px = this.sx(x) - n / 2, py = this.sy(z) - n + Math.round(n / 16) + breathe * Math.round(n / 16);
    s.fillStyle = 'rgba(0,0,0,.3)';
    s.fillRect(this.sx(x) - n * 0.3, this.sy(z) - n / 16, n * 0.6, n / 8);
    s.drawImage(sheet, frame * n, sheetRow(dir) * n, n, n, px, py, n, n);
  }

  drawWalker(w: Walker, t: number) {
    const agent = this.state?.agents.find((a) => a.id === w.id);
    const seated = !w.moving && !w.queue.length && w.pos.distanceTo(w.home) < 0.1;
    const dir: Dir = seated ? 'up' : w.dir;
    this.drawSprite(this.sheet(w.id, lookFor(w.id, w.color)), w.pos.x, w.pos.z, dir, w.moving ? t * 8 + w.phase : -1, t, w.phase);
    const s = this.sctx, n = this.size, x = this.sx(w.pos.x), top = this.sy(w.pos.z) - n;
    // estado: um pontinho colorido acima da cabeça; seleção: seta que pula
    s.fillStyle = STATE_DOT[this.visible(w.id)];
    s.fillRect(x + n / 4, top - n / 8, Math.max(2, n / 8), Math.max(2, n / 8));
    if (this.selected === w.id) {
      const hop = this.reduceMotion ? 0 : Math.round(Math.abs(Math.sin(t * 4)) * n / 8);
      s.fillStyle = '#fde047';
      for (let i = 0; i < 3; i++) s.fillRect(x - 3 + i, top - n / 4 - hop + i, 7 - i * 2, 1);
    }
    if (this.thinking === w.id) { // "…" animado
      s.fillStyle = '#e9d5ff';
      const k = Math.floor(t * 3) % 4;
      for (let i = 0; i < Math.min(3, k); i++) s.fillRect(x - 4 + i * 4, top - n / 3, 2, 2);
    }
    void agent;
  }

  /** No modo jogável a câmera segue você com zoom (uns 28 passos de largura); fora dele, mostra o andar inteiro. */
  camera() {
    if (!this.playing) return; // fit() já foi feito ao trocar de andar ou de tamanho
    const cw = this.canvas.width, ch = this.canvas.height;
    const k = Math.max(1, Math.round(cw / (28 * this.PX)));
    this.view.scale = k;
    this.view.ox = Math.round(cw / 2 - this.sx(this.player.x) * k);
    this.view.oy = Math.round(ch / 2 - this.sy(this.player.z) * k);
  }

  blit() {
    this.camera();
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#070b16';
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.small, this.view.ox, this.view.oy, this.small.width * this.view.scale, this.small.height * this.view.scale);
  }

  /** Nomes das salas e balões de fala na tela grande (texto legível, não pixelado). */
  drawText(plan, t: number) {
    const c = this.ctx, k = this.view.scale, dpr = devicePixelRatio || 1;
    const X = (x: number) => this.view.ox + this.sx(x) * k, Y = (z: number) => this.view.oy + this.sy(z) * k;
    c.textAlign = 'center';
    c.font = `${Math.round(11 * dpr)}px system-ui, sans-serif`;
    c.fillStyle = 'rgba(226,232,240,.85)';
    const C = this.layout.C;
    for (const cell of plan?.cells ?? []) c.fillText(cell.name ?? (cell.copa ? 'Copa' : cell.reuniao ? 'Reunião geral' : ''), X(cell.x + C / 2), Y(cell.z) + 14 * dpr);
    for (const e of plan?.empties ?? []) c.fillText(e.kind === 'reuniao' ? 'Sala de reunião' : 'Lounge', X(e.x + C / 2), Y(e.z) + 14 * dpr);
    const now = t;
    for (const w of this.walkers.values()) {
      if (this.floorOf(w.pos)?.key !== this.currentFloor) continue;
      const bubble = this.bubbles.get(w.id);
      const text = bubble && bubble.until > now ? bubble.text : this.thinking === w.id ? '…' : null;
      const x = X(w.pos.x), y = Y(w.pos.z) - (this.size + 6) * k;
      if (this.selected === w.id || text) {
        const name = this.state?.agents.find((a) => a.id === w.id)?.name ?? '';
        c.fillStyle = '#e2e8f0';
        c.fillText(name, x, Y(w.pos.z) + 4 * k + 10 * dpr);
      }
      if (!text) continue;
      const shown = text.length > 60 ? `${text.slice(0, 57)}…` : text;
      const tw = c.measureText(shown).width + 12 * dpr;
      c.fillStyle = '#f8fafc';
      c.fillRect(x - tw / 2, y - 18 * dpr, tw, 20 * dpr);
      c.fillStyle = '#0f172a';
      c.fillText(shown, x, y - 4 * dpr);
    }
    if (!this.playing) return;
    c.fillStyle = '#fde047';
    c.fillText(this.avatar.name || 'Você', X(this.player.x), Y(this.player.z) + 4 * k + 10 * dpr);
    const help = this.prompt || 'WASD ou setas: andar · Shift: correr · E: interagir · Esc: sair do modo jogável';
    c.font = `${Math.round(13 * dpr)}px system-ui, sans-serif`;
    const tw = c.measureText(help).width + 24 * dpr;
    c.fillStyle = 'rgba(15,23,42,.85)';
    c.fillRect(this.canvas.width / 2 - tw / 2, 12 * dpr, tw, 28 * dpr);
    c.fillStyle = this.prompt ? '#fde047' : '#e2e8f0';
    c.fillText(help, this.canvas.width / 2, 31 * dpr);
  }

  visible(id: string) {
    const agent = this.state?.agents.find((a) => a.id === id);
    return visibleState({ status: agent?.status, meeting: this.walkers.get(id)?.meeting, thinking: this.thinking === id, speaking: this.speaking.has(id) });
  }

  // ---------- teclado e leitor de tela ----------
  renderList() {
    const ids = [...this.walkers.values()].filter((w) => this.floorOf(w.pos)?.key === this.currentFloor).map((w) => w.id);
    const rows = ids.map((id) => {
      const a = this.state?.agents.find((x) => x.id === id);
      return a ? [id, `${a.name}, ${a.role ?? ''}, ${STATE_TEXT[this.visible(id)]}`] : null;
    }).filter(Boolean);
    const key = JSON.stringify([rows, this.selected]);
    if (key === this.listKey) return;
    this.listKey = key;
    const focused = (document.activeElement as HTMLElement)?.dataset?.agent;
    this.list.innerHTML = rows.map(([id, label]) => `<li><button type="button" data-agent="${esc(id)}" aria-pressed="${this.selected === id}">${esc(label)}</button></li>`).join('');
    if (focused) this.list.querySelector<HTMLElement>(`[data-agent="${CSS.escape(focused)}"]`)?.focus();
  }

  click(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1, k = this.view.scale;
    const px = ((e.clientX - r.left) * dpr - this.view.ox) / k, py = ((e.clientY - r.top) * dpr - this.view.oy) / k;
    const x = px / this.PX + this.view.x0, z = py / this.PX + this.view.z0;
    let best: Walker | null = null, bestD = 0.9;
    for (const w of this.walkers.values()) {
      if (this.floorOf(w.pos)?.key !== this.currentFloor) continue;
      const d = Math.hypot(w.pos.x - x, w.pos.z - z);
      if (d < bestD) { best = w; bestD = d; }
    }
    if (best) return this.onSelectAgent?.(best.id);
    const cell = this.layout?.cellOfPoint({ x, y: this.floor?.y ?? 0, z });
    if (cell?.reuniao) this.onSelectMeeting?.();
    else if (cell?.deptId) this.onSelectDept?.(cell.deptId);
  }

  // ---------- contrato da cena ----------
  setFloor(key: string | null) {
    if (!key || !this.floors.some((f) => f.key === key)) return;
    this.currentFloor = key;
    this.currentBuilding = this.floor.b;
    this.walls = floorWalls(this.layout, key);
    this.solids = this.plans.filter((p) => this.floorOf(p.seat.home)?.key === key)
      .map((p) => ({ x: p.seat.home.x - 0.8, z: p.seat.home.z - 1.15, w: 1.6, d: 0.6 }));
    if (this.playing) this.spawn();
    this.fit();
    this.renderList();
    this.live.textContent = `Andar: ${this.floor.name}`;
    this.onFloorChange?.(this.currentFloor, false, false, this.currentBuilding);
  }
  focusFloor(key: string | null) { this.setFloor(key ?? this.currentFloor); }
  focusBuilding(id: string) {
    const fs = this.floors.filter((f) => f.b === id).sort((a, b) => a.level - b.level);
    this.setFloor(fs.find((f) => this.plans.some((p) => this.floorOf(p.seat.home)?.key === f.key))?.key ?? fs[0]?.key);
  }
  select(id: string | null) { this.selected = id; this.renderList(); }
  focus(id: string) {
    const w = this.walkers.get(id);
    const f = w && this.floorOf(w.pos);
    if (f && f.key !== this.currentFloor) this.setFloor(f.key);
  }
  setThinking(id: string, on: boolean) { this.thinking = on ? id : this.thinking === id ? null : this.thinking; this.renderList(); }
  setSpeaking(id: string, on: boolean) { if (on) this.speaking.add(id); else this.speaking.delete(id); }
  pulseMouth() {}
  speech(id: string, text: string, secs = 5) {
    this.bubbles.set(id, { text, until: performance.now() / 1000 + secs });
    const name = this.state?.agents.find((a) => a.id === id)?.name;
    if (name && this.floorOf(this.walkers.get(id)?.pos ?? { x: 0, y: -99, z: 0 })?.key === this.currentFloor) this.live.textContent = `${name}: ${text}`;
  }
  visit(fromId: string, toId: string, text: string) {
    const a = this.walkers.get(fromId), b = this.walkers.get(toId);
    if (!a || !b || a.meeting || b.meeting || !this.layout) return;
    a.queue = toQueue(planVisit(this.layout, a.pos, b.home, text), (who, say, secs) => this.speech(who === 'self' ? fromId : toId, say, secs));
  }
  startMeeting(ids: string[]) {
    if (!this.layout) return;
    for (const plan of planMeeting(this.layout, ids, (id) => this.walkers.get(id)?.pos ?? null)) {
      const w = this.walkers.get(plan.id);
      w.meeting = true;
      w.queue = toQueue(plan.steps, () => {});
    }
    const cell = this.layout.cells.get('reuniao');
    const f = cell && this.floors.find((x) => x.b === cell.b && Math.abs(x.y - cell.y) < 0.5);
    if (f) this.setFloor(f.key);
  }
  endMeeting() {
    for (const w of this.walkers.values()) {
      if (!w.meeting) continue;
      w.meeting = false;
      w.queue = toQueue(planMeetingEnd(), () => {});
    }
    this.thinking = null;
  }
  setLowPower(on: boolean) { this.lowPower = on; }
  setReduceMotion(on: boolean) { this.reduceMotion = on; }
  // ---------- modo jogável ----------
  setLook(p: { pixelSize: 16 | 32; avatar: Avatar }) {
    this.avatar = p.avatar;
    if (this.size !== p.pixelSize) { this.size = p.pixelSize; this.fit(); }
    this.sheets.clear();
  }
  togglePlay(on = !this.playing) {
    this.playing = on;
    this.keys.clear();
    this.prompt = '';
    if (on) this.spawn(); else this.fit();
    this.canvas.tabIndex = on ? 0 : -1;
    if (on) this.canvas.focus();
    this.live.textContent = on ? 'Modo jogável ligado. WASD ou setas andam, E interage, Esc sai.' : 'Modo jogável desligado.';
    return on;
  }
  /** Começa na frente do elevador do andar. */
  spawn() {
    const f = this.floor;
    if (!f || !this.layout) return;
    const out = this.layout.elevator(f.y, this.layout.bOf(f.b)).out;
    Object.assign(this.player, { x: out.x, z: out.z + 0.6, dir: 'down', moving: false });
  }
  stepPlayer(dt: number) {
    const f = this.floor;
    if (!f || !this.layout) return;
    const v = inputVector(this.keys);
    const speed = PLAYER_SPEED * (this.keys.has('shift') ? 1.8 : 1) * dt;
    const p = this.player;
    p.moving = !!(v.x || v.z);
    if (p.moving) {
      p.dir = dirOf(v.x, v.z, p.dir);
      Object.assign(p, moveWithCollision(p, v.x * speed, v.z * speed, this.walls, floorBounds(this.layout, f.b), this.solids));
      p.step += dt * (this.keys.has('shift') ? 14 : 9);
    }
    const near = this.nearestAgent();
    const name = near && this.state?.agents.find((a) => a.id === near.id)?.name;
    this.prompt = this.nearElevator() ? 'E: subir um andar · Q: descer um andar' : name ? `E: falar com ${name}` : '';
  }
  nearestAgent() {
    let best: Walker | null = null, bestD = TALK_DIST;
    for (const w of this.walkers.values()) {
      if (this.floorOf(w.pos)?.key !== this.currentFloor) continue;
      const d = Math.hypot(w.pos.x - this.player.x, w.pos.z - this.player.z);
      if (d < bestD) { best = w; bestD = d; }
    }
    return best;
  }
  nearElevator() {
    const f = this.floor;
    if (!f) return false;
    const el = this.layout.elevator(f.y, this.layout.bOf(f.b)).in;
    return Math.hypot(el.x - this.player.x, el.z - this.player.z) < ELEVATOR_DIST;
  }
  /** Outro andar do mesmo prédio, saindo do elevador. */
  ride(delta: number) {
    const f = this.floor;
    const next = this.floors.find((x) => x.b === f.b && x.level === f.level + delta);
    if (!next) return void (this.live.textContent = delta > 0 ? 'Este é o último andar.' : 'Este é o térreo.');
    this.setFloor(next.key);
    const el = this.layout.elevator(next.y, this.layout.bOf(next.b)).in;
    Object.assign(this.player, { x: el.x, z: el.z + 0.2, dir: 'down' });
  }
  key(e: KeyboardEvent, down: boolean) {
    if (!this.playing || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement as HTMLElement;
    const typing = el?.matches?.('input, textarea, select') || el?.isContentEditable;
    const modal = !!document.querySelector('#modal-root')?.children.length;
    if (typing || modal) return void this.keys.clear();
    const k = e.key.toLowerCase();
    const MOVE = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'];
    if (MOVE.includes(k)) { e.preventDefault(); if (down) this.keys.add(k); else this.keys.delete(k); return; }
    if (!down || e.repeat) return;
    if (k === 'escape') { e.preventDefault(); this.togglePlay(false); this.onFloorChange?.(this.currentFloor, false, false, this.currentBuilding); return; }
    if (k === 'e' || k === 'q') {
      e.preventDefault();
      if (this.nearElevator()) return this.ride(k === 'e' ? 1 : -1);
      const near = k === 'e' && this.nearestAgent();
      if (near) {
        const w = near;
        w.dir = dirOf(this.player.x - w.pos.x, this.player.z - w.pos.z, w.dir);
        this.player.dir = dirOf(w.pos.x - this.player.x, w.pos.z - this.player.z, this.player.dir);
        this.onSelectAgent?.(w.id);
      }
    }
  }

  resize() {
    const dpr = devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(this.host.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.floor(this.host.clientHeight * dpr));
    this.fit();
  }
  dispose() {
    cancelAnimationFrame(this.raf);
    removeEventListener('keydown', this.onKeyDown);
    removeEventListener('keyup', this.onKeyUp);
    removeEventListener('blur', this.onBlur);
    this.canvas.remove(); this.list.remove(); this.live.remove();
  }
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
