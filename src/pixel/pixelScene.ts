// Modo 2D (fatia 4.1): um andar visto de cima, desenhado em baixa resolução e ampliado sem suavizar (pixelado).
// Salas são retângulos e os agentes são bolinhas que seguem os planos do diretor, como no 3D.
import { FH, GAP, type Layout } from '../app/layout.ts';
import { planMeeting, planMeetingEnd, planVisit, visibleState } from '../app/director.ts';
import type { AgentPlan, SceneView } from '../app/views.ts';
import { makeWalker, stepWalker, toQueue, type Walker } from './walkers.ts';

const PX = 4; // pixels da imagem pequena por unidade do mundo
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
    this.small.width = Math.ceil(w * PX); this.small.height = Math.ceil(h * PX);
    const cw = this.canvas.width, ch = this.canvas.height;
    const scale = Math.max(1, Math.floor(Math.min(cw / this.small.width, ch / this.small.height)));
    this.view.scale = scale;
    this.view.ox = Math.floor((cw - this.small.width * scale) / 2);
    this.view.oy = Math.floor((ch - this.small.height * scale) / 2);
  }
  /** Mundo (x, z) para pixel da imagem pequena. */
  sx(x: number) { return Math.round((x - this.view.x0) * PX); }
  sy(z: number) { return Math.round((z - this.view.z0) * PX); }

  tick(dt: number, t: number) {
    if (!this.layout) return;
    for (const w of this.walkers.values()) {
      const agent = this.state?.agents.find((a) => a.id === w.id);
      stepWalker(w, dt, this.layout, agent?.status === 'livre' || !agent?.status);
    }
    if (t - this.listAt > 1) { this.listAt = t; this.renderList(); } // quem entrou ou saiu do andar
    this.draw(t);
  }

  draw(t: number) {
    const s = this.sctx, f = this.floor, L = this.layout;
    s.fillStyle = '#0b1020';
    s.fillRect(0, 0, this.small.width, this.small.height);
    if (!f || !L) return this.blit();
    const plan = L.floorPlans.find((p) => p.f.key === f.key);
    const b = L.bOf(f.b), P = L.P, C = L.C;
    // piso do corredor
    s.fillStyle = '#1e2638';
    s.fillRect(this.sx(b.ox), this.sy(b.oz), Math.round((3 * P - GAP) * PX), Math.round((b.rows * P - GAP) * PX));
    // núcleo com o elevador
    s.fillStyle = '#334155';
    s.fillRect(this.sx(b.ox + P), this.sy(b.oz + P), Math.round(C * PX), Math.round(C * PX));
    const el = L.elevator(f.y, b);
    s.fillStyle = '#94a3b8';
    s.fillRect(this.sx(el.in.x) - 6, this.sy(el.in.z) - 4, 12, 8);
    const room = (c, fill: string, edge: string) => {
      s.fillStyle = fill;
      s.fillRect(this.sx(c.x), this.sy(c.z), Math.round(C * PX), Math.round(C * PX));
      s.strokeStyle = edge;
      s.lineWidth = 2;
      s.strokeRect(this.sx(c.x) + 1, this.sy(c.z) + 1, Math.round(C * PX) - 2, Math.round(C * PX) - 2);
      const d = L.doorInfo(c); // vão da porta: do corredor até dentro da sala
      const x1 = Math.min(d.inner.x, d.outer.x), z1 = Math.min(d.inner.z, d.outer.z);
      const horiz = d.line[0] === 'v';
      s.fillStyle = '#1e2638';
      s.fillRect(this.sx(x1) - (horiz ? 0 : 5), this.sy(z1) - (horiz ? 5 : 0), horiz ? Math.round(Math.abs(d.inner.x - d.outer.x) * PX) : 10, horiz ? 10 : Math.round(Math.abs(d.inner.z - d.outer.z) * PX));
    };
    for (const e of plan?.empties ?? []) room(e, e.kind === 'reuniao' ? '#1e1b4b' : '#1c2a22', '#475569');
    for (const c of plan?.cells ?? []) room(c, shade(c.color ?? '#475569', 0.28), c.color ?? '#64748b');
    // mesas
    s.fillStyle = '#7c5a3a';
    for (const p of this.plans) {
      if (this.floorOf(p.seat.home)?.key !== f.key) continue;
      s.fillRect(this.sx(p.seat.home.x) - 6, this.sy(p.seat.home.z) - 9, 12, 5);
    }
    // agentes (bolinhas) com sombra e um balanço ao andar
    for (const w of this.walkers.values()) {
      if (this.floorOf(w.pos)?.key !== f.key) continue;
      const bob = w.moving && !this.reduceMotion ? Math.round(Math.sin(t * 12 + w.phase)) : 0;
      const x = this.sx(w.pos.x), y = this.sy(w.pos.z) + bob;
      s.fillStyle = 'rgba(0,0,0,.35)';
      s.fillRect(x - 3, this.sy(w.pos.z) + 3, 7, 2);
      pixelDisc(s, x, y, 4, w.color);
      if (this.selected === w.id) { s.strokeStyle = '#fff'; s.lineWidth = 1; s.strokeRect(x - 6.5, y - 6.5, 13, 13); }
      s.fillStyle = STATE_DOT[this.visible(w.id)];
      s.fillRect(x + 3, y - 6, 3, 3);
    }
    this.blit();
    this.drawText(plan, t);
  }

  blit() {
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
      const x = X(w.pos.x), y = Y(w.pos.z) - 10 * k;
      if (this.selected === w.id || text) {
        const name = this.state?.agents.find((a) => a.id === w.id)?.name ?? '';
        c.fillStyle = '#e2e8f0';
        c.fillText(name, x, Y(w.pos.z) + 12 * k + 10 * dpr);
      }
      if (!text) continue;
      const shown = text.length > 60 ? `${text.slice(0, 57)}…` : text;
      const tw = c.measureText(shown).width + 12 * dpr;
      c.fillStyle = '#f8fafc';
      c.fillRect(x - tw / 2, y - 18 * dpr, tw, 20 * dpr);
      c.fillStyle = '#0f172a';
      c.fillText(shown, x, y - 4 * dpr);
    }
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
    const x = px / PX + this.view.x0, z = py / PX + this.view.z0;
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
  resize() {
    const dpr = devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(this.host.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.floor(this.host.clientHeight * dpr));
    this.fit();
  }
  dispose() {
    cancelAnimationFrame(this.raf);
    this.canvas.remove(); this.list.remove(); this.live.remove();
  }
}

/** Círculo "de pixel" (sem anti-serrilhado). */
function pixelDisc(s: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  s.fillStyle = '#0f172a';
  for (let dy = -r - 1; dy <= r + 1; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, (r + 1) ** 2 - dy * dy)));
    s.fillRect(cx - w, cy + dy, w * 2 + 1, 1);
  }
  s.fillStyle = color;
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(r * r - dy * dy));
    s.fillRect(cx - w, cy + dy, w * 2 + 1, 1);
  }
}

/** Cor mais escura (mistura com o fundo). */
function shade(hex: string, k: number) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const mix = (v: number, bg: number) => Math.round(bg + (v - bg) * k);
  return `rgb(${mix(n >> 16 & 255, 11)},${mix(n >> 8 & 255, 16)},${mix(n & 255, 32)})`;
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
