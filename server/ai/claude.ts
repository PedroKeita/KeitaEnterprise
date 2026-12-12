// Claude (assinatura) via Claude Code CLI: processos "aquecidos" e o loop com o protocolo ```acao```.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { MAX_TURNS, CLAUDE_CMD, CLAUDE_DIR, providers, prune } from './common.ts';
import { usageInfo, recordUsage, recordLimit, sample } from './quota.ts';
import { candidateList } from './cli.ts';

/** Roda o Claude Code (claude -p) e devolve a saída. O texto vai pelo stdin para evitar problemas de aspas. */
export function runClaude(args: string[], input = '', timeoutMs = 5 * 60 * 1000): Promise<Output> {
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

export async function checkClaude() {
  const c = providers.claude;
  if (c.available || Date.now() - c.checkedAt < 5 * 60 * 1000) return;
  c.checkedAt = Date.now();
  try {
    const r = await runClaude(['--version'], '', 20000);
    c.available = r.code === 0 && /\d/.test(r.out);
    c.version = r.out.trim();
  } catch { c.available = false; }
  if (c.available && !process.env.KEITA_SAFE_MODE) prewarmClaude();
}

/** Descobre quais modelos estão disponíveis (roda no início e a cada 30s). */

// ---------- Claude (plano Pro) via Claude Code ----------
// O Claude Code roda sem nenhuma ferramenta própria (não mexe em arquivos do PC).
// As ferramentas do escritório viram um protocolo simples em texto: o Claude responde com
// um bloco ```acao {json}``` quando quer usar uma, e o escritório devolve o resultado.
/** Acha o pedido de ferramenta na resposta: bloco ```acao, bloco ```json ou o JSON solto (o Copilot costuma responder assim). */
export function extractAction(textValue) {
  const t = String(textValue ?? '');
  const fenced = t.match(/```(?:acao|json)?\s*(\{[\s\S]*?\})\s*```/);
  const candidates = fenced ? [[fenced[1], fenced[0]]] : [];
  const loose = t.trim();
  if (/^\{[\s\S]*\}$/.test(loose)) candidates.push([loose, loose]);
  // JSON de pedido no meio de um texto: acha o '{' antes de "ferramenta" e fecha as chaves
  const k = t.indexOf('"ferramenta"');
  if (k >= 0 && !fenced) {
    for (let startIdx = t.lastIndexOf('{', k); startIdx >= 0 && startIdx > k - 400; startIdx = t.lastIndexOf('{', startIdx - 1)) {
      let depth = 0, endAt = -1, str = false;
      for (let i = startIdx; i < t.length; i++) {
        const c = t[i];
        if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
        if (c === '"') str = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { endAt = i; break; }
      }
      if (endAt > 0) { candidates.push([t.slice(startIdx, endAt + 1), t.slice(startIdx, endAt + 1)]); break; }
    }
  }
  for (const [json, block] of candidates) {
    try { const a = JSON.parse(json); if (a?.ferramenta) return { acao: a, bloco: block }; } catch { /* não é um pedido */ }
  }
  return null;
}

export function protocol(tools) {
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
export let fastFlags = true;
export function claudeArgs(model, sysFile, effort, web = false) {
  const base = ['-p', '--output-format', 'json', '--model', model, '--system-prompt-file', `"${sysFile}"`];
  const nativeTools = web ? ['--tools', '"WebSearch,WebFetch"', '--allowedTools', '"WebSearch,WebFetch"'] : ['--tools', '""'];
  if (!fastFlags) return [...base, ...(web ? nativeTools.slice(2) : ['--disallowedTools', '"*"'])];
  const mcp = path.join(CLAUDE_DIR, 'mcp-vazio.json');
  const settings = path.join(CLAUDE_DIR, 'config-rapida.json');
  if (!fs.existsSync(mcp)) fs.writeFileSync(mcp, '{"mcpServers":{}}');
  if (!fs.existsSync(settings)) fs.writeFileSync(settings, '{"disableAllHooks":true}');
  return [...base, ...nativeTools, '--strict-mcp-config', '--mcp-config', `"${mcp}"`, '--settings', `"${settings}"`,
    // --safe-mode + sem config do usuário: não carrega CLAUDE.md, regras, skills e plugins (~15k -> ~1k tokens por chamada)
    '--safe-mode', '--setting-sources', 'project,local',
    '--disable-slash-commands', '--no-session-persistence', ...(effort ? ['--effort', effort] : [])];
}

// ---------- Claude Code "aquecido" ----------
// Abrir o Claude Code leva alguns segundos. Para não esperar a cada mensagem, deixamos processos já abertos,
// parados esperando a próxima pergunta (modo stream-json). Cada processo responde UMA vez e é trocado por
// outro novo em segundo plano, então nenhuma conversa vaza para outra.
export const WARM_PER_KEY = Number(process.env.CLAUDE_AQUECIDOS || 2); // processos prontos por modelo/esforço
export const WARM_IDLE_MS = 30 * 60 * 1000; // sem uso por 30 min: fecha os processos daquele tipo
export const warm = new Map(); // "modelo|esforço" -> { ready: [proc], lastUse }
export let warmBroken = false;
export const GENERIC_SYS = 'Você é um funcionário do "Keita Enterprise". Cada mensagem traz um bloco [INSTRUÇÕES DO SISTEMA] ' +
  'que define quem você é e como agir: siga-o como se fosse o seu prompt de sistema, com prioridade máxima, ' +
  'e responda somente como o personagem indicado.';

export function spawnWarm(model, effort) {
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
      if (ev.type === 'rate_limit_event' || ev.rate_limit_info) recordLimit('claude', ev);
      else if (ev.type !== 'assistant' && ev.type !== 'user') sample('claude', ev);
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

export function refillWarm(key) {
  if (warmBroken || !providers.claude.available) return;
  const [model, effort] = key.split('|');
  const slot = warm.get(key);
  slot.ready = slot.ready.filter((p) => !p.dead);
  while (slot.ready.length < WARM_PER_KEY) slot.ready.push(spawnWarm(model, effort || undefined));
}

export function closeProc(p) {
  try { p.child.stdin.end(); } catch { /* já fechado */ }
  setTimeout(() => { if (!p.dead) try { p.child.kill(); } catch { /* ok */ } }, 5000);
}

/** Pede uma resposta a um Claude Code já aberto. Devolve no mesmo formato de runClaude. */
export async function runClaudeWarm(model, effort, system, prompt, timeoutMs = 5 * 60 * 1000) {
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

export async function claudeLoop({ agent, model, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }) {
  if (web) system += '\n\nVocê PODE pesquisar na internet com as ferramentas nativas WebSearch e WebFetch. Use-as para achar informação atual; confira a data e a fonte de cada fato.';
  const sysFile = path.join(CLAUDE_DIR, `sistema-${agent.id}-${Date.now()}.txt`);
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(sysFile, system + protocol(tools), 'utf8');
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const t0 = Date.now();
      console.log(`[ia] ${agent.name} → claude:${model} (passo ${turn + 1})`);
      await prune(transcript);
      const prompt = transcript.join('\n\n') + `\n\n[Responda agora como ${agent.name}.]`;
      const limit = web || effort !== 'low' ? 12 * 60 * 1000 : 5 * 60 * 1000; // raciocínio alto e prompts grandes demoram mais
      const call = () => (web
        ? runClaude(claudeArgs(model, sysFile, effort, true), prompt, 12 * 60 * 1000) // com busca na web: processo próprio (o aquecido não tem ferramentas)
        : warmBroken || !fastFlags
        ? runClaude(claudeArgs(model, sysFile, effort), prompt, limit)
        : runClaudeWarm(model, effort, system + protocol(tools), prompt, limit).catch((e) => {
          console.log(`[ia] processo aquecido falhou (${e.message}); usando o modo normal`);
          if (/unknown option|error: option|input-format/i.test(e.message)) warmBroken = true;
          return runClaude(claudeArgs(model, sysFile, effort), prompt, limit);
        })
      ).catch((e) => {
        if (e.code === 'ENOENT') throw new Error('Claude Code não está instalado (instale o Claude Code e faça login em Conexões)');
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
      const textArg = (data?.result ?? '').toString();
      if (res.code === 0 && data && !data.is_error) { const u = data.usage ?? {}; recordUsage('claude', (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)); }
      console.log(`[ia] ${agent.name} ← claude ${res.code === 0 ? 'ok' : 'erro ' + res.code} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (res.code !== 0 || !data || data.is_error) {
        const msg = (textArg || res.err || res.out).trim().slice(0, 300);
        if (/log ?in|login|authenticat|não reconhecido|not recognized/i.test(msg)) {
          throw new Error('Claude Code não está logado ou instalado: faça login em Conexões → Assinaturas');
        }
        if (/limit|quota|usage/i.test(msg)) throw new Error(`Limite do plano Pro atingido: ${msg}`);
        throw new Error(`Claude: ${msg || 'erro desconhecido'}`);
      }
      const ex = extractAction(textArg);
      const action = ex?.acao;
      if (!action?.ferramenta) return textArg.replace(/```acao[\s\S]*?```/g, '').trim() || '(sem resposta)';
      console.log(`[ia] ${agent.name} usou: ${action.ferramenta}`);
      let out;
      try { out = await onTool(action.ferramenta, action.args ?? {}); } catch (e) { out = `Erro: ${e.message}`; }
      transcript.push(`[VOCÊ]\n${ex.bloco}`, `[RESULTADO DE ${action.ferramenta}]\n${out}`);
    }
    return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
  } finally {
    fs.rmSync(sysFile, { force: true });
  }
}
