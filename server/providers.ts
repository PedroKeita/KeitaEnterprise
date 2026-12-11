import https from 'node:https';
// "Cérebros" disponíveis para os agentes:
//   ollama:<modelo>  → IA local rodando no seu PC (grátis, sem internet)
//   gemini:<modelo>  → Google Gemini (precisa de GEMINI_API_KEY no .env)
//   claude:<modelo>  → Claude do seu plano Pro, via Claude Code (precisa do "claude" instalado e logado)
//   copilot:<modelo> → GitHub Copilot do seu plano, via Copilot CLI (precisa do "copilot" instalado e logado)
//   agy:<modelo>     → Gemini do seu plano Google, via Antigravity CLI ("agy", precisa estar logado)
//   simulacao        → respostas de exemplo, sem IA
// Os dois usam o formato de chat da OpenAI, então um único loop atende ambos.
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from './store.ts';

import type { RespostaJson, Saida, SaudeProvedor, UsoCerebros } from './tipos.ts';
// No Windows, conexões IPv6 quebradas fazem o Gemini "travar"; IPv4 primeiro resolve
dns.setDefaultResultOrder('ipv4first');

const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_DEFAULT = process.env.GEMINI_MODEL || 'gemini-3.7-flash';
// o braço direito usa um Gemini mais leve e rápido (pode trocar no .env)
export const GEMINI_BRACO = process.env.GEMINI_BRACO_MODEL || 'gemini-3.5-flash-lite';
const MAX_TURNS = 10;
const CLAUDE_CMD = process.env.CLAUDE_CMD || 'claude';
const CLAUDE_DIR = path.resolve('data', 'claude-workspace'); // pasta vazia: o Claude Code não lê nada do projeto

const CLI = {
  copilot: { cmd: process.env.COPILOT_CMD || 'copilot', nome: 'GitHub Copilot' },
  agy: { cmd: process.env.AGY_CMD || 'agy', nome: 'Antigravity' },
};
const semAnsi = (t) => String(t ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');


export const providers = {
  ollama: { online: false, models: [] },
  gemini: { configured: !!GEMINI_KEY, models: [] },
  claude: { available: false, version: '', checkedAt: 0 },
  copilot: { available: false, version: '', checkedAt: 0 },
  agy: { available: false, version: '', checkedAt: 0, models: [] },
};

/** Roda o Claude Code (claude -p) e devolve a saída. O texto vai pelo stdin para evitar problemas de aspas. */
function runClaude(args: string[], input = '', timeoutMs = 5 * 60 * 1000): Promise<Saida> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // garante que usa a assinatura Pro, não uma chave de API
    const child = spawn(CLAUDE_CMD, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude demorou demais para responder')); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.end(input);
  });
}

async function checkClaude() {
  const c = providers.claude;
  if (c.available || Date.now() - c.checkedAt < 5 * 60 * 1000) return;
  c.checkedAt = Date.now();
  try {
    const r = await runClaude(['--version'], '', 20000);
    c.available = r.code === 0 && /\d/.test(r.out);
    c.version = r.out.trim();
  } catch { c.available = false; }
  if (c.available) prewarmClaude();
}

