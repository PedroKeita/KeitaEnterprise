// Conexões das IAs pela tela do app: chave do Gemini (salva no .env), Ollama local (modelos e download)
// e terminal embutido para o login das assinaturas (Claude, Copilot, Antigravity).
// A chave nunca volta inteira para a tela e nunca vai para log.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ENV_FILE } from './paths.ts';
import { APIS, API_IDS, isApi, apiState, refreshApis, keyOf, listModels } from '../ai/apis.ts';
import { OLLAMA_URL, GEMINI_URL, GEMINI_KEY, setGeminiKey, CLAUDE_CMD, CLI, providers } from '../ai/common.ts';

const ENV = ENV_FILE;

/** "AIza…f3k2": só o começo e o fim. */
export function mask(apiKey: string): string {
  if (!apiKey) return '';
  return apiKey.length <= 10 ? '•'.repeat(apiKey.length) : `${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`;
}

/** Formato básico da chave do Gemini (sem espaços nem quebras; caracteres de token). */
export function isValidKey(keyName: unknown): keyName is string {
  return typeof keyName === 'string' && /^[A-Za-z0-9_\-.]{20,300}$/.test(keyName);
}

/** Devolve o texto do .env com NOME=valor trocado (ou acrescentado); valor vazio remove a linha. */
export function withEnvVar(textValue: string, displayName: string, value: string): string {
  const textLines = textValue.split(/\r?\n/).filter((l) => !new RegExp(`^\\s*${displayName}\\s*=`).test(l));
  while (textLines.length && textLines[textLines.length - 1] === '') textLines.pop();
  if (value) textLines.push(`${displayName}=${value}`);
  return textLines.join('\n') + '\n';
}

function writeEnv(nameText: string, rawValue: string) {
  const current = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  fs.writeFileSync(ENV, withEnvVar(current, nameText, rawValue));
}

/** Testa a chave listando os modelos (chamada mínima, sem gastar geração). */
async function testGeminiKey(keyName: string): Promise<number> {
  const r = await fetch(`${GEMINI_URL}/models`, { headers: { Authorization: `Bearer ${keyName}` }, signal: AbortSignal.timeout(10000) });
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('O Google recusou essa chave');
  if (!r.ok) throw new Error(`O Google respondeu ${r.status}; tente de novo`);
  const j = await r.json();
  return (j.data ?? []).length;
}

export async function saveGeminiKey(keyName: unknown) {
  if (!isValidKey(keyName)) throw new Error('Chave em formato inválido');
  const modelList = await testGeminiKey(keyName);
  writeEnv('GEMINI_API_KEY', keyName);
  setGeminiKey(keyName);
  return { ok: true, modelos: modelList, mascara: mask(keyName) };
}

export function removeGeminiKey() {
  writeEnv('GEMINI_API_KEY', '');
  setGeminiKey('');
  return { ok: true };
}

// ---------- Outras IAs por API (OpenAI, OpenRouter, Groq…) ----------
function validApi(id: unknown): string {
  if (typeof id !== 'string' || !isApi(id) || !APIS[id].env) throw new Error('IA desconhecida');
  return id;
}

export async function saveApiKey(rawId: unknown, keyName: unknown) {
  const id = validApi(rawId);
  if (!isValidKey(keyName)) throw new Error('Chave em formato inválido');
  const modelArr = await listModels(id, keyName);
  writeEnv(APIS[id].env, keyName);
  process.env[APIS[id].env] = keyName;
  await refreshApis();
  return { ok: true, modelos: modelArr.length, mascara: mask(keyName) };
}

export async function removeApiKey(idRaw: unknown) {
  const id = validApi(idRaw);
  writeEnv(APIS[id].env, '');
  delete process.env[APIS[id].env];
  await refreshApis();
  return { ok: true };
}

// ---------- Ollama ----------
const MODEL_NAME_RE = /^[a-z0-9][a-z0-9._\-/]{0,80}(:[a-z0-9._\-]{1,40})?$/i;
type Download = { modelo: string; status: string; pct: number; erro?: string; fim?: boolean };
const downloads = new Map<string, Download>();

export function downloadModel(modelId: unknown) {
  if (typeof modelId !== 'string' || !MODEL_NAME_RE.test(modelId)) throw new Error('Nome de modelo inválido (ex.: qwen3:8b)');
  if (!providers.ollama.online) throw new Error('O Ollama não está rodando');
  const currentOne = downloads.get(modelId);
  if (currentOne && !currentOne.fim) return currentOne;
  const d: Download = { modelo: modelId, status: 'começando', pct: 0 };
  downloads.set(modelId, d);
  pull(d).catch((e) => { d.erro = e.message; d.fim = true; });
  return d;
}

