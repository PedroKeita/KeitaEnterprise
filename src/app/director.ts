// The "director": decides where each agent sits, where it walks and what it is doing (visible state).
// It draws nothing: the scenes (3D, 2D, Panel) receive the plans and animate them their own way.
import { Layout, cellKey, vec, type Point, type Vec3 } from './layout.ts';

/** One step of the movement plan. "walkHome" is resolved on the spot (route from the current position to the chair). */
export type Step =
  | { walk: Vec3[]; home?: boolean }
  | { walkHome: true }
  | { wait: number }
  | { face: Point }
  | { say: string; secs: number; who: 'self' | 'target' };

export interface Seat { id: string; cellKey: string; index: number; home: Vec3; color: string }
export type Visible = 'livre' | 'trabalhando' | 'pensando' | 'falando' | 'aguardando' | 'reuniao';

const RANK_ORDER = { diretora: 0, chefe: 1, braco: 2, agente: 3 };

/** Each agent's chair: in its room (or the department's management room), in hierarchy order. */
export function assignSeats(state, layout: Layout): Seat[] {
  const agents = [...state.agents].sort((a, b) => (RANK_ORDER[a.rank] ?? 3) - (RANK_ORDER[b.rank] ?? 3));
  const count = new Map<string, number>();
  const seats: Seat[] = [];
  for (const a of agents) {
    const cell = layout.cells.get(cellKey(a, state));
    if (!cell) continue;
    const k = count.get(cell.key) ?? 0;
    count.set(cell.key, k + 1);
    seats.push({ id: a.id, cellKey: cell.key, index: k, home: layout.seatPos(cell, k), color: cell.color });
  }
  return seats;
}

/** Path from the current position to the chair (empty if already there). */
export function goHome(layout: Layout, pos: Point, home: Point): Step[] {
  return vec(pos.x, pos.y, pos.z).distanceTo(home) > 0.05 ? [{ walk: layout.route(pos, home) }] : [];
}

/** All-hands meeting: each participant (already in order of importance) goes to a spot, leaving in waves. */
export function planMeeting(layout: Layout, ids: string[], positionOf: (id: string) => Point | null) {
  const spots = layout.meetingSpots(ids.length);
  return ids.flatMap((id, k) => {
    const pos = positionOf(id);
    if (!pos || !spots[k]) return [];
    const steps: Step[] = [{ wait: (k % 6) * 0.5 }, { walk: layout.route(pos, spots[k]) }];
    return [{ id, spot: spots[k], steps }];
  });
}

/** End of the meeting: everyone goes back to their desk, with a small random delay. */
export function planMeetingEnd(rand = Math.random): Step[] {
  return [{ wait: rand() * 1.5 }, { walkHome: true }];
}

/** An agent goes to another's desk, talks, hears the answer and comes back. */
export function planVisit(layout: Layout, from: Point, targetHome: Point, text: string): Step[] {
  const spot = vec(targetHome.x, targetHome.y, targetHome.z).add(vec(0.9, 0, 0.3));
  return [
    { walk: layout.route(from, spot) },
    { face: targetHome },
    { say: text, secs: 4, who: 'self' },
    { wait: 2.5 },
    { say: 'Pode deixar! 👍', secs: 3, who: 'target' },
    { wait: 1.5 },
    { walkHome: true },
  ];
}

/** Idle: sometimes goes for coffee in the building's kitchen and comes back. Returns null if it stays at the desk. */
export function planCoffee(layout: Layout, pos: Point, home: Point, rand = Math.random): Step[] | null {
  const spots = layout.pantrySpots[layout.buildingOf(home)?.id ?? '_'];
  if (!(rand() < 0.45) || !spots?.length) return null;
  const spot = spots[Math.floor(rand() * spots.length)];
  return [{ walk: layout.route(pos, spot) }, { wait: 6 + rand() * 8 }, { walkHome: true }];
}

/** State the scene shows (with text, not only color). */
export function visibleState(a: { status?: string; meeting?: unknown; thinking?: boolean; speaking?: boolean }): Visible {
  if (a.meeting) return 'reuniao';
  if (a.speaking) return 'falando';
  if (a.thinking || a.status === 'pensando') return 'pensando';
  if (a.status === 'trabalhando') return 'trabalhando';
  if (a.status === 'aguardando') return 'aguardando';
  return 'livre';
}
