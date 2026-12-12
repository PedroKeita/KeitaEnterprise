// Conexões das IAs pela tela do app: chave do Gemini (salva no .env), Ollama local (modelos e download)
// e terminal embutido para o login das assinaturas (Claude, Copilot, Antigravity).
// A chave nunca volta inteira para a tela e nunca vai para log.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { APIS, IDS_API, ehApi, estadoApis, atualizarApis, chaveDe, listarModelos } from './cerebros/apis.ts';
import { OLLAMA_URL, GEMINI_URL, GEMINI_KEY, definirChaveGemini, CLAUDE_CMD, CLI, providers } from './cerebros/comum.ts';

const ENV = path.resolve('.env');

/** "AIza…f3k2": só o começo e o fim. */
export function mascarar(chave: string): string {
  if (!chave) return '';
  return chave.length <= 10 ? '•'.repeat(chave.length) : `${chave.slice(0, 4)}…${chave.slice(-4)}`;
}

/** Formato básico da chave do Gemini (sem espaços nem quebras; caracteres de token). */
export function chaveValida(chave: unknown): chave is string {
  return typeof chave === 'string' && /^[A-Za-z0-9_\-.]{20,300}$/.test(chave);
}

/** Devolve o texto do .env com NOME=valor trocado (ou acrescentado); valor vazio remove a linha. */
export function comVariavel(texto: string, nome: string, valor: string): string {
  const linhas = texto.split(/\r?\n/).filter((l) => !new RegExp(`^\\s*${nome}\\s*=`).test(l));
  while (linhas.length && linhas[linhas.length - 1] === '') linhas.pop();
  if (valor) linhas.push(`${nome}=${valor}`);
  return linhas.join('\n') + '\n';
}

function gravarEnv(nome: string, valor: string) {
  const atual = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  fs.writeFileSync(ENV, comVariavel(atual, nome, valor));
}

/** Testa a chave listando os modelos (chamada mínima, sem gastar geração). */
async function testarChaveGemini(chave: string): Promise<number> {
  const r = await fetch(`${GEMINI_URL}/models`, { headers: { Authorization: `Bearer ${chave}` }, signal: AbortSignal.timeout(10000) });
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('O Google recusou essa chave');
  if (!r.ok) throw new Error(`O Google respondeu ${r.status}; tente de novo`);
  const j = await r.json();
  return (j.data ?? []).length;
}

export async function salvarChaveGemini(chave: unknown) {
  if (!chaveValida(chave)) throw new Error('Chave em formato inválido');
  const modelos = await testarChaveGemini(chave);
  gravarEnv('GEMINI_API_KEY', chave);
  definirChaveGemini(chave);
  return { ok: true, modelos, mascara: mascarar(chave) };
}

export function removerChaveGemini() {
  gravarEnv('GEMINI_API_KEY', '');
  definirChaveGemini('');
  return { ok: true };
}

// ---------- Outras IAs por API (OpenAI, OpenRouter, Groq…) ----------
function apiValida(id: unknown): string {
  if (typeof id !== 'string' || !ehApi(id) || !APIS[id].env) throw new Error('IA desconhecida');
  return id;
}

export async function salvarChaveApi(idBruto: unknown, chave: unknown) {
  const id = apiValida(idBruto);
  if (!chaveValida(chave)) throw new Error('Chave em formato inválido');
  const modelos = await listarModelos(id, chave);
  gravarEnv(APIS[id].env, chave);
  process.env[APIS[id].env] = chave;
  await atualizarApis();
  return { ok: true, modelos: modelos.length, mascara: mascarar(chave) };
}

export async function removerChaveApi(idBruto: unknown) {
  const id = apiValida(idBruto);
  gravarEnv(APIS[id].env, '');
  delete process.env[APIS[id].env];
  await atualizarApis();
  return { ok: true };
}

// ---------- Ollama ----------
const NOME_MODELO = /^[a-z0-9][a-z0-9._\-/]{0,80}(:[a-z0-9._\-]{1,40})?$/i;
type Download = { modelo: string; status: string; pct: number; erro?: string; fim?: boolean };
const downloads = new Map<string, Download>();

export function baixarModelo(modelo: unknown) {
  if (typeof modelo !== 'string' || !NOME_MODELO.test(modelo)) throw new Error('Nome de modelo inválido (ex.: qwen3:8b)');
  if (!providers.ollama.online) throw new Error('O Ollama não está rodando');
  const atual = downloads.get(modelo);
  if (atual && !atual.fim) return atual;
  const d: Download = { modelo, status: 'começando', pct: 0 };
  downloads.set(modelo, d);
  puxar(d).catch((e) => { d.erro = e.message; d.fim = true; });
  return d;
}

async function puxar(d: Download) {
  const r = await fetch(`${OLLAMA_URL}/api/pull`, { method: 'POST', body: JSON.stringify({ model: d.modelo, stream: true }) });
  if (!r.ok || !r.body) throw new Error(`Ollama respondeu ${r.status}`);
  const dec = new TextDecoder();
  let resto = '';
  for await (const pedaco of r.body as any) {
    resto += dec.decode(pedaco, { stream: true });
    const linhas = resto.split('\n');
    resto = linhas.pop() ?? '';
    for (const l of linhas) {
      if (!l.trim()) continue;
      const j = JSON.parse(l);
      if (j.error) throw new Error(j.error);
      d.status = j.status ?? d.status;
      if (j.total) d.pct = Math.round((100 * (j.completed ?? 0)) / j.total);
    }
  }
  d.status = 'pronto'; d.pct = 100; d.fim = true;
}

