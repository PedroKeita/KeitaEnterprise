// Claude (subscription) via the Claude Code CLI: "warm" processes and the loop with the ```acao``` protocol.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { MAX_TURNS, CLAUDE_CMD, CLAUDE_DIR, providers, prune } from './common.ts';
import { usageInfo, recordUsage, recordLimit, sample } from './quota.ts';
import { candidateList } from './cli.ts';

/** Runs Claude Code (claude -p) and returns the output. The text goes through stdin to avoid quoting issues. */
export function runClaude(args: string[], input = '', timeoutMs = 5 * 60 * 1000): Promise<Output> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // makes sure it uses the Pro subscription, not an API key
    const child = spawn(CLAUDE_CMD, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude took too long to answer')); }, timeoutMs);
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

// ---------- Claude (Pro plan) via Claude Code ----------
// Claude Code runs without any tools of its own (it does not touch files on the PC).
// The office tools become a simple text protocol: Claude answers with
// an ```acao {json}``` block when it wants to use one, and the office returns the result.
/** Finds the tool request in the answer: an ```acao block, a ```json block or bare JSON (Copilot often answers like that). */
export function extractAction(textValue) {
  const t = String(textValue ?? '');
  const fenced = t.match(/```(?:acao|json)?\s*(\{[\s\S]*?\})\s*```/);
  const candidates = fenced ? [[fenced[1], fenced[0]]] : [];
  const loose = t.trim();
  if (/^\{[\s\S]*\}$/.test(loose)) candidates.push([loose, loose]);
  // request JSON in the middle of text: find the '{' before "ferramenta" and match the braces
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
    try { const a = JSON.parse(json); if (a?.ferramenta) return { acao: a, bloco: block }; } catch { /* not a request */ }
  }
  return null;
}

export function protocol(tools) {
  if (!tools?.length) return '';
  return `\n\n# Office tools
You have no native tools. To use an office tool, answer ONLY with a block like this (one action per answer):
\`\`\`acao
{"ferramenta": "name", "args": { ... }}
\`\`\`
You will receive the result and can continue. When you are done, answer normally, without an acao block.

Available tools:
${tools.map((t) => `- ${t.name}: ${t.description}\n  args: ${JSON.stringify(t.input_schema.properties)}`).join('\n')}`;
}

// Options for Claude Code to start fast: no MCP, skills, hooks, native tools and no session saving.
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
    // --safe-mode + no user config: does not load CLAUDE.md, rules, skills and plugins (~15k -> ~1k tokens per call)
    '--safe-mode', '--setting-sources', 'project,local',
    '--disable-slash-commands', '--no-session-persistence', ...(effort ? ['--effort', effort] : [])];
}

// ---------- "Warm" Claude Code ----------
// Starting Claude Code takes a few seconds. To avoid waiting on every message, we keep processes already open,
// idle and waiting for the next question (stream-json mode). Each process answers ONCE and is replaced by
// a new one in the background, so no conversation leaks into another.
export const WARM_PER_KEY = Number(process.env.CLAUDE_AQUECIDOS || 2); // ready processes per model/effort
export const WARM_IDLE_MS = 30 * 60 * 1000; // unused for 30 min: closes the processes of that kind
export const warm = new Map(); // "model|effort" -> { ready: [proc], lastUse }
export let warmBroken = false;
export const GENERIC_SYS = 'You are an employee of "Keita Enterprise". Each message carries a [SYSTEM INSTRUCTIONS] block ' +
  'that defines who you are and how to act: follow it as if it were your system prompt, with top priority, ' +
  'and answer only as the indicated character.';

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
    if (proc.waiter) { proc.waiter.reject(e ?? new Error(proc.err.trim().slice(0, 300) || 'Claude Code closed before answering')); proc.waiter = null; }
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
  try { p.child.stdin.end(); } catch { /* already closed */ }
  setTimeout(() => { if (!p.dead) try { p.child.kill(); } catch { /* ok */ } }, 5000);
}

