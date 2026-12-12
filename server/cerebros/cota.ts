// Saúde e cota dos cérebros: bloqueio por limite, uso medido (tela de Cotas) e escolha da alternativa.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../store.ts';
import { previsaoDeFim } from './previsao.ts';
import type { RespostaJson, Saida, SaudeProvedor, UsoCerebros } from '../tipos.ts';
import { GEMINI_KEY, GEMINI_DEFAULT, CLI, providers } from './comum.ts';

// ---------- saúde dos cérebros (cota) ----------
// Quando um provedor avisa que a cota acabou, ele fica bloqueado até a hora de volta (ou 1 h se não disser).
// Nenhuma tarefa gasta tentativas nele enquanto estiver bloqueado, e a tela mostra o estado.
export const saude: Record<string, SaudeProvedor> = {};
export function horaDeVolta(msg) {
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
export function marcarLimite(provider, msg) {
  const ate = horaDeVolta(msg) ?? Date.now() + 60 * 60000;
  saude[provider] = { ...(saude[provider] ?? {}), bloqueadoAte: ate, ultimoErro: String(msg).slice(0, 200) };
  salvarUso();
  console.log(`[ia] ${provider} sem cota até ${new Date(ate).toLocaleString('pt-BR')}`);
}
export function marcarOk(provider) {
  const s = saude[provider] ?? {};
  saude[provider] = { ...s, bloqueadoAte: 0, ultimoOk: Date.now(), chamadas: (s.chamadas ?? 0) + 1 };
}
// ---------- uso e cotas (tela de Cotas) ----------
// Cada pedido feito a um cérebro fica registrado (hora e tokens, quando a CLI informa) em data/uso-cerebros.json.
// O Claude Code informa a porcentagem real do limite (janela de 5 h e semanal) nos eventos do modo stream-json.
export const USO_ARQ = path.resolve('data', 'uso-cerebros.json');
export let uso: UsoCerebros = { pedidos: [], limites: {}, amostras: {} };
try { uso = { ...uso, ...JSON.parse(fs.readFileSync(USO_ARQ, 'utf8')) }; } catch { /* primeira vez */ }
for (const [p, s] of Object.entries(uso.bloqueios ?? {})) if (s > Date.now()) saude[p] = { ...(saude[p] ?? {}), bloqueadoAte: s, ultimoErro: 'sem cota (antes de reiniciar)' };
export let salvarUsoTimer = null;
export function salvarUso() {
  clearTimeout(salvarUsoTimer);
  salvarUsoTimer = setTimeout(() => {
    const limite = Date.now() - 31 * 86400000;
    uso.pedidos = uso.pedidos.filter((x) => x.t > limite).slice(-8000);
    uso.bloqueios = Object.fromEntries(Object.entries(saude).filter(([, s]) => s.bloqueadoAte > Date.now()).map(([p, s]) => [p, s.bloqueadoAte]));
    try { fs.mkdirSync(path.dirname(USO_ARQ), { recursive: true }); fs.writeFileSync(USO_ARQ + '.tmp', JSON.stringify(uso)); fs.renameSync(USO_ARQ + '.tmp', USO_ARQ); } catch (e) { console.log('[ia] não salvei o uso:', e.message); }
  }, 1500);
}
export function registrarUso(provider, tokens = 0) {
  uso.pedidos.push({ p: provider, t: Date.now(), k: Math.round(Number(tokens) || 0) });
  salvarUso();
}
/** Guarda o que o provedor disse sobre o limite (porcentagem usada e quando volta). */
export const emMs = (v) => (v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) || null);
export function registrarLimite(provider, ev) {
  const info0 = ev.rate_limit_info ?? ev.rateLimitInfo ?? ev.rate_limits ?? ev;
  // o Claude Code manda as janelas em unifiedWindows: { five_hour: { utilization: 0.33, resetsAt }, seven_day: {...} }
  const info = info0?.unifiedWindows ?? info0;
  const lista = Array.isArray(info) ? info : info && typeof info === 'object' && !('utilization' in info) && !('used_percentage' in info) && !('status' in info) ? Object.entries(info).map(([k, v]) => ({ rateLimitType: k, ...(v as object) })) : [info];
  for (const i of lista) {
    if (!i || typeof i !== 'object') continue;
    const tipo = i.rateLimitType ?? i.type ?? i.window ?? 'geral';
    let pct = i.used_percentage ?? i.usedPercentage ?? i.utilization ?? null;
    if (pct != null && i.utilization != null && i.utilization <= 1) pct *= 100;
    uso.limites[provider] ??= {};
    uso.limites[provider][tipo] = { pct: pct == null ? null : Math.round(pct), volta: emMs(i.resets_at ?? i.resetsAt ?? i.reset_at), status: i.status ?? null, em: Date.now() };
  }
  uso.amostras[provider + ':limite'] = JSON.stringify(ev).slice(0, 600);
  salvarUso();
}
/** Para descobrir o formato de cada CLI: guarda um exemplo de cada tipo de evento. */
export function amostra(provider, ev) {
  const k = `${provider}:${ev.type ?? ev.event ?? '?'}`;
  if (!uso.amostras[k]) { uso.amostras[k] = JSON.stringify(ev).slice(0, 600); salvarUso(); }
}
export const JANELAS = { claude: [['five_hour', '5 horas', 5 * 3600000], ['seven_day', 'Semana', 7 * 86400000]], agy: [['semana', 'Semana', 7 * 86400000]], copilot: [['mes', 'Mês (plano, zera dia 1º)', 30 * 86400000]] };
/** Dados da tela de Cotas. Porcentagem real quando o provedor informa; senão, o uso medido pelo app contra o orçamento definido por você. */
/** Uso de cada janela (5 h, semana, mês) de um provedor, sem considerar bloqueio por erro de cota. */
function medirJanelas(id) {
  const orc = state.settings?.orcamentos ?? {};
  return (JANELAS[id] ?? []).map(([tipo, nome, dur]) => {
      // Copilot (plano): a franquia de créditos zera no dia 1º de cada mês, 00:00 UTC
      const agora = new Date(), mesUTC = id === 'copilot' ? Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1) : null;
      const desde = mesUTC ?? Date.now() - dur;
      const viraMes = mesUTC ? Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() + 1, 1) : null;
      const pedidos = uso.pedidos.filter((x) => x.p === id && x.t > desde);
      const real = uso.limites[id]?.[tipo];
      const realValido = real && real.pct != null && (!real.volta || real.volta > Date.now());
      const limite = Number(orc[`${id}:${tipo}`]) || null;
      let pct = null, fonte = 'sem dado';
      if (realValido) { pct = real.pct; fonte = 'informado pelo provedor'; }
      else if (limite) { pct = Math.round((pedidos.length / limite) * 100); fonte = `estimado: ${pedidos.length} de ${limite} pedidos`; }
      // quando a janela libera de novo: o provedor diz; senão, a virada do mês ou o pedido mais antigo saindo da janela
      const maisAntigo = pedidos.reduce((m, x) => Math.min(m, x.t), Infinity);
      const volta = realValido && real.volta ? real.volta : viraMes ?? (Number.isFinite(maisAntigo) ? maisAntigo + dur : null);
      // a janela começou: Claude informa quando renova (início = renovação - duração); orçamento conta do 1º pedido
      const inicio = realValido && real.volta ? real.volta - dur : mesUTC ?? (Number.isFinite(maisAntigo) ? maisAntigo : Date.now());
      const acabaEm = previsaoDeFim({ pct, inicio, volta });
      return { tipo, nome, dur, acabaEm, pct: pct == null ? null : Math.min(100, pct), fonte, pedidos: pedidos.length, tokens: pedidos.reduce((s, x) => s + x.k, 0),
        volta, limite, desde, atualizado: realValido ? real.em ?? null : null };
  });
}