/** Descobre quais modelos estão disponíveis (roda no início e a cada 30s). */
export async function refreshProviders() {
  checkClaude();
  checkCli('copilot');
  checkCli('agy');
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    providers.ollama = { online: true, models: j.models.map((m) => ({ id: m.name, size: m.size })) };
  } catch {
    providers.ollama = { online: false, models: [] };
  }
  if (GEMINI_KEY && !providers.gemini.models.length) {
    try {
      const r = await fetch(`${GEMINI_URL}/models`, { headers: { Authorization: `Bearer ${GEMINI_KEY}` }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      providers.gemini.models = (j.data ?? [])
        .map((m) => ({ id: m.id.replace(/^models\//, '') }))
        .filter((m) => /^gemini-.*(flash|pro)/.test(m.id) && !/(tts|audio|image|live|embedding)/.test(m.id));
    } catch { /* tenta de novo depois */ }
  }
  return providers;
}
refreshProviders();
setInterval(refreshProviders, 30000);

/** Lista de opções de cérebro para a interface. */
export function modelOptions() {
  const opts: { id: string; label: string; group?: string }[] = [{ id: '', label: 'Automático' }];
  for (const m of providers.ollama.models) opts.push({ id: `ollama:${m.id}`, label: `💻 Local · ${m.id}`, group: 'Local (Ollama)' });
  if (GEMINI_KEY) {
    const ids = new Set([GEMINI_DEFAULT, GEMINI_BRACO, ...providers.gemini.models.map((m) => m.id)]);
    for (const m of ids) opts.push({ id: `gemini:${m}`, label: `✨ Gemini · ${m}`, group: 'Gemini' });
  }
  if (providers.claude.available) {
    for (const [m, desc] of [['sonnet', 'equilibrado'], ['opus', 'mais inteligente, gasta mais do limite'], ['haiku', 'rápido, gasta menos']]) {
      opts.push({ id: `claude:${m}`, label: `🟠 Claude Pro · ${m} (${desc})`, group: 'Claude (seu plano Pro)' });
    }
  }
  if (providers.copilot.available) opts.push({ id: 'copilot:default', label: '🐙 GitHub Copilot · modelo padrão', group: 'GitHub Copilot (seu plano)' });
  if (providers.agy.available) {
    opts.push({ id: 'agy:default', label: '🔷 Gemini (Antigravity) · padrão', group: 'Gemini pelo plano Google (agy)' });
    for (const m of providers.agy.models) opts.push({ id: `agy:${m}`, label: `🔷 Gemini (Antigravity) · ${m}`, group: 'Gemini pelo plano Google (agy)' });
  }
  opts.push({ id: 'simulacao', label: '🎭 Simulação (sem IA)' });
  return opts;
}

/**
 * Decide qual cérebro um agente usa.
 * "Automático": a Diretoria usa Gemini (se configurado), o resto usa o modelo local padrão.
 */
export async function resolveModel(agent) {
  let spec = agent.model || state.settings.defaultModel || '';
  if (!spec) {
    // Automático por nível: 👑/⭐ Claude Pro → 🤝 Gemini → 🔧 local, com plano B se faltar algum
    const rank = agent.rank ?? 'agente';
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const claude = providers.claude.available ? 'claude:sonnet' : null;
    const copilot = providers.copilot.available ? 'copilot:default' : null;
    const agy = providers.agy.available ? 'agy:default' : null;
    const gem = (m) => (GEMINI_KEY ? `gemini:${m}` : null);
    if (['dep_ux', 'dep_qa'].includes(agent.departmentId)) { spec = claude ?? gem(GEMINI_DEFAULT) ?? local ?? 'simulacao'; return resolveSpec(spec); } // UX e QA leem código: Claude
    if (agent.departmentId === 'dep_pesquisa') { spec = claude ?? 'simulacao'; return resolveSpec(spec); } // pesquisa: só o Claude (busca web nativa dele)
    const ordem = {
      diretora: [claude, gem(GEMINI_DEFAULT), local],
      chefe: agent.departmentId === 'dep_projetos' ? [copilot, claude, gem(GEMINI_DEFAULT), local] : [claude, gem(GEMINI_DEFAULT), local], // Projetos Pessoais: líder é o Copilot
      braco: [gem(GEMINI_BRACO), agy, local],
      agente: [local, gem(GEMINI_BRACO), agy],
    }[rank] ?? [local, gem(GEMINI_BRACO)];
    spec = ordem.find(Boolean) ?? 'simulacao';
  }
  return resolveSpec(spec);
}

function resolveSpec(spec) {
  if (spec === 'simulacao') return { mock: true, spec, label: 'simulação' };
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i), model = spec.slice(i + 1);
  const nome = { ollama: 'local', gemini: 'Gemini', claude: 'Claude Pro', copilot: 'Copilot', agy: 'Gemini (plano Google)' }[provider] ?? provider;
  return { mock: false, spec, provider, model, label: `${nome} · ${model}` };
}

const toolDefs = (tools) => tools.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

const clean = (txt) => String(txt ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

/** Loop de conversa com ferramentas: o modelo pede ferramentas até dar a resposta final. */
// ---------- saúde dos cérebros (cota) ----------
// Quando um provedor avisa que a cota acabou, ele fica bloqueado até a hora de volta (ou 1 h se não disser).
// Nenhuma tarefa gasta tentativas nele enquanto estiver bloqueado, e a tela mostra o estado.
export const saude: Record<string, SaudeProvedor> = {};
function horaDeVolta(msg) {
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
function marcarOk(provider) {
  const s = saude[provider] ?? {};
  saude[provider] = { ...s, bloqueadoAte: 0, ultimoOk: Date.now(), chamadas: (s.chamadas ?? 0) + 1 };
}
// ---------- uso e cotas (tela de Cotas) ----------
// Cada pedido feito a um cérebro fica registrado (hora e tokens, quando a CLI informa) em data/uso-cerebros.json.
// O Claude Code informa a porcentagem real do limite (janela de 5 h e semanal) nos eventos do modo stream-json.
const USO_ARQ = path.resolve('data', 'uso-cerebros.json');
let uso: UsoCerebros = { pedidos: [], limites: {}, amostras: {} };
try { uso = { ...uso, ...JSON.parse(fs.readFileSync(USO_ARQ, 'utf8')) }; } catch { /* primeira vez */ }
for (const [p, s] of Object.entries(uso.bloqueios ?? {})) if (s > Date.now()) saude[p] = { ...(saude[p] ?? {}), bloqueadoAte: s, ultimoErro: 'sem cota (antes de reiniciar)' };
let salvarUsoTimer = null;
function salvarUso() {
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
const emMs = (v) => (v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) || null);
function registrarLimite(provider, ev) {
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
function amostra(provider, ev) {
  const k = `${provider}:${ev.type ?? ev.event ?? '?'}`;
  if (!uso.amostras[k]) { uso.amostras[k] = JSON.stringify(ev).slice(0, 600); salvarUso(); }
}
const JANELAS = { claude: [['five_hour', '5 horas', 5 * 3600000], ['seven_day', 'Semana', 7 * 86400000]], agy: [['semana', 'Semana', 7 * 86400000]], copilot: [['mes', 'Mês (plano, zera dia 1º)', 30 * 86400000]] };
/** Dados da tela de Cotas. Porcentagem real quando o provedor informa; senão, o uso medido pelo app contra o orçamento definido por você. */
export function cotas() {
  const orc = state.settings.orcamentos ?? {};
  return ['claude', 'copilot', 'agy'].map((id) => {
    const bloq = semCota(id) ? saude[id].bloqueadoAte : null;
    const janelas = (JANELAS[id] ?? []).map(([tipo, nome, dur]) => {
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
      if (bloq) { pct = 100; fonte = 'cota esgotada'; }
      return { tipo, nome, pct: pct == null ? null : Math.min(100, pct), fonte, pedidos: pedidos.length, tokens: pedidos.reduce((s, x) => s + x.k, 0),
        volta: bloq ?? (realValido ? real.volta : viraMes), limite };
    });
    return { id, nome: NOMES[id], instalado: !!providers[id].available, estado: !providers[id].available ? 'desligado' : bloq ? 'sem_cota' : 'ok', janelas };
  });
}
export function amostrasUso() { return { limites: uso.limites, amostras: uso.amostras }; }

export function semCota(provider) { return (saude[provider]?.bloqueadoAte ?? 0) > Date.now(); }
const NOMES = { claude: 'Claude', copilot: 'Copilot', agy: 'Antigravity', gemini: 'Gemini (API)', ollama: 'Local' };
function disponivel(p) {
  if (semCota(p)) return false;
  if (p === 'claude') return providers.claude.available;
  if (p === 'copilot' || p === 'agy') return providers[p].available;
  if (p === 'gemini') return !!GEMINI_KEY;
  if (p === 'ollama') return providers.ollama.models.length > 0;
  return false;
}
/** Próximo cérebro com cota, na ordem: Claude, Antigravity, Gemini (API), Copilot, local. */
function alternativa(tentados, soGratis = false) {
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
function msgSemCota() {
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
      volta: bloq ? s.bloqueadoAte : null, ultimoErro: s.ultimoErro || '', ultimoOk: s.ultimoOk || null, chamadas: s.chamadas || 0 };
  });
}

/** Corta resultados de ferramenta antigos (leituras grandes) para não reenviar tudo a cada passo. */
const MANTER_RESULTADOS = 3, CORTE = 1500;
function podar(transcript) {
  const idx = transcript.map((t, i) => (t.startsWith('[RESULTADO DE ') ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -MANTER_RESULTADOS)) {
    const t = transcript[i];
    if (t.length > CORTE && !t.includes('(resultado antigo cortado')) transcript[i] = t.slice(0, 400) + '\n…(resultado antigo cortado para economizar; chame a ferramenta de novo se precisar)';
  }
}
function podarMsgs(msgs) {
  const idx = msgs.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -MANTER_RESULTADOS)) {
    const c = String(msgs[i].content);
    if (c.length > CORTE && !c.includes('(resultado antigo cortado')) msgs[i].content = c.slice(0, 400) + '\n…(resultado antigo cortado para economizar; chame a ferramenta de novo se precisar)';
  }
}

export async function llmLoop(opts) {
  const agent = opts.agent;
  const tentados = agent._tentados ?? [];
  const r = await resolveModel(agent);
  const comCota = ['claude', 'copilot', 'agy'].includes(r.provider);
  const trocar = () => {
    const alt = opts.web ? null : alternativa([...tentados, r.provider], !!agent._soGratis);
    if (!alt) throw new Error(msgSemCota());
    console.log(`[ia] ${agent.name}: ${NOMES[r.provider]} sem cota, usando ${alt}`);
    return llmLoop({ ...opts, agent: { ...agent, model: alt, _tentados: [...tentados, r.provider] } });
  };
  if (comCota && semCota(r.provider)) return trocar();
  try {
    const out = await llmLoopBruto(opts, r);
    if (comCota) marcarOk(r.provider);
    return out;
  } catch (e) {
    if (comCota && /^Limite d/.test(e.message)) { marcarLimite(r.provider, e.message); return trocar(); }
    if (comCota) saude[r.provider] = { ...(saude[r.provider] ?? {}), ultimoErro: e.message.slice(0, 200) };
    throw e;
  }
}

async function llmLoopBruto({ agent, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }, r) {
  if (r.provider === 'claude') return claudeLoop({ agent, model: r.model, system, messages, tools, onTool, effort, web, maxTurns });
  if (r.provider === 'copilot' || r.provider === 'agy') return cliLoop({ agent, provider: r.provider, model: r.model, system, messages, tools, onTool, maxTurns });
  let url: string, headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (r.provider === 'ollama') {
    url = `${OLLAMA_URL}/v1/chat/completions`;
    // Qwen3 "pensa" antes de responder; desligar deixa bem mais rápido no PC
    if (/qwen3/i.test(r.model)) system += '\n\n/no_think';
  } else if (r.provider === 'gemini') {
    if (!GEMINI_KEY) throw new Error('Gemini sem chave: coloque GEMINI_API_KEY no arquivo .env e reinicie');
    url = `${GEMINI_URL}/chat/completions`;
    headers.Authorization = `Bearer ${GEMINI_KEY}`;
  } else {
    throw new Error(`Cérebro desconhecido: ${r.spec}`);
  }

  const msgs = [{ role: 'system', content: system }, ...messages];
  for (let turn = 0; turn < maxTurns; turn++) {
    let res;
    podarMsgs(msgs);
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${r.spec} (passo ${turn + 1})`);
    try {
      // até 5 tentativas se a conexão falhar
      for (let tentativa = 1; ; tentativa++) {
        try {
          res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: r.model, messages: msgs, ...(tools?.length ? { tools: toolDefs(tools) } : {}) }),
            signal: AbortSignal.timeout((r.provider === 'gemini' ? 2 : 10) * 60 * 1000),
          });
          break;
        } catch (e) {
          if (tentativa >= 5 || e.name === 'TimeoutError') throw e;
          console.log(`[ia] conexão falhou (${e.cause?.code ?? e.message}), tentando de novo...`);
          await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
        }
      }
    } catch (e) {
      console.log(`[ia] ${agent.name} falhou: ${e.message} ${e.cause ? `(${e.cause.code ?? ''} ${e.cause.message ?? e.cause})` : ''}`);
      if (e.name === 'TimeoutError') throw new Error(`${r.provider} demorou demais para responder`);
      if (r.provider === 'ollama') throw new Error('Ollama não respondeu. Ele está aberto? (ícone da lhama perto do relógio)');
      throw new Error(`Sem conexão com o ${r.provider}: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
    }
    const body = await res.text();
    console.log(`[ia] ${agent.name} ← ${res.status} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (!res.ok) {
      if (res.status === 429 && r.provider === 'gemini' && providers.agy.available && !agent.fallbackLocal && !agent._soGratis) {
        // cota da API esgotada: tenta o Gemini do plano Google (agy) antes do modelo local
        console.log(`[ia] ${agent.name}: cota do Gemini (API) esgotada, usando o Gemini do plano Google`);
        return llmLoop({ agent: { ...agent, model: 'agy:default', fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429 && r.provider === 'gemini' && providers.ollama.models.length && !agent.fallbackLocal) {
        // cota do Gemini esgotada: refaz esta chamada com o modelo local em vez de falhar a tarefa
        console.log(`[ia] ${agent.name}: cota do Gemini esgotada, usando o modelo local`);
        return llmLoop({ agent: { ...agent, model: `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}`, fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429) throw new Error('Gemini: limite gratuito atingido, tente de novo em alguns minutos');
      if (res.status === 404 && r.provider === 'ollama') throw new Error(`Modelo ${r.model} não está baixado no Ollama`);
      throw new Error(`${r.provider} ${res.status}: ${body.slice(0, 300)}`);
    }
    const msg = JSON.parse(body).choices?.[0]?.message ?? {};
    const calls = msg.tool_calls ?? [];
    const assistant: { role: string; content: any; tool_calls?: any[] } = { role: 'assistant', content: msg.content ?? '' };
    if (calls.length) {
      assistant.tool_calls = calls; // devolve como veio (o Gemini exige)
      console.log(`[ia] ${agent.name} usou: ${calls.map((c) => c.function.name).join(', ')}`);
    }
    msgs.push(assistant);
    if (!calls.length) return clean(msg.content) || '(sem resposta)';

    for (const [k, call] of calls.entries()) {
      call.id ??= `call_${turn}_${k}`;
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* argumentos inválidos */ }
      let out;
      try { out = await onTool(call.function.name, args); } catch (e) { out = `Erro: ${e.message}`; }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }
  return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
}

// ---------- Claude (plano Pro) via Claude Code ----------
// O Claude Code roda sem nenhuma ferramenta própria (não mexe em arquivos do PC).
// As ferramentas do escritório viram um protocolo simples em texto: o Claude responde com
// um bloco ```acao {json}``` quando quer usar uma, e o escritório devolve o resultado.
/** Acha o pedido de ferramenta na resposta: bloco ```acao, bloco ```json ou o JSON solto (o Copilot costuma responder assim). */
function extrairAcao(texto) {
  const t = String(texto ?? '');
  const cercado = t.match(/```(?:acao|json)?\s*(\{[\s\S]*?\})\s*```/);
  const candidatos = cercado ? [[cercado[1], cercado[0]]] : [];
  const solto = t.trim();
  if (/^\{[\s\S]*\}$/.test(solto)) candidatos.push([solto, solto]);
  // JSON de pedido no meio de um texto: acha o '{' antes de "ferramenta" e fecha as chaves
  const k = t.indexOf('"ferramenta"');
  if (k >= 0 && !cercado) {
    for (let ini = t.lastIndexOf('{', k); ini >= 0 && ini > k - 400; ini = t.lastIndexOf('{', ini - 1)) {
      let nivel = 0, fim = -1, str = false;
      for (let i = ini; i < t.length; i++) {
        const c = t[i];
        if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
        if (c === '"') str = true; else if (c === '{') nivel++; else if (c === '}' && --nivel === 0) { fim = i; break; }
      }
      if (fim > 0) { candidatos.push([t.slice(ini, fim + 1), t.slice(ini, fim + 1)]); break; }
    }
  }
  for (const [json, bloco] of candidatos) {
    try { const a = JSON.parse(json); if (a?.ferramenta) return { acao: a, bloco }; } catch { /* não é um pedido */ }
  }
  return null;
}

function protocolo(tools) {
  if (!tools?.length) return '';
  return `\n\n# Ferramentas do escritório
Você não tem ferramentas nativas. Para usar uma ferramenta do escritório, responda SOMENTE com um bloco assim (uma ação por resposta):
\`\`\`acao
{"ferramenta": "nome", "args": { ... }}
\`\`\`
Você receberá o resultado e poderá continuar. Quando terminar, responda normalmente, sem bloco acao.

Ferramentas disponíveis:
${tools.map((t) => `- ${t.name}: ${t.description}\n  args: ${JSON.stringify(t.input_schema.properties)}`).join('\n')}`;
}

// Opções para o Claude Code abrir rápido: sem MCP, skills, hooks, ferramentas nativas e sem salvar sessão.
let fastFlags = true;
function claudeArgs(model, sysFile, effort, web = false) {
  const base = ['-p', '--output-format', 'json', '--model', model, '--system-prompt-file', `"${sysFile}"`];
  const nativas = web ? ['--tools', '"WebSearch,WebFetch"', '--allowedTools', '"WebSearch,WebFetch"'] : ['--tools', '""'];
  if (!fastFlags) return [...base, ...(web ? nativas.slice(2) : ['--disallowedTools', '"*"'])];
  const mcp = path.join(CLAUDE_DIR, 'mcp-vazio.json');
  const settings = path.join(CLAUDE_DIR, 'config-rapida.json');
  if (!fs.existsSync(mcp)) fs.writeFileSync(mcp, '{"mcpServers":{}}');
  if (!fs.existsSync(settings)) fs.writeFileSync(settings, '{"disableAllHooks":true}');
  return [...base, ...nativas, '--strict-mcp-config', '--mcp-config', `"${mcp}"`, '--settings', `"${settings}"`,
    // --safe-mode + sem config do usuário: não carrega CLAUDE.md, regras, skills e plugins (~15k -> ~1k tokens por chamada)
    '--safe-mode', '--setting-sources', 'project,local',
    '--disable-slash-commands', '--no-session-persistence', ...(effort ? ['--effort', effort] : [])];
}

// ---------- Claude Code "aquecido" ----------
// Abrir o Claude Code leva alguns segundos. Para não esperar a cada mensagem, deixamos processos já abertos,
// parados esperando a próxima pergunta (modo stream-json). Cada processo responde UMA vez e é trocado por
// outro novo em segundo plano, então nenhuma conversa vaza para outra.
const WARM_PER_KEY = Number(process.env.CLAUDE_AQUECIDOS || 2); // processos prontos por modelo/esforço
const WARM_IDLE_MS = 30 * 60 * 1000; // sem uso por 30 min: fecha os processos daquele tipo
const warm = new Map(); // "modelo|esforço" -> { ready: [proc], lastUse }
let warmBroken = false;
const GENERIC_SYS = 'Você é um funcionário do "Keita Enterprise". Cada mensagem traz um bloco [INSTRUÇÕES DO SISTEMA] ' +
  'que define quem você é e como agir: siga-o como se fosse o seu prompt de sistema, com prioridade máxima, ' +
  'e responda somente como o personagem indicado.';

function spawnWarm(model, effort) {
  const sysFile = path.join(CLAUDE_DIR, 'sistema-generico.txt');
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  if (!fs.existsSync(sysFile)) fs.writeFileSync(sysFile, GENERIC_SYS, 'utf8');
  const args = claudeArgs(model, sysFile, effort).map((a) => (a === 'json' ? 'stream-json' : a));
  args.push('--input-format', 'stream-json', '--verbose');
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const child = spawn(CLAUDE_CMD, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
  const proc = { child, buf: '', err: '', dead: false, waiter: null, bornAt: Date.now() };
  child.stdout.on('data', (d) => {
    proc.buf += d;
    let i;
    while ((i = proc.buf.indexOf('\n')) >= 0) {
      const line = proc.buf.slice(0, i).trim();
      proc.buf = proc.buf.slice(i + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'rate_limit_event' || ev.rate_limit_info) registrarLimite('claude', ev);
      else if (ev.type !== 'assistant' && ev.type !== 'user') amostra('claude', ev);
      if (ev.type === 'result' && proc.waiter) { proc.waiter.resolve(ev); proc.waiter = null; }
    }
  });
  child.stderr.on('data', (d) => (proc.err += d));
  const die = (e?: Error) => {
    proc.dead = true;
    if (proc.waiter) { proc.waiter.reject(e ?? new Error(proc.err.trim().slice(0, 300) || 'Claude Code fechou antes de responder')); proc.waiter = null; }
  };
  child.on('error', die);
  child.on('close', () => die());
  return proc;
}

function refillWarm(key) {
  if (warmBroken || !providers.claude.available) return;
  const [model, effort] = key.split('|');
  const slot = warm.get(key);
  slot.ready = slot.ready.filter((p) => !p.dead);
  while (slot.ready.length < WARM_PER_KEY) slot.ready.push(spawnWarm(model, effort || undefined));
}

function closeProc(p) {
  try { p.child.stdin.end(); } catch { /* já fechado */ }
  setTimeout(() => { if (!p.dead) try { p.child.kill(); } catch { /* ok */ } }, 5000);
}

/** Pede uma resposta a um Claude Code já aberto. Devolve no mesmo formato de runClaude. */
async function runClaudeWarm(model, effort, system, prompt, timeoutMs = 5 * 60 * 1000) {
  const key = `${model}|${effort ?? ''}`;
  if (!warm.has(key)) warm.set(key, { ready: [], lastUse: 0 });
  const slot = warm.get(key);
  slot.lastUse = Date.now();
  slot.ready = slot.ready.filter((p) => !p.dead);
  const proc = slot.ready.shift() ?? spawnWarm(model, effort);
  setTimeout(() => refillWarm(key), 200); // já prepara o próximo
  const text = `[INSTRUÇÕES DO SISTEMA]\n${system}\n[FIM DAS INSTRUÇÕES DO SISTEMA]\n\n${prompt}`;
  const result = new Promise<any>((resolve, reject) => {
    proc.waiter = { resolve, reject };
    if (proc.dead) reject(new Error(proc.err.trim().slice(0, 300) || 'Claude Code fechou antes de responder'));
  });
  proc.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
  let timer;
  try {
    const ev = await Promise.race([result, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Claude demorou demais para responder')), timeoutMs); })]);
    return { code: ev.is_error ? 1 : 0, out: JSON.stringify(ev), err: proc.err };
  } finally {
    clearTimeout(timer);
    closeProc(proc);
  }
}

// fecha processos de tipos que ninguém usa há muito tempo
setInterval(() => {
  for (const [key, slot] of warm) {
    if (Date.now() - slot.lastUse > WARM_IDLE_MS) { slot.ready.forEach(closeProc); warm.delete(key); }
  }
}, 60 * 1000).unref();
// encerra os processos junto com o servidor
for (const sig of ['exit', 'SIGINT', 'SIGTERM']) {
  process.on(sig, () => { for (const slot of warm.values()) slot.ready.forEach((p) => { try { p.child.kill(); } catch { /* ok */ } }); if (sig !== 'exit') process.exit(0); });
}
/** Deixa prontos os tipos mais usados (conversa e tarefas dos chefes). */
export function prewarmClaude() {
  if (!providers.claude.available) return;
  for (const key of ['sonnet|low', 'sonnet|medium']) {
    if (!warm.has(key)) warm.set(key, { ready: [], lastUse: Date.now() });
    refillWarm(key);
  }
}

async function claudeLoop({ agent, model, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }) {
  if (web) system += '\n\nVocê PODE pesquisar na internet com as ferramentas nativas WebSearch e WebFetch. Use-as para achar informação atual; confira a data e a fonte de cada fato.';
  const sysFile = path.join(CLAUDE_DIR, `sistema-${agent.id}-${Date.now()}.txt`);
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(sysFile, system + protocolo(tools), 'utf8');
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const t0 = Date.now();
      console.log(`[ia] ${agent.name} → claude:${model} (passo ${turn + 1})`);
      podar(transcript);
      const prompt = transcript.join('\n\n') + `\n\n[Responda agora como ${agent.name}.]`;
      const limite = web || effort !== 'low' ? 12 * 60 * 1000 : 5 * 60 * 1000; // raciocínio alto e prompts grandes demoram mais
      const call = () => (web
        ? runClaude(claudeArgs(model, sysFile, effort, true), prompt, 12 * 60 * 1000) // com busca na web: processo próprio (o aquecido não tem ferramentas)
        : warmBroken || !fastFlags
        ? runClaude(claudeArgs(model, sysFile, effort), prompt, limite)
        : runClaudeWarm(model, effort, system + protocolo(tools), prompt, limite).catch((e) => {
          console.log(`[ia] processo aquecido falhou (${e.message}); usando o modo normal`);
          if (/unknown option|error: option|input-format/i.test(e.message)) warmBroken = true;
          return runClaude(claudeArgs(model, sysFile, effort), prompt, limite);
        })
      ).catch((e) => {
        if (e.code === 'ENOENT') throw new Error('Claude Code não está instalado (rode instalar-claude.bat)');
        throw e;
      });
      let res = await call();
      if (fastFlags && res.code !== 0 && /unknown option|error: option|invalid/i.test(res.err)) {
        console.log('[ia] Claude Code antigo: usando modo compatível (atualize com: claude update)');
        fastFlags = false;
        res = await call();
      }
      let data = null;
      try { data = JSON.parse(res.out.trim().split('\n').pop()); } catch { /* não veio JSON */ }
      const texto = (data?.result ?? '').toString();
      if (res.code === 0 && data && !data.is_error) { const u = data.usage ?? {}; registrarUso('claude', (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)); }
      console.log(`[ia] ${agent.name} ← claude ${res.code === 0 ? 'ok' : 'erro ' + res.code} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (res.code !== 0 || !data || data.is_error) {
        const msg = (texto || res.err || res.out).trim().slice(0, 300);
        if (/log ?in|login|authenticat|não reconhecido|not recognized/i.test(msg)) {
          throw new Error('Claude Code não está logado ou instalado: rode instalar-claude.bat');
        }
        if (/limit|quota|usage/i.test(msg)) throw new Error(`Limite do plano Pro atingido: ${msg}`);
        throw new Error(`Claude: ${msg || 'erro desconhecido'}`);
      }
      const ex = extrairAcao(texto);
      const acao = ex?.acao;
      if (!acao?.ferramenta) return texto.replace(/```acao[\s\S]*?```/g, '').trim() || '(sem resposta)';
      console.log(`[ia] ${agent.name} usou: ${acao.ferramenta}`);
      let out;
      try { out = await onTool(acao.ferramenta, acao.args ?? {}); } catch (e) { out = `Erro: ${e.message}`; }
      transcript.push(`[VOCÊ]\n${ex.bloco}`, `[RESULTADO DE ${acao.ferramenta}]\n${out}`);
    }
    return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
  } finally {
    fs.rmSync(sysFile, { force: true });
  }
}

// ---------- Copilot (GitHub) e Antigravity "agy" (Gemini do plano Google) via linha de comando ----------
// Mesmo esquema do Claude: o prompt vai pelo stdin, a CLI não recebe permissão para mexer em nada
// (cwd é uma pasta vazia e pedidos de permissão sem resposta são negados) e as ferramentas do escritório
// viram o protocolo ```acao```.
function runCli(provider, model, input, timeoutMs = 10 * 60 * 1000): Promise<Saida> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const usaModelo = model && model !== 'default';
    const args = provider === 'copilot'
      // sem nenhuma ferramenta nativa do Copilot (ele só usa o protocolo acao do escritório), sem MCPs nem instruções de projeto
      ? ['-s', '--no-ask-user', '--available-tools=nenhuma', '--disable-builtin-mcps', '--no-custom-instructions', ...(usaModelo ? [`--model=${model}`] : [])]
      : ['--input-format', 'stream-json', '--output-format', 'stream-json', ...(usaModelo ? [`--model=${model}`] : [])];
    const env = { ...process.env };
    delete env.GITHUB_TOKEN; delete env.GH_TOKEN; delete env.GEMINI_API_KEY; // usar o login da assinatura, não chaves soltas
    const child = spawn(CLI[provider].cmd, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${CLI[provider].nome} demorou demais para responder`)); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: semAnsi(out), err: semAnsi(err) }); });
    child.stdin.end(provider === 'agy' ? JSON.stringify({ event: 'user', message: { content: input } }) + '\n' : input);
  });
}