async function pull(d: Download) {
  const r = await fetch(`${OLLAMA_URL}/api/pull`, { method: 'POST', body: JSON.stringify({ model: d.modelo, stream: true }) });
  if (!r.ok || !r.body) throw new Error(`Ollama respondeu ${r.status}`);
  const dec = new TextDecoder();
  let rest = '';
  for await (const chunk of r.body as any) {
    rest += dec.decode(chunk, { stream: true });
    const lineArr = rest.split('\n');
    rest = lineArr.pop() ?? '';
    for (const l of lineArr) {
      if (!l.trim()) continue;
      const j = JSON.parse(l);
      if (j.error) throw new Error(j.error);
      d.status = j.status ?? d.status;
      if (j.total) d.pct = Math.round((100 * (j.completed ?? 0)) / j.total);
    }
  }
  d.status = 'pronto'; d.pct = 100; d.fim = true;
}

export const downloadsState = () => [...downloads.values()];

// ---------- Assinaturas: terminal embutido ----------
export const SUBSCRIPTIONS = {
  claude: { nome: 'Claude (assinatura)', cmd: CLAUDE_CMD, dica: 'Quando abrir, digite /login e siga o link no navegador.' },
  copilot: { nome: CLI.copilot.nome, cmd: CLI.copilot.cmd, dica: 'Quando abrir, digite /login e informe o código no site do GitHub.' },
  agy: { nome: CLI.agy.nome, cmd: CLI.agy.cmd, dica: 'Siga as instruções de login que aparecerem.' },
} as const;
export type Subscription = keyof typeof SUBSCRIPTIONS;

type Session = { pty: any; saida: string; ouvintes: Set<(t: string) => void>; fim: boolean; provedor: Subscription };
const sessions = new Map<string, Session>();
const MAX_OUTPUT = 200_000, MAX_SESSIONS = 3;

export async function openTerminal(providerId: unknown, cols = 100, rows = 30) {
  if (typeof providerId !== 'string' || !Object.hasOwn(SUBSCRIPTIONS, providerId)) throw new Error('Provedor desconhecido');
  if ([...sessions.values()].filter((s) => !s.fim).length >= MAX_SESSIONS) throw new Error('Feche um terminal antes de abrir outro');
  const { spawn } = await import('@lydell/node-pty');
  const p = providerId as Subscription;
  // só o programa da assinatura, nunca um shell livre
  const [fileName, args] = process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', SUBSCRIPTIONS[p].cmd]]
    : [SUBSCRIPTIONS[p].cmd, []];
  const pty = spawn(fileName, args, { name: 'xterm-256color', cols: clamp(cols, 20, 300), rows: clamp(rows, 5, 100), cwd: process.cwd(), env: process.env as any });
  const id = randomUUID();
  const s: Session = { pty, saida: '', ouvintes: new Set(), fim: false, provedor: p };
  pty.onData((t: string) => {
    s.saida = (s.saida + t).slice(-MAX_OUTPUT);
    for (const f of s.ouvintes) f(t);
  });
  pty.onExit(() => {
    s.fim = true;
    for (const f of s.ouvintes) f('\r\n[o programa terminou; feche esta janela]\r\n');
    const c = providers[p] as any;
    c.available = false; c.checkedAt = 0; // revalida o login na próxima checagem
  });
  sessions.set(id, s);
  return { id, dica: SUBSCRIPTIONS[p].dica };
}

const clamp = (n: unknown, a: number, b: number) => Math.max(a, Math.min(b, Math.floor(Number(n)) || a));
const session = (id: string) => {
  const s = sessions.get(id);
  if (!s) throw new Error('Terminal não encontrado');
  return s;
};

export function writeTerminal(id: string, payload: unknown) {
  if (typeof payload !== 'string' || payload.length > 4096) throw new Error('Entrada inválida');
  const s = session(id);
  if (!s.fim) s.pty.write(payload);
}

export function resizeTerminal(id: string, cols: unknown, rows: unknown) {
  const s = session(id);
  if (!s.fim) s.pty.resize(clamp(cols, 20, 300), clamp(rows, 5, 100));
}

export function closeTerminal(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  if (!s.fim) { try { s.pty.kill(); } catch { /* já saiu */ } }
  sessions.delete(id);
}

/** Assina a saída: devolve o que já saiu e chama f com o resto; retorna a função que cancela. */
export function listenTerminal(id: string, f: (t: string) => void) {
  const s = session(id);
  if (s.saida) f(s.saida);
  s.ouvintes.add(f);
  return () => s.ouvintes.delete(f);
}

export function connectionsState() {
  return {
    gemini: { configurada: !!GEMINI_KEY, mascara: mask(GEMINI_KEY), modelos: providers.gemini.models.length },
    apis: API_IDS.map((id) => ({
      id, nome: APIS[id].nome, site: APIS[id].site, local: !!APIS[id].local,
      configurada: APIS[id].local ? apiState[id].online : !!keyOf(id), mascara: mask(keyOf(id)),
      online: apiState[id].online, modelos: apiState[id].models.length, erro: apiState[id].erro ?? '',
    })),
    ollama: { online: providers.ollama.online, url: OLLAMA_URL, modelos: providers.ollama.models, downloads: downloadsState() },
    assinaturas: (Object.keys(SUBSCRIPTIONS) as Subscription[]).map((id) => ({
      id, nome: SUBSCRIPTIONS[id].nome, disponivel: !!(providers[id] as any).available, versao: (providers[id] as any).version ?? '',
    })),
  };
}
