// Saúde e cota dos cérebros: bloqueio por limite, uso medido (tela de Cotas) e escolha da alternativa.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept, DATA_DIR } from '../core/store.ts';
import { forecastEnd } from './forecast.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { GEMINI_KEY, GEMINI_DEFAULT, CLI, providers } from './common.ts';

// ---------- saúde dos cérebros (cota) ----------
// Quando um provedor avisa que a cota acabou, ele fica bloqueado até a hora de volta (ou 1 h se não disser).
// Nenhuma tarefa gasta tentativas nele enquanto estiver bloqueado, e a tela mostra o estado.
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
  console.log(`[ia] ${provider} sem cota até ${new Date(until).toLocaleString('pt-BR')}`);
}
export function markOk(provider) {
  const s = health[provider] ?? {};
  health[provider] = { ...s, bloqueadoAte: 0, ultimoOk: Date.now(), chamadas: (s.chamadas ?? 0) + 1 };
}
// ---------- uso e cotas (tela de Cotas) ----------
// Cada pedido feito a um cérebro fica registrado (hora e tokens, quando a CLI informa) em data/uso-cerebros.json.
// O Claude Code informa a porcentagem real do limite (janela de 5 h e semanal) nos eventos do modo stream-json.
export const USAGE_FILE = path.join(DATA_DIR, 'uso-cerebros.json');
export let usageInfo: BrainUsage = { pedidos: [], limites: {}, amostras: {} };
try { usageInfo = { ...usageInfo, ...JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) }; } catch { /* primeira vez */ }
for (const [p, s] of Object.entries(usageInfo.bloqueios ?? {})) if (s > Date.now()) health[p] = { ...(health[p] ?? {}), bloqueadoAte: s, ultimoErro: 'sem cota (antes de reiniciar)' };
export let saveUsageTimer = null;
export function saveUsage() {
  clearTimeout(saveUsageTimer);
  saveUsageTimer = setTimeout(() => {
    const limit = Date.now() - 31 * 86400000;
    usageInfo.pedidos = usageInfo.pedidos.filter((x) => x.t > limit).slice(-8000);
    usageInfo.bloqueios = Object.fromEntries(Object.entries(health).filter(([, s]) => s.bloqueadoAte > Date.now()).map(([p, s]) => [p, s.bloqueadoAte]));
    try { fs.mkdirSync(path.dirname(USAGE_FILE), { recursive: true }); fs.writeFileSync(USAGE_FILE + '.tmp', JSON.stringify(usageInfo)); fs.renameSync(USAGE_FILE + '.tmp', USAGE_FILE); } catch (e) { console.log('[ia] não salvei o uso:', e.message); }
  }, 1500);
}
export function recordUsage(provider, tokens = 0) {
  usageInfo.pedidos.push({ p: provider, t: Date.now(), k: Math.round(Number(tokens) || 0) });
  saveUsage();
}
/** Guarda o que o provedor disse sobre o limite (porcentagem usada e quando volta). */
export const toMs = (v) => (v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) || null);
export function recordLimit(provider, ev) {
  const info0 = ev.rate_limit_info ?? ev.rateLimitInfo ?? ev.rate_limits ?? ev;
  // o Claude Code manda as janelas em unifiedWindows: { five_hour: { utilization: 0.33, resetsAt }, seven_day: {...} }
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
/** Para descobrir o formato de cada CLI: guarda um exemplo de cada tipo de evento. */
export function sample(provider, ev) {
  const k = `${provider}:${ev.type ?? ev.event ?? '?'}`;
  if (!usageInfo.amostras[k]) { usageInfo.amostras[k] = JSON.stringify(ev).slice(0, 600); saveUsage(); }
}
export const WINDOWS = { claude: [['five_hour', '5 horas', 5 * 3600000], ['seven_day', 'Semana', 7 * 86400000]], agy: [['semana', 'Semana', 7 * 86400000]], copilot: [['mes', 'Mês (plano, zera dia 1º)', 30 * 86400000]] };
/** Dados da tela de Cotas. Porcentagem real quando o provedor informa; senão, o uso medido pelo app contra o orçamento definido por você. */
/** Uso de cada janela (5 h, semana, mês) de um provedor, sem considerar bloqueio por erro de cota. */
function measureWindows(id) {
  const budget = state.settings?.orcamentos ?? {};
  return (WINDOWS[id] ?? []).map(([typeName, displayName, dur]) => {
      // Copilot (plano): a franquia de créditos zera no dia 1º de cada mês, 00:00 UTC
      const now = new Date(), monthUtc = id === 'copilot' ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) : null;
      const since = monthUtc ?? Date.now() - dur;
      const monthRollover = monthUtc ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) : null;
      const requests = usageInfo.pedidos.filter((x) => x.p === id && x.t > since);
      const real = usageInfo.limites[id]?.[typeName];
      const realValid = real && real.pct != null && (!real.volta || real.volta > Date.now());
      const maxAllowed = Number(budget[`${id}:${typeName}`]) || null;
      let pct = null, source = 'sem dado';
      if (realValid) { pct = real.pct; source = 'informado pelo provedor'; }
      else if (maxAllowed) { pct = Math.round((requests.length / maxAllowed) * 100); source = `estimado: ${requests.length} de ${maxAllowed} pedidos`; }
      // quando a janela libera de novo: o provedor diz; senão, a virada do mês ou o pedido mais antigo saindo da janela
      const oldest = requests.reduce((m, x) => Math.min(m, x.t), Infinity);
      const returnsAt = realValid && real.volta ? real.volta : monthRollover ?? (Number.isFinite(oldest) ? oldest + dur : null);
      // a janela começou: Claude informa quando renova (início = renovação - duração); orçamento conta do 1º pedido
      const startAt = realValid && real.volta ? real.volta - dur : monthUtc ?? (Number.isFinite(oldest) ? oldest : Date.now());
      const endsAt = forecastEnd({ pct, inicio: startAt, volta: returnsAt });
      return { tipo: typeName, nome: displayName, dur, acabaEm: endsAt, pct: pct == null ? null : Math.min(100, pct), fonte: source, pedidos: requests.length, tokens: requests.reduce((s, x) => s + x.k, 0),
        volta: returnsAt, limite: maxAllowed, desde: since, atualizado: realValid ? real.em ?? null : null };
  });
}