/** Extrai o texto da resposta de cada CLI. */
function textoCli(provider, out) {
  if (provider === 'copilot') return out.trim();
  let ultimo = '';
  for (const linha of out.split('\n')) {
    let ev; try { ev = JSON.parse(linha.trim()); } catch { continue; }
    const t = ev.result?.response ?? ev.response ?? (typeof ev.result === 'string' ? ev.result : undefined) ?? ev.text ?? ev.message?.content;
    if ((ev.event ?? ev.type) === 'result' && typeof t === 'string') ultimo = t;
  }
  return ultimo.trim(); // nunca devolve o fluxo cru: resposta vazia vira erro/nova tentativa
}

/** Roda um comando curto (--version, models) e devolve a saída. */
function runCurto(cmd: string, args: string[]): Promise<Saida> {
  return new Promise((resolve, reject) => {
    const ch = spawn(cmd, args, { shell: true, windowsHide: true });
    let out = '';
    const t = setTimeout(() => { ch.kill(); reject(new Error('timeout')); }, 20000);
    ch.stdout.on('data', (d) => (out += d));
    ch.on('error', (e) => { clearTimeout(t); reject(e); });
    ch.on('close', (code) => { clearTimeout(t); resolve({ code, out: semAnsi(out) }); });
  });
}

