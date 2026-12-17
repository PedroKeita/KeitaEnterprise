// Validações e proteções puras do servidor (testadas em validacao.test.js).
import { API_IDS } from '../ai/apis.ts';

const BRAIN = new RegExp(`^(simulacao|(ollama|gemini|claude|copilot|agy|${API_IDS.join('|')}):[A-Za-z0-9._:\\-/]+)$`);

/** Cérebro: só 'simulacao' ou provedor:modelo com caracteres simples (o valor vai para a linha de comando). */
export function validModel(m) {
  const v = String(m ?? '').trim();
  if (v && !BRAIN.test(v)) throw new Error('Cérebro inválido');
  return v;
}
export const seconds = (v) => Math.min(600, Math.max(0, Math.round(Number(v) || 0)));
export function isValidName(v, what, max = 60) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Error(`Dê um nome ${what}`);
  if (s.length > max) throw new Error(`O nome ${what} pode ter no máximo ${max} caracteres`);
  return s;
}
export function isValidColor(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error('Escolha uma cor válida (formato #rrggbb)');
  return s.toLowerCase();
}
export const isValidText = (v, max = 8000) => (v == null ? '' : String(v)).slice(0, max);
/** Escapa um texto para usar dentro de uma RegExp (nomes como "C++ Bot"). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Só aceita chamadas da própria tela do app: Host local e, nas que mudam algo, Origin/Referer locais
 * mais o cabeçalho X-Keita (um site externo não consegue mandar esse cabeçalho sem ser barrado pelo navegador).
 */
export function localGuard(port) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const local = (url) => { try { return hosts.has(new URL(url).host.toLowerCase()); } catch { return false; } };
  return (req, res, next) => {
    if (!hosts.has(String(req.headers.host ?? '').toLowerCase())) return res.status(403).json({ error: 'Acesso recusado: endereço não é local' });
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const { origin, referer } = req.headers;
    if (origin !== undefined ? !local(origin) : referer !== undefined && !local(referer)) return res.status(403).json({ error: 'Acesso recusado: pedido vindo de outro site' });
    if (req.headers['x-keita'] !== '1') return res.status(403).json({ error: 'Acesso recusado: pedido fora do app' });
    next();
  };
}

const DAY_MS = 86400000;
export const DAYS_TO_BECOME_DEADLINE = 2;

/** Prazo do formulário: "2026-12-20" (sem hora = fim do dia, no horário local) ou data com hora. NaN se vazio ou inválido. */
export function readDeadline(deadline: unknown): number {
  if (typeof deadline !== 'string' || !deadline) return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(deadline) ? `${deadline}T23:59` : deadline);
}

/** Prazo de 2 dias ou mais sem urgência marcada: a tarefa vai para a IA local (sem custo). */
export function modeWithDeadline(taskMode: string, when: number, now = Date.now()): string {
  return taskMode === 'normal' && Number.isFinite(when) && when - now >= DAYS_TO_BECOME_DEADLINE * DAY_MS ? 'prazo' : taskMode;
}