/** Esgotou pelo uso (porcentagem informada ou orçamento definido por você)? Devolve até quando, ou null. */
export function exhaustedUntil(id): number | null {
  const fullWindow = measureWindows(id).find((j) => j.pct != null && j.pct >= 100);
  return fullWindow ? fullWindow.volta ?? Date.now() + 3600000 : null;
}

/** Dados da tela de Cotas. Porcentagem real quando o provedor informa; senão, o uso medido pelo app contra o orçamento definido por você. */
export function quotas() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const blocked = outOfQuota(id) ? Math.max(health[id]?.bloqueadoAte ?? 0, exhaustedUntil(id) ?? 0) : null;
    const windowList = measureWindows(id).map(({ dur, desde: sinceMs, ...j }) => (blocked ? { ...j, pct: 100, fonte: 'cota esgotada', volta: blocked } : j));
    return { id, nome: NAMES[id], instalado: !!providers[id].available, estado: !providers[id].available ? 'desligado' : blocked ? 'sem_cota' : 'ok', janelas: windowList };
  });
}
export function usageSamples() { return { limites: usageInfo.limites, amostras: usageInfo.amostras }; }

/** Sem cota: bloqueado por erro de limite (salvo entre reinícios) ou com o uso da janela em 100%. */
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
/** Próximo cérebro com cota, na ordem: Claude, Antigravity, Gemini (API), Copilot, local. */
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
    .map((p) => `${NAMES[p]} volta ${new Date(health[p].bloqueadoAte).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`);
  return `Sem cota em nenhum cérebro disponível agora${parts.length ? ` (${parts.join('; ')})` : ''}. A tarefa parou sem gastar mais.`;
}
/** Estado para o indicador da tela. */
export function brainStatus() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const s = health[id] ?? {};
    const installed = !!providers[id].available;
    const blockedUntil = outOfQuota(id);
    return { id, nome: NAMES[id], instalado: installed, versao: providers[id].version || '', estado: !installed ? 'desligado' : blockedUntil ? 'sem_cota' : 'ok',
      volta: blockedUntil ? Math.max(s.bloqueadoAte ?? 0, exhaustedUntil(id) ?? 0) : null, ultimoErro: s.ultimoErro || '', ultimoOk: s.ultimoOk || null, chamadas: s.chamadas || 0 };
  });
}
