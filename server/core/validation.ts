// Pure server validations and guards (tested in validation.test.ts).
import { API_IDS } from '../ai/apis.ts';

const BRAIN = new RegExp(`^(simulacao|(ollama|gemini|claude|copilot|agy|${API_IDS.join('|')}):[A-Za-z0-9._:\\-/]+)$`);

/** Brain: only 'simulacao' or provider:model with plain characters (the value goes onto the command line). */
export function validModel(m) {
  const v = String(m ?? '').trim();
  if (v && !BRAIN.test(v)) throw new Error('Invalid brain');
  return v;
}
export const seconds = (v) => Math.min(600, Math.max(0, Math.round(Number(v) || 0)));
export function isValidName(v, what, max = 60) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Error(`Give ${what} a name`);
  if (s.length > max) throw new Error(`The name of ${what} can be at most ${max} characters`);
  return s;
}
export function isValidColor(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error('Pick a valid color (#rrggbb format)');
  return s.toLowerCase();
}
export const isValidText = (v, max = 8000) => (v == null ? '' : String(v)).slice(0, max);
/** Escapes text for use inside a RegExp (names like "C++ Bot"). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Only accepts calls from the app's own screen: local Host and, on calls that change something, local Origin/Referer
 * plus the X-Keita header (an external site can't send that header without the browser blocking it).
 */
export function localGuard(port) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const local = (url) => { try { return hosts.has(new URL(url).host.toLowerCase()); } catch { return false; } };
  return (req, res, next) => {
    if (!hosts.has(String(req.headers.host ?? '').toLowerCase())) return res.status(403).json({ error: 'Access denied: the address is not local' });
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const { origin, referer } = req.headers;
    if (origin !== undefined ? !local(origin) : referer !== undefined && !local(referer)) return res.status(403).json({ error: 'Access denied: request from another site' });
    if (req.headers['x-keita'] !== '1') return res.status(403).json({ error: 'Access denied: request from outside the app' });
    next();
  };
}

const DAY_MS = 86400000;
export const DAYS_TO_BECOME_DEADLINE = 2;

/** Form deadline: "2026-12-20" (no time = end of day, local time) or a date with a time. NaN if empty or invalid. */
export function readDeadline(deadline: unknown): number {
  if (typeof deadline !== 'string' || !deadline) return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(deadline) ? `${deadline}T23:59` : deadline);
}

/** A deadline of 2+ days with no urgency set: the task goes to the local AI (free). */
export function modeWithDeadline(taskMode: string, when: number, now = Date.now()): string {
  return taskMode === 'normal' && Number.isFinite(when) && when - now >= DAYS_TO_BECOME_DEADLINE * DAY_MS ? 'prazo' : taskMode;
}
