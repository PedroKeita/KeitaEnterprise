// Brain health and quota: blocking on limit, measured usage (Quotas screen) and choosing the alternative.
import { AsyncLocalStorage } from 'node:async_hooks';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept, DATA_DIR } from '../core/store.ts';
import { forecastEnd } from './forecast.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { GEMINI_KEY, GEMINI_DEFAULT, CLI, providers } from './common.ts';

// ---------- brain health (quota) ----------
// When a provider reports the quota ran out, it stays blocked until the return time (or 1 h if it does not say).
// No task wastes attempts on it while it is blocked, and the screen shows the state.
export const health: Record<string, ProviderHealth> = {};
export function returnTime(msg) {
  const t = String(msg);
  const rel = /resets?\s+in\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(t);
  if (rel && (rel[1] || rel[2])) return Date.now() + ((+rel[1] || 0) * 60 + (+rel[2] || 0)) * 60000;
  const ep = /\|(\d{10})\b/.exec(t);
  if (ep) return +ep[1] * 1000;
  const hr = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(t);
  if (hr) {
    let h = +hr[1] % 12 + (/pm/i.test(hr[3]) ? 12 : 0);
    const d = new Date(); d.setHours(h, +hr[2] || 0, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}
export function markLimit(provider, msg) {
  const until = returnTime(msg) ?? Date.now() + 60 * 60000;
  health[provider] = { ...(health[provider] ?? {}), bloqueadoAte: until, ultimoErro: String(msg).slice(0, 200) };
  saveUsage();
  console.log(`[ia] ${provider} out of quota until ${new Date(until).toLocaleString('en-US')}`);
}
export function markOk(provider) {
  const s = health[provider] ?? {};
  health[provider] = { ...s, bloqueadoAte: 0, ultimoOk: Date.now(), chamadas: (s.chamadas ?? 0) + 1 };
}
// ---------- usage and quotas (Quotas screen) ----------
// Every request made to a brain is recorded (time and tokens, when the CLI reports them) in data/uso-cerebros.json.
// Claude Code reports the real limit percentage (5 h and weekly windows) in the stream-json mode events.
export const USAGE_FILE = path.join(DATA_DIR, 'uso-cerebros.json');
export let usageInfo: BrainUsage = { pedidos: [], limites: {}, amostras: {} };
try { usageInfo = { ...usageInfo, ...JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) }; } catch { /* first time */ }
for (const [p, s] of Object.entries(usageInfo.bloqueios ?? {})) if (s > Date.now()) health[p] = { ...(health[p] ?? {}), bloqueadoAte: s, ultimoErro: 'out of quota (before restart)' };
export let saveUsageTimer = null;
export function saveUsage() {
  clearTimeout(saveUsageTimer);
  saveUsageTimer = setTimeout(() => {
    const limit = Date.now() - 31 * 86400000;
    usageInfo.pedidos = usageInfo.pedidos.filter((x) => x.t > limit).slice(-8000);
    usageInfo.bloqueios = Object.fromEntries(Object.entries(health).filter(([, s]) => s.bloqueadoAte > Date.now()).map(([p, s]) => [p, s.bloqueadoAte]));
    try { fs.mkdirSync(path.dirname(USAGE_FILE), { recursive: true }); fs.writeFileSync(USAGE_FILE + '.tmp', JSON.stringify(usageInfo)); fs.renameSync(USAGE_FILE + '.tmp', USAGE_FILE); } catch (e) { console.log('[ia] could not save usage:', e.message); }
  }, 1500);
}
/** The task whose AI calls are running now, so its cost can be summed (V2 / O7). */
export const usageScope = new AsyncLocalStorage<{ task: any }>();

/** Adds one AI call to a task's usage: calls and tokens per AI. Pure. */
export function addTaskUsage(uso: any, provider: string, tokens: number) {
  const u = uso ?? { chamadas: 0, tokens: 0, por: {} };
  const k = Math.max(0, Math.round(Number(tokens) || 0));
  u.chamadas += 1;
  u.tokens += k;
  const p = (u.por[provider] ??= { chamadas: 0, tokens: 0 });
  p.chamadas += 1;
  p.tokens += k;
  return u;
}

/** Only the task's usage (APIs and local AI, whose global usage is not tracked here). */
export function recordTaskUsage(provider: string, tokens = 0) {
  const task = usageScope.getStore()?.task;
  if (task) task.uso = addTaskUsage(task.uso, provider, tokens);
}

export function recordUsage(provider, tokens = 0) {
  usageInfo.pedidos.push({ p: provider, t: Date.now(), k: Math.round(Number(tokens) || 0) });
  saveUsage();
  const task = usageScope.getStore()?.task;
  if (task) task.uso = addTaskUsage(task.uso, provider, tokens);
}
/** Stores what the provider said about the limit (percentage used and when it comes back). */
export const toMs = (v) => (v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) || null);
export function recordLimit(provider, ev) {
  const info0 = ev.rate_limit_info ?? ev.rateLimitInfo ?? ev.rate_limits ?? ev;
  // Claude Code sends the windows in unifiedWindows: { five_hour: { utilization: 0.33, resetsAt }, seven_day: {...} }
  const info = info0?.unifiedWindows ?? info0;
  const entries = Array.isArray(info) ? info : info && typeof info === 'object' && !('utilization' in info) && !('used_percentage' in info) && !('status' in info) ? Object.entries(info).map(([k, v]) => ({ rateLimitType: k, ...(v as object) })) : [info];
  for (const i of entries) {
    if (!i || typeof i !== 'object') continue;
    const typeName = i.rateLimitType ?? i.type ?? i.window ?? 'geral';
    let pct = i.used_percentage ?? i.usedPercentage ?? i.utilization ?? null;
    if (pct != null && i.utilization != null && i.utilization <= 1) pct *= 100;
    usageInfo.limites[provider] ??= {};
    usageInfo.limites[provider][typeName] = { pct: pct == null ? null : Math.round(pct), volta: toMs(i.resets_at ?? i.resetsAt ?? i.reset_at), status: i.status ?? null, em: Date.now() };
  }
  usageInfo.amostras[provider + ':limite'] = JSON.stringify(ev).slice(0, 600);
  saveUsage();
}
/** To discover each CLI's format: stores one sample of each event type. */
export function sample(provider, ev) {
  const k = `${provider}:${ev.type ?? ev.event ?? '?'}`;
  if (!usageInfo.amostras[k]) { usageInfo.amostras[k] = JSON.stringify(ev).slice(0, 600); saveUsage(); }
}
export const WINDOWS = { claude: [['five_hour', '5 hours', 5 * 3600000], ['seven_day', 'Week', 7 * 86400000]], agy: [['semana', 'Week', 7 * 86400000]], copilot: [['mes', 'Month (plan, resets on the 1st)', 30 * 86400000]] };
/** Usage of each window (5 h, week, month) of a provider, ignoring blocks from quota errors. */
function measureWindows(id) {
  const budget = state.settings?.orcamentos ?? {};
  return (WINDOWS[id] ?? []).map(([typeName, displayName, dur]) => {
      // Copilot (plan): the credit allowance resets on the 1st of each month, 00:00 UTC
      const now = new Date(), monthUtc = id === 'copilot' ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) : null;
      const since = monthUtc ?? Date.now() - dur;
      const monthRollover = monthUtc ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) : null;
      const requests = usageInfo.pedidos.filter((x) => x.p === id && x.t > since);
      const real = usageInfo.limites[id]?.[typeName];
      const realValid = real && real.pct != null && (!real.volta || real.volta > Date.now());
      const maxAllowed = Number(budget[`${id}:${typeName}`]) || null;
      let pct = null, source = 'no data';
      if (realValid) { pct = real.pct; source = 'reported by the provider'; }
      else if (maxAllowed) { pct = Math.round((requests.length / maxAllowed) * 100); source = `estimated: ${requests.length} of ${maxAllowed} requests`; }
      // when the window frees up again: the provider says; otherwise, the month rollover or the oldest request leaving the window
      const oldest = requests.reduce((m, x) => Math.min(m, x.t), Infinity);
      const returnsAt = realValid && real.volta ? real.volta : monthRollover ?? (Number.isFinite(oldest) ? oldest + dur : null);
      // window start: Claude reports when it renews (start = renewal - duration); budget counts from the 1st request
      const startAt = realValid && real.volta ? real.volta - dur : monthUtc ?? (Number.isFinite(oldest) ? oldest : Date.now());
      const endsAt = forecastEnd({ pct, inicio: startAt, volta: returnsAt });
      return { tipo: typeName, nome: displayName, dur, acabaEm: endsAt, pct: pct == null ? null : Math.min(100, pct), fonte: source, pedidos: requests.length, tokens: requests.reduce((s, x) => s + x.k, 0),
        volta: returnsAt, limite: maxAllowed, desde: since, atualizado: realValid ? real.em ?? null : null };
  });
}