// O app pode ter sido aberto antes da CLI ser instalada (o Windows só atualiza o PATH ao reabrir o Explorer):
// por isso também procuramos nas pastas onde cada CLI costuma ficar.
function candidatos(provider) {
  const local = process.env.LOCALAPPDATA || '', roaming = process.env.APPDATA || '', home = process.env.USERPROFILE || '';
  const nomes = provider === 'agy' ? ['agy.exe', 'agy.cmd'] : ['copilot.cmd', 'copilot.exe'];
  const pastas = provider === 'agy'
    ? [path.join(local, 'agy', 'bin'), path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(home, '.local', 'bin')]
    : [path.join(roaming, 'npm'), path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(local, 'Programs', 'GitHub Copilot')];
  return pastas.flatMap((d) => nomes.map((n) => path.join(d, n))).filter((f) => f && fs.existsSync(f)).map((f) => `"${f}"`);
}

async function checkCli(provider) {
  const c = providers[provider];
  if (c.available || Date.now() - c.checkedAt < 2 * 60 * 1000) return;
  c.checkedAt = Date.now();
  for (const cmd of [CLI[provider].cmd, ...candidatos(provider)]) {
    try {
      const r = await runCurto(cmd, ['--version']);
      if (r.code === 0 && /\d/.test(r.out)) { CLI[provider].cmd = cmd; c.available = true; c.version = r.out.trim().split('\n')[0]; break; }
    } catch { /* tenta o próximo */ }
  }
  if (c.available && provider === 'agy' && !c.models.length) {
    try {
      const r = await runCurto(CLI.agy.cmd, ['models']);
      c.models = r.out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((m) => /^[a-z0-9][a-z0-9._-]{2,60}$/i.test(m) && /gemini/i.test(m)).slice(0, 12);
    } catch { /* usa só o padrão */ }
  }
}

