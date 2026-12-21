// Who walks in 2D: runs the steps the director plans (walk, wait, turn, talk).
// It draws nothing and doesn't use the DOM, so it can be tested in Node.
import { vec, type Layout, type Vec3 } from '../app/layout.ts';
import { planCoffee, type Step } from '../app/director.ts';

export const WALK_SPEED = 2.4; // world units per second (same as 3D)

type Queued = { walk: Vec3[] } | { walkHome: true } | { wait: number } | { face: Vec3 } | { fn: () => void };

export type Dir = 'up' | 'down' | 'left' | 'right';

/** Dominant direction of a move on the ground (x, z). */
export const dirOf = (dx: number, dz: number, prev: Dir): Dir =>
  Math.abs(dx) < 0.01 && Math.abs(dz) < 0.01 ? prev : Math.abs(dx) >= Math.abs(dz) ? (dx < 0 ? 'left' : 'right') : (dz < 0 ? 'up' : 'down');

export interface Walker {
  id: string;
  pos: Vec3;
  home: Vec3;
  color: string;
  queue: Queued[];
  dir: Dir; // where it faces (RPG sprites: 4 directions)
  moving: boolean;
  meeting: boolean;
  idle: number; // seconds until it thinks about getting coffee
  phase: number;
}

export function makeWalker(id: string, home: Vec3, color: string, rand = Math.random): Walker {
  return { id, pos: home.clone(), home: home.clone(), color, queue: [], dir: 'down', moving: false, meeting: false, idle: 20 + rand() * 40, phase: rand() * 6 };
}

/** The director's steps become a queue; "say" becomes a speech call. */
export function toQueue(steps: Step[], speak: (who: 'self' | 'target', text: string, secs: number) => void): Queued[] {
  return steps.map((st: any) => {
    if (st.walk) return { walk: st.walk.map((p) => vec(p.x, p.y, p.z)) };
    if (st.face) return { face: vec(st.face.x, st.face.y, st.face.z) };
    if (st.say !== undefined) return { fn: () => speak(st.who, st.say, st.secs) };
    return { ...st };
  });
}

/** Advances an agent by dt seconds. idle=true lets it go to the kitchen now and then. */
export function stepWalker(w: Walker, dt: number, layout: Layout, idle: boolean, rand = Math.random) {
  w.moving = false;
  let budget = dt;
  while (budget > 0 && w.queue.length) {
    const st: any = w.queue[0];
    if (st.walkHome) { w.queue[0] = { walk: layout.route(w.pos, w.home) }; continue; }
    if (st.walk) {
      const target = st.walk[0];
      if (!target) { w.queue.shift(); continue; }
      const dx = target.x - w.pos.x, dy = target.y - w.pos.y, dz = target.z - w.pos.z;
      const d = Math.hypot(dx, dy, dz);
      const go = WALK_SPEED * budget;
      w.dir = dirOf(dx, dz, w.dir);
      w.moving = true;
      if (d <= go) { w.pos = target.clone(); st.walk.shift(); budget -= d / WALK_SPEED; if (!st.walk.length) w.queue.shift(); }
      else { w.pos = vec(w.pos.x + dx / d * go, w.pos.y + dy / d * go, w.pos.z + dz / d * go); budget = 0; }
      continue;
    }
    if (st.wait !== undefined) {
      const left = st.wait - budget;
      if (left > 0) { w.queue[0] = { wait: left }; budget = 0; } else { budget = -left; w.queue.shift(); }
      continue;
    }
    if (st.face) { w.dir = dirOf(st.face.x - w.pos.x, st.face.z - w.pos.z, w.dir); w.queue.shift(); continue; }
    if (st.fn) { w.queue.shift(); st.fn(); continue; }
    w.queue.shift();
  }
  if (w.queue.length || !idle || w.meeting) return;
  w.idle -= dt;
  if (w.idle > 0) return;
  w.idle = 25 + rand() * 50;
  const plan = planCoffee(layout, w.pos, w.home, rand);
  if (plan) w.queue = toQueue(plan, () => {});
}
