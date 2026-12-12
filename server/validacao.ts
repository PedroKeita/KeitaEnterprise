// Validações e proteções puras do servidor (testadas em validacao.test.js).

/** Cérebro: só 'simulacao' ou provedor:modelo com caracteres simples (o valor vai para a linha de comando). */
export function modeloValido(m) {
  const v = String(m ?? '').trim();
  if (v && !/^(simulacao|(ollama|gemini|claude|copilot|agy|openai|openrouter|groq|deepseek|mistral|lmstudio):[A-Za-z0-9._:\-/]+)$/.test(v)) throw new Error('Cérebro inválido');
  return v;
}
export const segundos = (v) => Math.min(600, Math.max(0, Math.round(Number(v) || 0)));
export function nomeValido(v, oque, max = 60) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Error(`Dê um nome ${oque}`);
  if (s.length > max) throw new Error(`O nome ${oque} pode ter no máximo ${max} caracteres`);
  return s;
}
export function corValida(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error('Escolha uma cor válida (formato #rrggbb)');
  return s.toLowerCase();
}
export const textoValido = (v, max = 8000) => (v == null ? '' : String(v)).slice(0, max);
/** Escapa um texto para usar dentro de uma RegExp (nomes como "C++ Bot"). */
export const escaparRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Só aceita chamadas da própria tela do app: Host local e, nas que mudam algo, Origin/Referer locais
 * mais o cabeçalho X-Keita (um site externo não consegue mandar esse cabeçalho sem ser barrado pelo navegador).
 */
export function guardaLocal(port) {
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

const DIA_MS = 86400000;
export const DIAS_PARA_VIRAR_PRAZO = 2;

/** Prazo do formulário: "2026-12-20" (sem hora = fim do dia, no horário local) ou data com hora. NaN se vazio ou inválido. */
export function lerPrazo(prazo: unknown): number {
  if (typeof prazo !== 'string' || !prazo) return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(prazo) ? `${prazo}T23:59` : prazo);
}

/** Prazo de 2 dias ou mais sem urgência marcada: a tarefa vai para a IA local (sem custo). */
export function modoComPrazo(modo: string, quando: number, agora = Date.now()): string {
  return modo === 'normal' && Number.isFinite(quando) && quando - agora >= DIAS_PARA_VIRAR_PRAZO * DIA_MS ? 'prazo' : modo;
}
