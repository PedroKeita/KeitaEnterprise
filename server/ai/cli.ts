// Copilot e Antigravity (agy) via linha de comando, com o mesmo protocolo ```acao``` do Claude.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { MAX_TURNS, CLAUDE_DIR, CLI, stripAnsi, providers, prune } from './common.ts';
import { recordUsage, sample } from './quota.ts';
import { extractAction, protocol } from './claude.ts';

// ---------- Copilot (GitHub) e Antigravity "agy" (Gemini do plano Google) via linha de comando ----------
// Mesmo esquema do Claude: o prompt vai pelo stdin, a CLI não recebe permissão para mexer em nada
// (cwd é uma pasta vazia e pedidos de permissão sem resposta são negados) e as ferramentas do escritório
// viram o protocolo ```acao```.
export function runCli(provider, model, input, timeoutMs = 10 * 60 * 1000): Promise<Output> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const usesModel = model && model !== 'default';
    const args = provider === 'copilot'
      // sem nenhuma ferramenta nativa do Copilot (ele só usa o protocolo acao do escritório), sem MCPs nem instruções de projeto
      ? ['-s', '--no-ask-user', '--available-tools=nenhuma', '--disable-builtin-mcps', '--no-custom-instructions', ...(usesModel ? [`--model=${model}`] : [])]
      : ['--input-format', 'stream-json', '--output-format', 'stream-json', ...(usesModel ? [`--model=${model}`] : [])];
    const env = { ...process.env };
    delete env.GITHUB_TOKEN; delete env.GH_TOKEN; delete env.GEMINI_API_KEY; // usar o login da assinatura, não chaves soltas
    const child = spawn(CLI[provider].cmd, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${CLI[provider].nome} demorou demais para responder`)); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: stripAnsi(out), err: stripAnsi(err) }); });
    child.stdin.end(provider === 'agy' ? JSON.stringify({ event: 'user', message: { content: input } }) + '\n' : input);
  });
}

/** Extrai o texto da resposta de cada CLI. */
export function cliText(provider, out) {
  if (provider === 'copilot') return out.trim();
  let lastOne = '';
  for (const textLine of out.split('\n')) {
    let ev; try { ev = JSON.parse(textLine.trim()); } catch { continue; }
    const t = ev.result?.response ?? ev.response ?? (typeof ev.result === 'string' ? ev.result : undefined) ?? ev.text ?? ev.message?.content;
    if ((ev.event ?? ev.type) === 'result' && typeof t === 'string') lastOne = t;
  }
  return lastOne.trim(); // nunca devolve o fluxo cru: resposta vazia vira erro/nova tentativa
}

/** Roda um comando curto (--version, models) e devolve a saída. */
export function runShort(cmd: string, args: string[]): Promise<Output> {
  return new Promise((resolve, reject) => {
    const ch = spawn(cmd, args, { shell: true, windowsHide: true });
    let out = '';
    const t = setTimeout(() => { ch.kill(); reject(new Error('timeout')); }, 20000);
    ch.stdout.on('data', (d) => (out += d));
    ch.on('error', (e) => { clearTimeout(t); reject(e); });
    ch.on('close', (code) => { clearTimeout(t); resolve({ code, out: stripAnsi(out) }); });
  });
}

// O app pode ter sido aberto antes da CLI ser instalada (o Windows só atualiza o PATH ao reabrir o Explorer):
// por isso também procuramos nas pastas onde cada CLI costuma ficar.
export function candidateList(provider) {
  const local = process.env.LOCALAPPDATA || '', roaming = process.env.APPDATA || '', home = process.env.USERPROFILE || '';
  const nameList = provider === 'agy' ? ['agy.exe', 'agy.cmd'] : ['copilot.cmd', 'copilot.exe'];
  const folders = provider === 'agy'
    ? [path.join(local, 'agy', 'bin'), path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(home, '.local', 'bin')]
    : [path.join(roaming, 'npm'), path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(local, 'Programs', 'GitHub Copilot')];
  return folders.flatMap((d) => nameList.map((n) => path.join(d, n))).filter((f) => f && fs.existsSync(f)).map((f) => `"${f}"`);
}

export async function checkCli(provider) {
  const c = providers[provider];
  if (c.available || Date.now() - c.checkedAt < 2 * 60 * 1000) return;
  c.checkedAt = Date.now();
  for (const cmd of [CLI[provider].cmd, ...candidateList(provider)]) {
    try {
      const r = await runShort(cmd, ['--version']);
      if (r.code === 0 && /\d/.test(r.out)) { CLI[provider].cmd = cmd; c.available = true; c.version = r.out.trim().split('\n')[0]; break; }
    } catch { /* tenta o próximo */ }
  }
  if (c.available && provider === 'agy' && !c.models.length) {
    try {
      const r = await runShort(CLI.agy.cmd, ['models']);
      c.models = r.out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((m) => /^[a-z0-9][a-z0-9._-]{2,60}$/i.test(m) && /gemini/i.test(m)).slice(0, 12);
    } catch { /* usa só o padrão */ }
  }
}

export async function cliLoop({ agent, provider, model, system, messages, tools, onTool, maxTurns = MAX_TURNS }) {
  const instr = `${system}${protocol(tools)}\n\nVocê NÃO deve usar ferramentas próprias (arquivos, terminal, web): use somente o bloco acao do escritório, se houver, ou responda em texto.`;
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  let nudges = 0, empties = 0;
  for (let turn = 0; turn < maxTurns; turn++) {
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${provider}:${model} (passo ${turn + 1})`);
    await prune(transcript);
    const prompt = `[INSTRUÇÕES DO SISTEMA]\n${instr}\n[FIM DAS INSTRUÇÕES DO SISTEMA]\n\n${transcript.join('\n\n')}\n\n[Responda agora como ${agent.name}.]`;
    let res;
    try { res = await runCli(provider, model, prompt); } catch (e) {
      if (e.code === 'ENOENT') throw new Error(`${CLI[provider].nome} não está instalado`);
      throw e;
    }
    console.log(`[ia] ${agent.name} ← ${provider} ${res.code === 0 ? 'ok' : 'erro ' + res.code} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const textValue = cliText(provider, res.out);
    for (const l of res.out.split('\n')) { let ev; try { ev = JSON.parse(l.trim()); } catch { continue; } if (ev.rate_limit_info || ev.quota || ev.usage) sample(provider, ev); }
    if (res.code === 0 && textValue) recordUsage(provider, 0);
    if (res.code === 0 && !textValue && empties < 2) {
      // o modelo tentou usar ferramentas nativas (negadas) e não respondeu: pede de novo, só com o protocolo
      empties++;
      console.log(`[ia] ${agent.name}: resposta vazia de ${provider}, tentando de novo (${empties}/2)`);
      transcript.push('[SISTEMA]\nSua resposta veio vazia porque você tentou usar ferramentas próprias, que estão desligadas. Responda agora SOMENTE com o bloco acao da ferramenta do escritório que você precisa, ou com o resultado final em texto.');
      continue;
    }
    if (res.code !== 0 || !textValue) {
      const msg = (res.err || res.out || 'sem resposta').trim().slice(0, 300);
      if (/log ?in|login|authenticat|sign in|not recognized|não reconhecido/i.test(msg)) throw new Error(`${CLI[provider].nome} não está logado: rode "${CLI[provider].cmd}" no terminal e entre na conta`);
      if (/limit|quota|rate|usage|premium/i.test(msg)) throw new Error(`Limite do ${CLI[provider].nome} atingido: ${msg}`);
      throw new Error(`${CLI[provider].nome}: ${msg}`);
    }
    const ex = extractAction(textValue);
    const action = ex?.acao;
    if (!action?.ferramenta && tools?.length && nudges < 3 && textValue.length < 900 && /(^|\n)\s*(vou|vamos|irei|primeiro|agora|a seguir|em seguida)\b/i.test(textValue.slice(0, 300))) {
      // o modelo só narrou a intenção em vez de chamar a ferramenta: cutuca para agir (ou entregar o resultado)
      nudges++;
      console.log(`[ia] ${agent.name}: só descreveu a intenção, pedindo para agir (${nudges}/3)`);
      transcript.push(`[VOCÊ]\n${textValue.slice(0, 400)}`, '[SISTEMA]\nVocê só descreveu o que pretende fazer, sem chamar nada. Responda agora SOMENTE com o bloco acao da próxima ferramenta. Se já terminou, entregue o resultado final completo, sem prometer próximos passos.');
      continue;
    }
    if (!action?.ferramenta) { if (/ferramenta/i.test(textValue)) console.log(`[ia] ${agent.name}: resposta final menciona ferramenta: ${textValue.slice(0, 240).replace(/\s+/g, ' ')}`); return textValue.replace(/```acao[\s\S]*?```/g, '').trim() || '(sem resposta)'; }
    console.log(`[ia] ${agent.name} usou: ${action.ferramenta}`);
    let out;
    try { out = await onTool(action.ferramenta, action.args ?? {}); } catch (e) { out = `Erro: ${e.message}`; }
    transcript.push(`[VOCÊ]\n${ex.bloco}`, `[RESULTADO DE ${action.ferramenta}]\n${out}`);
  }
  return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
}

/** Teste rápido de um cérebro de linha de comando (usado pela tela de configurações). */