/** Asks an already open Claude Code for an answer. Returns the same format as runClaude. */
export async function runClaudeWarm(model, effort, system, prompt, timeoutMs = 5 * 60 * 1000) {
  const key = `${model}|${effort ?? ''}`;
  if (!warm.has(key)) warm.set(key, { ready: [], lastUse: 0 });
  const slot = warm.get(key);
  slot.lastUse = Date.now();
  slot.ready = slot.ready.filter((p) => !p.dead);
  const proc = slot.ready.shift() ?? spawnWarm(model, effort);
  setTimeout(() => refillWarm(key), 200); // prepares the next one already
  const text = `[SYSTEM INSTRUCTIONS]\n${system}\n[END OF SYSTEM INSTRUCTIONS]\n\n${prompt}`;
  const result = new Promise<any>((resolve, reject) => {
    proc.waiter = { resolve, reject };
    if (proc.dead) reject(new Error(proc.err.trim().slice(0, 300) || 'Claude Code closed before answering'));
  });
  proc.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
  let timer;
  try {
    const ev = await Promise.race([result, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Claude took too long to answer')), timeoutMs); })]);
    return { code: ev.is_error ? 1 : 0, out: JSON.stringify(ev), err: proc.err };
  } finally {
    clearTimeout(timer);
    closeProc(proc);
  }
}

// closes processes of kinds nobody has used in a long time
setInterval(() => {
  for (const [key, slot] of warm) {
    if (Date.now() - slot.lastUse > WARM_IDLE_MS) { slot.ready.forEach(closeProc); warm.delete(key); }
  }
}, 60 * 1000).unref();
// shuts the processes down together with the server
for (const sig of ['exit', 'SIGINT', 'SIGTERM']) {
  process.on(sig, () => { for (const slot of warm.values()) slot.ready.forEach((p) => { try { p.child.kill(); } catch { /* ok */ } }); if (sig !== 'exit') process.exit(0); });
}
/** Keeps the most used kinds ready (chat and the bosses' tasks). */
export function prewarmClaude() {
  if (!providers.claude.available) return;
  for (const key of ['sonnet|low', 'sonnet|medium']) {
    if (!warm.has(key)) warm.set(key, { ready: [], lastUse: Date.now() });
    refillWarm(key);
  }
}

export async function claudeLoop({ agent, model, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }) {
  if (web) system += '\n\nYou CAN search the internet with the native WebSearch and WebFetch tools. Use them to find current information; check the date and source of every fact.';
  const sysFile = path.join(CLAUDE_DIR, `sistema-${agent.id}-${Date.now()}.txt`);
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(sysFile, system + protocol(tools), 'utf8');
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MESSAGE FOR YOU' : 'YOU'}]\n${m.content}`);
  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const t0 = Date.now();
      console.log(`[ia] ${agent.name} → claude:${model} (step ${turn + 1})`);
      await prune(transcript);
      const prompt = transcript.join('\n\n') + `\n\n[Answer now as ${agent.name}.]`;
      const limit = web || effort !== 'low' ? 12 * 60 * 1000 : 5 * 60 * 1000; // high reasoning and large prompts take longer
      const call = () => (web
        ? runClaude(claudeArgs(model, sysFile, effort, true), prompt, 12 * 60 * 1000) // with web search: its own process (the warm one has no tools)
        : warmBroken || !fastFlags
        ? runClaude(claudeArgs(model, sysFile, effort), prompt, limit)
        : runClaudeWarm(model, effort, system + protocol(tools), prompt, limit).catch((e) => {
          console.log(`[ia] warm process failed (${e.message}); using normal mode`);
          if (/unknown option|error: option|input-format/i.test(e.message)) warmBroken = true;
          return runClaude(claudeArgs(model, sysFile, effort), prompt, limit);
        })
      ).catch((e) => {
        if (e.code === 'ENOENT') throw new Error('Claude Code is not installed (install Claude Code and log in under Connections)');
        throw e;
      });
      let res = await call();
      if (fastFlags && res.code !== 0 && /unknown option|error: option|invalid/i.test(res.err)) {
        console.log('[ia] old Claude Code: using compatibility mode (update with: claude update)');
        fastFlags = false;
        res = await call();
      }
      let data = null;
      try { data = JSON.parse(res.out.trim().split('\n').pop()); } catch { /* no JSON came back */ }
      const textArg = (data?.result ?? '').toString();
      if (res.code === 0 && data && !data.is_error) { const u = data.usage ?? {}; recordUsage('claude', (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)); }
      console.log(`[ia] ${agent.name} ← claude ${res.code === 0 ? 'ok' : 'error ' + res.code} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (res.code !== 0 || !data || data.is_error) {
        const msg = (textArg || res.err || res.out).trim().slice(0, 300);
        if (/log ?in|login|authenticat|não reconhecido|not recognized/i.test(msg)) {
          throw new Error('Claude Code is not logged in or installed: log in under Connections > Subscriptions');
        }
        if (/limit|quota|usage/i.test(msg)) throw new Error(`Pro plan limit reached: ${msg}`);
        throw new Error(`Claude: ${msg || 'unknown error'}`);
      }
      const ex = extractAction(textArg);
      const action = ex?.acao;
      if (!action?.ferramenta) return textArg.replace(/```acao[\s\S]*?```/g, '').trim() || '(no answer)';
      console.log(`[ia] ${agent.name} used: ${action.ferramenta}`);
      let out;
      try { out = await onTool(action.ferramenta, action.args ?? {}); } catch (e) { out = `Error: ${e.message}`; }
      transcript.push(`[YOU]\n${ex.bloco}`, `[RESULT OF ${action.ferramenta}]\n${out}`);
    }
    return 'I stopped here because I hit the step limit for this task.';
  } finally {
    fs.rmSync(sysFile, { force: true });
  }
}