async function cliLoop({ agent, provider, model, system, messages, tools, onTool, maxTurns = MAX_TURNS }) {
  const instr = `${system}${protocolo(tools)}\n\nVocê NÃO deve usar ferramentas próprias (arquivos, terminal, web): use somente o bloco acao do escritório, se houver, ou responda em texto.`;
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  let nudges = 0, vazias = 0;
  for (let turn = 0; turn < maxTurns; turn++) {
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${provider}:${model} (passo ${turn + 1})`);
    podar(transcript);
    const prompt = `[INSTRUÇÕES DO SISTEMA]\n${instr}\n[FIM DAS INSTRUÇÕES DO SISTEMA]\n\n${transcript.join('\n\n')}\n\n[Responda agora como ${agent.name}.]`;
    let res;
    try { res = await runCli(provider, model, prompt); } catch (e) {
      if (e.code === 'ENOENT') throw new Error(`${CLI[provider].nome} não está instalado`);
      throw e;
    }
    console.log(`[ia] ${agent.name} ← ${provider} ${res.code === 0 ? 'ok' : 'erro ' + res.code} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const texto = textoCli(provider, res.out);
    for (const l of res.out.split('\n')) { let ev; try { ev = JSON.parse(l.trim()); } catch { continue; } if (ev.rate_limit_info || ev.quota || ev.usage) amostra(provider, ev); }
    if (res.code === 0 && texto) registrarUso(provider, 0);
    if (res.code === 0 && !texto && vazias < 2) {
      // o modelo tentou usar ferramentas nativas (negadas) e não respondeu: pede de novo, só com o protocolo
      vazias++;
      console.log(`[ia] ${agent.name}: resposta vazia de ${provider}, tentando de novo (${vazias}/2)`);
      transcript.push('[SISTEMA]\nSua resposta veio vazia porque você tentou usar ferramentas próprias, que estão desligadas. Responda agora SOMENTE com o bloco acao da ferramenta do escritório que você precisa, ou com o resultado final em texto.');
      continue;
    }
    if (res.code !== 0 || !texto) {
      const msg = (res.err || res.out || 'sem resposta').trim().slice(0, 300);
      if (/log ?in|login|authenticat|sign in|not recognized|não reconhecido/i.test(msg)) throw new Error(`${CLI[provider].nome} não está logado: rode "${CLI[provider].cmd}" no terminal e entre na conta`);
      if (/limit|quota|rate|usage|premium/i.test(msg)) throw new Error(`Limite do ${CLI[provider].nome} atingido: ${msg}`);
      throw new Error(`${CLI[provider].nome}: ${msg}`);
    }
    const ex = extrairAcao(texto);
    const acao = ex?.acao;
    if (!acao?.ferramenta && tools?.length && nudges < 3 && texto.length < 900 && /(^|\n)\s*(vou|vamos|irei|primeiro|agora|a seguir|em seguida)\b/i.test(texto.slice(0, 300))) {
      // o modelo só narrou a intenção em vez de chamar a ferramenta: cutuca para agir (ou entregar o resultado)
      nudges++;
      console.log(`[ia] ${agent.name}: só descreveu a intenção, pedindo para agir (${nudges}/3)`);
      transcript.push(`[VOCÊ]\n${texto.slice(0, 400)}`, '[SISTEMA]\nVocê só descreveu o que pretende fazer, sem chamar nada. Responda agora SOMENTE com o bloco acao da próxima ferramenta. Se já terminou, entregue o resultado final completo, sem prometer próximos passos.');
      continue;
    }
    if (!acao?.ferramenta) { if (/ferramenta/i.test(texto)) console.log(`[ia] ${agent.name}: resposta final menciona ferramenta: ${texto.slice(0, 240).replace(/\s+/g, ' ')}`); return texto.replace(/```acao[\s\S]*?```/g, '').trim() || '(sem resposta)'; }
    console.log(`[ia] ${agent.name} usou: ${acao.ferramenta}`);
    let out;
    try { out = await onTool(acao.ferramenta, acao.args ?? {}); } catch (e) { out = `Erro: ${e.message}`; }
    transcript.push(`[VOCÊ]\n${ex.bloco}`, `[RESULTADO DE ${acao.ferramenta}]\n${out}`);
  }
  return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
}