/** Exhausted by usage (reported percentage or your own budget)? Returns until when, or null. */
export function exhaustedUntil(id): number | null {
  const fullWindow = measureWindows(id).find((j) => j.pct != null && j.pct >= 100);
  return fullWindow ? fullWindow.volta ?? Date.now() + 3600000 : null;
}

/** Quotas screen data. Real percentage when the provider reports it; otherwise, app-measured usage against the budget you set. */
export function quotas() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const blocked = outOfQuota(id) ? Math.max(health[id]?.bloqueadoAte ?? 0, exhaustedUntil(id) ?? 0) : null;
    const windowList = measureWindows(id).map(({ dur, desde: sinceMs, ...j }) => (blocked ? { ...j, pct: 100, fonte: 'quota exhausted', volta: blocked } : j));
    return { id, nome: NAMES[id], instalado: !!providers[id].available, estado: !providers[id].available ? 'desligado' : blocked ? 'sem_cota' : 'ok', janelas: windowList };
  });
}
export function usageSamples() { return { limites: usageInfo.limites, amostras: usageInfo.amostras }; }

/** Out of quota: blocked by a limit error (kept across restarts) or with window usage at 100%. */
export function outOfQuota(provider) {
  if ((health[provider]?.bloqueadoAte ?? 0) > Date.now()) return true;
  return ['claude', 'copilot', 'agy'].includes(provider) && (exhaustedUntil(provider) ?? 0) > Date.now();
}
export const NAMES = { claude: 'Claude', copilot: 'Copilot', agy: 'Antigravity', gemini: 'Gemini (API)', ollama: 'Local' };
export function available(p) {
  if (outOfQuota(p)) return false;
  if (p === 'claude') return providers.claude.available;
  if (p === 'copilot' || p === 'agy') return providers[p].available;
  if (p === 'gemini') return !!GEMINI_KEY;
  if (p === 'ollama') return providers.ollama.models.length > 0;
  return false;
}
/** Next brain with quota, in order: Claude, Antigravity, Gemini (API), Copilot, local. */
export function alternative(tried, freeOnly = false) {
  for (const p of freeOnly ? ['ollama', 'gemini'] : ['claude', 'agy', 'gemini', 'copilot', 'ollama']) {
    if (tried.includes(p) || !available(p)) continue;
    if (p === 'claude') return 'claude:sonnet';
    if (p === 'agy') return `agy:${providers.agy.models.find((m) => /high/.test(m)) ?? 'default'}`;
    if (p === 'gemini') return `gemini:${GEMINI_DEFAULT}`;
    if (p === 'copilot') return 'copilot:default';
    return `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}`;
  }
  return null;
}
export function noQuotaMessage() {
  const parts = ['claude', 'copilot', 'agy'].filter(outOfQuota)
    .map((p) => `${NAMES[p]} back ${new Date(health[p].bloqueadoAte).toLocaleString('en-US', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`);
  return `No available brain has quota right now${parts.length ? ` (${parts.join('; ')})` : ''}. The task stopped without spending more.`;
}
/** State for the on-screen indicator. */
export function brainStatus() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const s = health[id] ?? {};
    const installed = !!providers[id].available;
    const blockedUntil = outOfQuota(id);
    return { id, nome: NAMES[id], instalado: installed, versao: providers[id].version || '', estado: !installed ? 'desligado' : blockedUntil ? 'sem_cota' : 'ok',
      volta: blockedUntil ? Math.max(s.bloqueadoAte ?? 0, exhaustedUntil(id) ?? 0) : null, ultimoErro: s.ultimoErro || '', ultimoOk: s.ultimoOk || null, chamadas: s.chamadas || 0 };
  });
}