/** Esgotou pelo uso (porcentagem informada ou orçamento definido por você)? Devolve até quando, ou null. */
export function esgotadoAte(id): number | null {
  const cheia = medirJanelas(id).find((j) => j.pct != null && j.pct >= 100);
  return cheia ? cheia.volta ?? Date.now() + 3600000 : null;
}

/** Dados da tela de Cotas. Porcentagem real quando o provedor informa; senão, o uso medido pelo app contra o orçamento definido por você. */
export function cotas() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const bloq = semCota(id) ? Math.max(saude[id]?.bloqueadoAte ?? 0, esgotadoAte(id) ?? 0) : null;
    const janelas = medirJanelas(id).map(({ dur, desde, ...j }) => (bloq ? { ...j, pct: 100, fonte: 'cota esgotada', volta: bloq } : j));
    return { id, nome: NOMES[id], instalado: !!providers[id].available, estado: !providers[id].available ? 'desligado' : bloq ? 'sem_cota' : 'ok', janelas };
  });
}
export function amostrasUso() { return { limites: uso.limites, amostras: uso.amostras }; }

/** Sem cota: bloqueado por erro de limite (salvo entre reinícios) ou com o uso da janela em 100%. */
export function semCota(provider) {
  if ((saude[provider]?.bloqueadoAte ?? 0) > Date.now()) return true;
  return ['claude', 'copilot', 'agy'].includes(provider) && (esgotadoAte(provider) ?? 0) > Date.now();
}
export const NOMES = { claude: 'Claude', copilot: 'Copilot', agy: 'Antigravity', gemini: 'Gemini (API)', ollama: 'Local' };
export function disponivel(p) {
  if (semCota(p)) return false;
  if (p === 'claude') return providers.claude.available;
  if (p === 'copilot' || p === 'agy') return providers[p].available;
  if (p === 'gemini') return !!GEMINI_KEY;
  if (p === 'ollama') return providers.ollama.models.length > 0;
  return false;
}
/** Próximo cérebro com cota, na ordem: Claude, Antigravity, Gemini (API), Copilot, local. */
export function alternativa(tentados, soGratis = false) {
  for (const p of soGratis ? ['ollama', 'gemini'] : ['claude', 'agy', 'gemini', 'copilot', 'ollama']) {
    if (tentados.includes(p) || !disponivel(p)) continue;
    if (p === 'claude') return 'claude:sonnet';
    if (p === 'agy') return `agy:${providers.agy.models.find((m) => /high/.test(m)) ?? 'default'}`;
    if (p === 'gemini') return `gemini:${GEMINI_DEFAULT}`;
    if (p === 'copilot') return 'copilot:default';
    return `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}`;
  }
  return null;
}
export function msgSemCota() {
  const partes = ['claude', 'copilot', 'agy'].filter(semCota)
    .map((p) => `${NOMES[p]} volta ${new Date(saude[p].bloqueadoAte).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`);
  return `Sem cota em nenhum cérebro disponível agora${partes.length ? ` (${partes.join('; ')})` : ''}. A tarefa parou sem gastar mais.`;
}
/** Estado para o indicador da tela. */
export function statusCerebros() {
  return ['claude', 'copilot', 'agy'].map((id) => {
    const s = saude[id] ?? {};
    const instalado = !!providers[id].available;
    const bloq = semCota(id);
    return { id, nome: NOMES[id], instalado, versao: providers[id].version || '', estado: !instalado ? 'desligado' : bloq ? 'sem_cota' : 'ok',
      volta: bloq ? Math.max(s.bloqueadoAte ?? 0, esgotadoAte(id) ?? 0) : null, ultimoErro: s.ultimoErro || '', ultimoOk: s.ultimoOk || null, chamadas: s.chamadas || 0 };
  });
}
