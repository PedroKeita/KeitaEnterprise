// AI connections from the app screen: Gemini key (saved in .env), local Ollama (models and download)
// and an embedded terminal for subscription logins (Claude, Copilot, Antigravity).
// The key never goes back to the screen in full and never goes to the log.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ENV_FILE } from './paths.ts';
import { APIS, API_IDS, isApi, apiState, refreshApis, keyOf, listModels } from '../ai/apis.ts';
import { OLLAMA_URL, GEMINI_URL, GEMINI_KEY, setGeminiKey, CLAUDE_CMD, CLI, providers } from '../ai/common.ts';

const ENV = ENV_FILE;

/** "AIza…f3k2": only the start and the end. */
export function mask(apiKey: string): string {
  if (!apiKey) return '';
  return apiKey.length <= 10 ? '•'.repeat(apiKey.length) : `${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`;
}

/** Basic Gemini key format (no spaces or line breaks; token characters). */
export function isValidKey(keyName: unknown): keyName is string {
  return typeof keyName === 'string' && /^[A-Za-z0-9_\-.]{20,300}$/.test(keyName);
}

/** Returns the .env text with NAME=value replaced (or appended); an empty value removes the line. */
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

/** Tests the key by listing the models (minimal call, no generation spent). */
async function testGeminiKey(keyName: string): Promise<number> {
  const r = await fetch(`${GEMINI_URL}/models`, { headers: { Authorization: `Bearer ${keyName}` }, signal: AbortSignal.timeout(10000) });
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('Google rejected this key');
  if (!r.ok) throw new Error(`Google responded ${r.status}; try again`);
  const j = await r.json();
  return (j.data ?? []).length;
}

