// When a system notification is worth showing (V2 / O6, idea from Orca): not twice for the same thing within
// a few seconds, and not while you are already looking at the app (the bell shows it).
export const COOLDOWN_MS = 5000;
const MAX_KEYS = 50;

export function shouldNotify(recent: Map<string, number>, key: string, now: number, looking: boolean): boolean {
  if (looking) return false;
  const last = recent.get(key);
  if (last !== undefined && Math.abs(now - last) < COOLDOWN_MS) return false;
  recent.delete(key);
  recent.set(key, now);
  while (recent.size > MAX_KEYS) recent.delete(recent.keys().next().value);
  return true;
}

/** Window title with the number of things waiting, so the taskbar shows it while the app is in the background. */
export const attentionTitle = (base: string, waiting: number) => (waiting > 0 ? `(${waiting}) ${base}` : base);