/** Teste rápido de um cérebro de linha de comando (usado pela tela de configurações). */
export async function testarCerebro(spec) {
  const r = resolveSpec(spec);
  if (r.mock) return { ok: true, saida: '(simulação)', ms: 0 };
  const t0 = Date.now();
  try {
    if (r.provider === 'copilot' || r.provider === 'agy') {
      const res = await runCli(r.provider, r.model, 'Responda só com a palavra: ok', 3 * 60 * 1000);
      return { ok: res.code === 0 && !!textoCli(r.provider, res.out), saida: textoCli(r.provider, res.out).slice(0, 300), erro: res.err.trim().slice(0, 400), codigo: res.code, bruto: res.out.split('\n').filter((l) => !/"init"/.test(l)).join('\n').slice(-2500), ms: Date.now() - t0 };
    }
    return { ok: false, erro: 'Esse teste é só para Copilot e Antigravity' };
  } catch (e) { return { ok: false, erro: e.message, ms: Date.now() - t0 }; }
}

/** POST JSON com node:https (sem o limite de 10 s de conexão do fetch do Node) e novas tentativas em falha de rede. */
async function postJson(url, headers, body, { timeout = 60000, tentativas = 3 } = {}): Promise<RespostaJson> {
  const data = Buffer.from(JSON.stringify(body));
  let ultimo;
  for (let t = 1; t <= tentativas; t++) {
    try {
      return await new Promise<RespostaJson>((resolve, reject) => {
        const req = https.request(url, {
          method: 'POST',
          family: 4, // IPv4: evita travar tentando IPv6
          headers: { 'content-type': 'application/json', 'content-length': data.length, ...headers },
          timeout,
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const txt = Buffer.concat(chunks).toString('utf8');
            let json = {};
            try { json = JSON.parse(txt); } catch {}
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json });
          });
          res.on('error', reject);
        });
        req.on('timeout', () => req.destroy(new Error(`sem resposta em ${timeout / 1000} s`)));
        req.on('error', reject);
        req.end(data);
      });
    } catch (e) {
      ultimo = e;
      console.error(`[transcrição] tentativa ${t} falhou: ${e.code ?? ''} ${e.message}`);
      if (t < tentativas) await new Promise((r) => setTimeout(r, 600 * t));
    }
  }
  throw new Error(`não consegui falar com o Gemini (${ultimo?.code ?? ultimo?.message})`);
}