export async function saveGeminiKey(keyName: unknown) {
  if (!isValidKey(keyName)) throw new Error('Invalid key format');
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

// ---------- Other AIs via API (OpenAI, OpenRouter, Groq…) ----------
function validApi(id: unknown): string {
  if (typeof id !== 'string' || !isApi(id) || !APIS[id].env) throw new Error('Unknown AI');
  return id;
}

/** Tests the key (and, for Azure or a custom API, the address); saves both only when `save`. */
export async function saveApiKey(rawId: unknown, keyName: unknown, rawUrl: unknown = undefined, save = true) {
  const id = validApi(rawId);
  if (!isValidKey(keyName)) throw new Error('Invalid key format');
  let url: string | undefined;
  if (APIS[id].endereco) {
    url = String(rawUrl ?? '').trim().replace(/\/$/, '');
    if (!/^https:\/\/[^\s/]+(\/\S*)?$/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/i.test(url)) throw new Error('Give the full address, starting with https://');
  }
  const modelArr = await listModels(id, keyName, url);
  if (!save) return { ok: true, modelos: modelArr.length };
  writeEnv(APIS[id].env, keyName);
  process.env[APIS[id].env] = keyName;
  if (url) { writeEnv(`${APIS[id].env}_URL`, url); process.env[`${APIS[id].env}_URL`] = url; }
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
  if (typeof modelId !== 'string' || !MODEL_NAME_RE.test(modelId)) throw new Error('Invalid model name (e.g. qwen3:8b)');
  if (!providers.ollama.online) throw new Error('Ollama is not running');
  const currentOne = downloads.get(modelId);
  if (currentOne && !currentOne.fim) return currentOne;
  const d: Download = { modelo: modelId, status: 'starting', pct: 0 };
  downloads.set(modelId, d);
  pull(d).catch((e) => { d.erro = e.message; d.fim = true; });
  return d;
}

async function pull(d: Download) {
  const r = await fetch(`${OLLAMA_URL}/api/pull`, { method: 'POST', body: JSON.stringify({ model: d.modelo, stream: true }) });
  if (!r.ok || !r.body) throw new Error(`Ollama responded ${r.status}`);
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
  d.status = 'done'; d.pct = 100; d.fim = true;
}

export const downloadsState = () => [...downloads.values()];

// ---------- Subscriptions: embedded terminal ----------
export const SUBSCRIPTIONS = {
  claude: { nome: 'Claude (subscription)', cmd: CLAUDE_CMD, dica: 'When it opens, type /login and follow the link in the browser.' },
  copilot: { nome: CLI.copilot.nome, cmd: CLI.copilot.cmd, dica: 'When it opens, type /login and enter the code on the GitHub site.' },
  agy: { nome: CLI.agy.nome, cmd: CLI.agy.cmd, dica: 'Follow the login instructions that appear.' },
} as const;
export type Subscription = keyof typeof SUBSCRIPTIONS;

type Session = { pty: any; saida: string; ouvintes: Set<(t: string) => void>; fim: boolean; provedor: Subscription | 'ollama' };

/** Terminal programs an AI can continue a conversation in (V2 / O14): the subscription CLIs and the local AI. */
export const TERMINAL_AIS = ['claude', 'copilot', 'agy', 'ollama'] as const;
export type TerminalAi = (typeof TERMINAL_AIS)[number];

export interface TerminalOptions {
  /** Ollama model to run (must be downloaded). */
  model?: string;
  /** Typed into the program once it is up (the hand-off prompt). */
  initialInput?: string;
  /** Short hint shown above the terminal. */
  hint?: string;
}
const sessions = new Map<string, Session>();
const MAX_OUTPUT = 200_000, MAX_SESSIONS = 3;

export async function openTerminal(providerId: unknown, cols = 100, rows = 30, opts: TerminalOptions = {}) {
  const isOllama = providerId === 'ollama';
  if (typeof providerId !== 'string' || (!isOllama && !Object.hasOwn(SUBSCRIPTIONS, providerId))) throw new Error('Unknown provider');
  if ([...sessions.values()].filter((s) => !s.fim).length >= MAX_SESSIONS) throw new Error('Close a terminal before opening another');
  const model = isOllama ? String(opts.model ?? providers.ollama.models[0]?.id ?? '') : '';
  if (isOllama && !providers.ollama.models.some((m) => m.id === model)) throw new Error('This local model is not downloaded in Ollama');
  const { spawn } = await import('@lydell/node-pty');
  const p = providerId as Subscription | 'ollama';
  // only the AI's own program, never a free shell; the model name comes from Ollama's own list
  const command = isOllama ? `ollama run ${model}` : SUBSCRIPTIONS[p as Subscription].cmd;
  const [fileName, args] = process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', command]]
    : isOllama ? ['ollama', ['run', model]] : [command, []];
  const pty = spawn(fileName, args, { name: 'xterm-256color', cols: clamp(cols, 20, 300), rows: clamp(rows, 5, 100), cwd: process.cwd(), env: process.env as any });
  const id = randomUUID();
  const s: Session = { pty, saida: '', ouvintes: new Set(), fim: false, provedor: p };
  pty.onData((t: string) => {
    s.saida = (s.saida + t).slice(-MAX_OUTPUT);
    for (const f of s.ouvintes) f(t);
  });
  pty.onExit(() => {
    s.fim = true;
    for (const f of s.ouvintes) f('\r\n[the program ended; close this window]\r\n');
    if (!isOllama && !opts.initialInput) { const c = providers[p] as any; c.available = false; c.checkedAt = 0; } // a login: recheck it
  });
  sessions.set(id, s);
  if (opts.initialInput) typeWhenReady(s, opts.initialInput);
  return { id, dica: opts.hint ?? (isOllama ? `Local AI (${model})` : SUBSCRIPTIONS[p as Subscription].dica) };
}

const clamp = (n: unknown, a: number, b: number) => Math.max(a, Math.min(b, Math.floor(Number(n)) || a));

/** Types the hand-off prompt once the program has shown something and gone quiet for a moment (or after 8 s). */
function typeWhenReady(s: Session, text: string) {
  const started = Date.now();
  let lastLen = -1, quietSince = Date.now(), sent = false;
  const timer = setInterval(() => {
    if (s.fim || sent) return clearInterval(timer);
    if (s.saida.length !== lastLen) { lastLen = s.saida.length; quietSince = Date.now(); }
    const ready = (s.saida.length > 0 && Date.now() - quietSince > 1200) || Date.now() - started > 8000;
    if (!ready) return;
    sent = true;
    clearInterval(timer);
    s.pty.write(text.replace(/\r?\n/g, ' '));
    setTimeout(() => { if (!s.fim) s.pty.write('\r'); }, 150);
  }, 300);
}
const session = (id: string) => {
  const s = sessions.get(id);
  if (!s) throw new Error('Terminal not found');
  return s;
};

export function writeTerminal(id: string, payload: unknown) {
  if (typeof payload !== 'string' || payload.length > 4096) throw new Error('Invalid input');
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
  if (!s.fim) { try { s.pty.kill(); } catch { /* already exited */ } }
  sessions.delete(id);
}

/** Subscribes to the output: sends what already came out and calls f with the rest; returns the unsubscribe function. */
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
      id, nome: APIS[id].nome, site: APIS[id].site, local: !!APIS[id].local, endereco: !!APIS[id].endereco,
      configurada: APIS[id].local ? apiState[id].online : !!keyOf(id), mascara: mask(keyOf(id)),
      online: apiState[id].online, modelos: apiState[id].models.length, erro: apiState[id].erro ?? '',
    })),
    ollama: { online: providers.ollama.online, url: OLLAMA_URL, modelos: providers.ollama.models, downloads: downloadsState() },
    assinaturas: (Object.keys(SUBSCRIPTIONS) as Subscription[]).map((id) => ({
      id, nome: SUBSCRIPTIONS[id].nome, disponivel: !!(providers[id] as any).available, versao: (providers[id] as any).version ?? '',
    })),
  };
}