export const estadoDownloads = () => [...downloads.values()];

// ---------- Assinaturas: terminal embutido ----------
export const ASSINATURAS = {
  claude: { nome: 'Claude (assinatura)', cmd: CLAUDE_CMD, dica: 'Quando abrir, digite /login e siga o link no navegador.' },
  copilot: { nome: CLI.copilot.nome, cmd: CLI.copilot.cmd, dica: 'Quando abrir, digite /login e informe o código no site do GitHub.' },
  agy: { nome: CLI.agy.nome, cmd: CLI.agy.cmd, dica: 'Siga as instruções de login que aparecerem.' },
} as const;
export type Assinatura = keyof typeof ASSINATURAS;

type Sessao = { pty: any; saida: string; ouvintes: Set<(t: string) => void>; fim: boolean; provedor: Assinatura };
const sessoes = new Map<string, Sessao>();
const MAX_SAIDA = 200_000, MAX_SESSOES = 3;

export async function abrirTerminal(provedor: unknown, cols = 100, rows = 30) {
  if (typeof provedor !== 'string' || !Object.hasOwn(ASSINATURAS, provedor)) throw new Error('Provedor desconhecido');
  if ([...sessoes.values()].filter((s) => !s.fim).length >= MAX_SESSOES) throw new Error('Feche um terminal antes de abrir outro');
  const { spawn } = await import('@lydell/node-pty');
  const p = provedor as Assinatura;
  // só o programa da assinatura, nunca um shell livre
  const [arq, args] = process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', ASSINATURAS[p].cmd]]
    : [ASSINATURAS[p].cmd, []];
  const pty = spawn(arq, args, { name: 'xterm-256color', cols: limitar(cols, 20, 300), rows: limitar(rows, 5, 100), cwd: process.cwd(), env: process.env as any });
  const id = randomUUID();
  const s: Sessao = { pty, saida: '', ouvintes: new Set(), fim: false, provedor: p };
  pty.onData((t: string) => {
    s.saida = (s.saida + t).slice(-MAX_SAIDA);
    for (const f of s.ouvintes) f(t);
  });
  pty.onExit(() => {
    s.fim = true;
    for (const f of s.ouvintes) f('\r\n[o programa terminou; feche esta janela]\r\n');
    const c = providers[p] as any;
    c.available = false; c.checkedAt = 0; // revalida o login na próxima checagem
  });
  sessoes.set(id, s);
  return { id, dica: ASSINATURAS[p].dica };
}

const limitar = (n: unknown, a: number, b: number) => Math.max(a, Math.min(b, Math.floor(Number(n)) || a));
const sessao = (id: string) => {
  const s = sessoes.get(id);
  if (!s) throw new Error('Terminal não encontrado');
  return s;
};

export function escreverTerminal(id: string, dados: unknown) {
  if (typeof dados !== 'string' || dados.length > 4096) throw new Error('Entrada inválida');
  const s = sessao(id);
  if (!s.fim) s.pty.write(dados);
}

export function redimensionarTerminal(id: string, cols: unknown, rows: unknown) {
  const s = sessao(id);
  if (!s.fim) s.pty.resize(limitar(cols, 20, 300), limitar(rows, 5, 100));
}

export function fecharTerminal(id: string) {
  const s = sessoes.get(id);
  if (!s) return;
  if (!s.fim) { try { s.pty.kill(); } catch { /* já saiu */ } }
  sessoes.delete(id);
}

/** Assina a saída: devolve o que já saiu e chama f com o resto; retorna a função que cancela. */
export function ouvirTerminal(id: string, f: (t: string) => void) {
  const s = sessao(id);
  if (s.saida) f(s.saida);
  s.ouvintes.add(f);
  return () => s.ouvintes.delete(f);
}

export function estadoConexoes() {
  return {
    gemini: { configurada: !!GEMINI_KEY, mascara: mascarar(GEMINI_KEY), modelos: providers.gemini.models.length },
    apis: IDS_API.map((id) => ({
      id, nome: APIS[id].nome, site: APIS[id].site, local: !!APIS[id].local,
      configurada: APIS[id].local ? estadoApis[id].online : !!chaveDe(id), mascara: mascarar(chaveDe(id)),
      online: estadoApis[id].online, modelos: estadoApis[id].models.length, erro: estadoApis[id].erro ?? '',
    })),
    ollama: { online: providers.ollama.online, url: OLLAMA_URL, modelos: providers.ollama.models, downloads: estadoDownloads() },
    assinaturas: (Object.keys(ASSINATURAS) as Assinatura[]).map((id) => ({
      id, nome: ASSINATURAS[id].nome, disponivel: !!(providers[id] as any).available, versao: (providers[id] as any).version ?? '',
    })),
  };
}