/** Transcreve um áudio curto (fala do dono pelo microfone) usando o Gemini. */
export async function transcribe(buf, mime = 'audio/wav') {
  if (!GEMINI_KEY) throw new Error('Para usar o microfone, coloque GEMINI_API_KEY no .env (a transcrição usa o Gemini)');
  if (!buf?.length) throw new Error('Áudio vazio');
  const model = process.env.GEMINI_STT_MODEL || GEMINI_BRACO;
  const t0 = Date.now();
  const r = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': GEMINI_KEY }, {
    contents: [{ parts: [
      { inline_data: { mime_type: mime.split(';')[0], data: Buffer.from(buf).toString('base64') } },
      { text: 'Transcreva exatamente o que foi falado neste áudio, em português do Brasil, com pontuação. Responda só com a transcrição, sem comentários nem aspas. Se não houver fala humana, responda com nada.' },
    ] }],
    generationConfig: { temperature: 0 },
  });
  if (!r.ok) throw new Error(`Gemini (transcrição): ${r.json.error?.message ?? r.status}`);
  const texto = (r.json.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  console.log(`[transcrição] ${Math.round(buf.length / 1024)} KB em ${Date.now() - t0} ms: ${texto.slice(0, 60)}`);
  const limpo = texto.replace(/<[^>]*>|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^[\d:\s.]*$/.test(limpo) ? '' : limpo;
}
