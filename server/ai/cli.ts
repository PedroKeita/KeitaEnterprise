// Copilot and Antigravity (agy) via the command line, with the same ```acao``` protocol as Claude.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';
import { MAX_TURNS, CLAUDE_DIR, CLI, stripAnsi, providers, prune } from './common.ts';
import { recordUsage, sample } from './quota.ts';
import { extractAction, protocol } from './claude.ts';

// ---------- Copilot (GitHub) and Antigravity "agy" (Gemini from the Google plan) via the command line ----------
// Same scheme as Claude: the prompt goes through stdin, the CLI gets no permission to touch anything
// (cwd is an empty folder and unanswered permission requests are denied) and the office tools
// become the ```acao``` protocol.
export function runCli(provider, model, input, timeoutMs = 10 * 60 * 1000): Promise<Output> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const usesModel = model && model !== 'default';
    const args = provider === 'copilot'
      // no native Copilot tools (it only uses the office acao protocol), no MCPs and no project instructions
      ? ['-s', '--no-ask-user', '--available-tools=nenhuma', '--disable-builtin-mcps', '--no-custom-instructions', ...(usesModel ? [`--model=${model}`] : [])]
      : ['--input-format', 'stream-json', '--output-format', 'stream-json', ...(usesModel ? [`--model=${model}`] : [])];
    const env = { ...process.env };
    delete env.GITHUB_TOKEN; delete env.GH_TOKEN; delete env.GEMINI_API_KEY; // use the subscription login, not loose keys
    const child = spawn(CLI[provider].cmd, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${CLI[provider].nome} took too long to answer`)); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: stripAnsi(out), err: stripAnsi(err) }); });
    child.stdin.end(provider === 'agy' ? JSON.stringify({ event: 'user', message: { content: input } }) + '\n' : input);
  });
}

/** Extracts the answer text from each CLI. */
export function cliText(provider, out) {
  if (provider === 'copilot') return out.trim();
  let lastOne = '';
  for (const textLine of out.split('\n')) {
    let ev; try { ev = JSON.parse(textLine.trim()); } catch { continue; }
    const t = ev.result?.response ?? ev.response ?? (typeof ev.result === 'string' ? ev.result : undefined) ?? ev.text ?? ev.message?.content;
    if ((ev.event ?? ev.type) === 'result' && typeof t === 'string') lastOne = t;
  }
  return lastOne.trim(); // never returns the raw stream: an empty answer becomes an error/retry
}

/** Runs a short command (--version, models) and returns the output. */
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

// The app may have been opened before the CLI was installed (Windows only updates PATH when Explorer reopens):
// so we also look in the folders where each CLI usually lives.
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
    } catch { /* try the next one */ }
  }
  if (c.available && provider === 'agy' && !c.models.length) {
    try {
      const r = await runShort(CLI.agy.cmd, ['models']);
      c.models = r.out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((m) => /^[a-z0-9][a-z0-9._-]{2,60}$/i.test(m) && /gemini/i.test(m)).slice(0, 12);
    } catch { /* use only the default */ }
  }
}

export async function cliLoop({ agent, provider, model, system, messages, tools, onTool, maxTurns = MAX_TURNS }) {
  const instr = `${system}${protocol(tools)}\n\nYou must NOT use your own tools (files, terminal, web): use only the office acao block, if any, or answer in text.`;
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MESSAGE FOR YOU' : 'YOU'}]\n${m.content}`);
  let nudges = 0, empties = 0;
  for (let turn = 0; turn < maxTurns; turn++) {
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${provider}:${model} (step ${turn + 1})`);
    await prune(transcript);
    const prompt = `[SYSTEM INSTRUCTIONS]\n${instr}\n[END OF SYSTEM INSTRUCTIONS]\n\n${transcript.join('\n\n')}\n\n[Answer now as ${agent.name}.]`;
    let res;
    try { res = await runCli(provider, model, prompt); } catch (e) {
      if (e.code === 'ENOENT') throw new Error(`${CLI[provider].nome} is not installed`);
      throw e;
    }
    console.log(`[ia] ${agent.name} ← ${provider} ${res.code === 0 ? 'ok' : 'error ' + res.code} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const textValue = cliText(provider, res.out);
    for (const l of res.out.split('\n')) { let ev; try { ev = JSON.parse(l.trim()); } catch { continue; } if (ev.rate_limit_info || ev.quota || ev.usage) sample(provider, ev); }
    if (res.code === 0 && textValue) recordUsage(provider, 0);
    if (res.code === 0 && !textValue && empties < 2) {
      // the model tried native tools (denied) and did not answer: ask again, protocol only
      empties++;
      console.log(`[ia] ${agent.name}: empty answer from ${provider}, trying again (${empties}/2)`);
      transcript.push('[SYSTEM]\nYour answer came back empty because you tried to use your own tools, which are turned off. Answer now ONLY with the acao block of the office tool you need, or with the final result in text.');
      continue;
    }
    if (res.code !== 0 || !textValue) {
      const msg = (res.err || res.out || 'no answer').trim().slice(0, 300);
      if (/log ?in|login|authenticat|sign in|not recognized|não reconhecido/i.test(msg)) throw new Error(`${CLI[provider].nome} is not logged in: run "${CLI[provider].cmd}" in the terminal and sign in`);
      if (/limit|quota|rate|usage|premium/i.test(msg)) throw new Error(`${CLI[provider].nome} limit reached: ${msg}`);
      throw new Error(`${CLI[provider].nome}: ${msg}`);
    }
    const ex = extractAction(textValue);
    const action = ex?.acao;
    if (!action?.ferramenta && tools?.length && nudges < 3 && textValue.length < 900 && /(^|\n)\s*(vou|vamos|irei|primeiro|agora|a seguir|em seguida|i will|i'll|let me|first|now|next)\b/i.test(textValue.slice(0, 300))) {
      // the model only narrated its intent instead of calling the tool: nudge it to act (or deliver the result)
      nudges++;
      console.log(`[ia] ${agent.name}: only described its intent, asking it to act (${nudges}/3)`);
      transcript.push(`[YOU]\n${textValue.slice(0, 400)}`, '[SYSTEM]\nYou only described what you plan to do, without calling anything. Answer now ONLY with the acao block of the next tool. If you are already done, deliver the complete final result, without promising next steps.');
      continue;
    }
    if (!action?.ferramenta) { if (/ferramenta/i.test(textValue)) console.log(`[ia] ${agent.name}: final answer mentions a tool: ${textValue.slice(0, 240).replace(/\s+/g, ' ')}`); return textValue.replace(/```acao[\s\S]*?```/g, '').trim() || '(no answer)'; }
    console.log(`[ia] ${agent.name} used: ${action.ferramenta}`);
    let out;
    try { out = await onTool(action.ferramenta, action.args ?? {}); } catch (e) { out = `Error: ${e.message}`; }
    transcript.push(`[YOU]\n${ex.bloco}`, `[RESULT OF ${action.ferramenta}]\n${out}`);
  }
  return 'I stopped here because I hit the step limit for this task.';
}

/** Quick test of a command-line brain (used by the settings screen). */
