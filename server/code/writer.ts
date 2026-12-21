// Code writing by agents, with safety locks:
//  - only inside the app folder (or settings.projetosEscrita), never in secrets, data, dependencies or install scripts;
//  - .ts/.js/.json files are checked (syntax) BEFORE saving: broken code is rejected;
//  - the old file goes to data/backups/codigo/ and each change becomes an "agente: ..." git commit (it can be reverted);
//  - never touches the files that hold these very rules.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKAGED, DATA_DIR } from '../core/paths.ts';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import { hasCapability } from '../team/capabilities.ts';
import { ensureWorkspace, currentWorkspace, remap } from './worktrees.ts';

import type { Recording, Output } from '../core/types.ts';
const APP_ROOT = path.resolve('.');
const APP_HOME = APP_ROOT;
// when installed, the app itself is not editable by agents: only the folders the owner allows
const BACKUPS = path.join(DATA_DIR, 'backups', 'codigo');
const MAX_WRITE = 200 * 1024;
const BLOCKED_DIRS = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'electron', 'desktop', 'scripts', 'build', 'bin', 'obj', '.vs', '.idea']);
const BLOCKED_FILES = /(^\.env)|(\.(pem|key|pfx|p12|crt|bat|cmd|vbs|ps1|sh|exe|dll|lnk)$)|(^package(-lock)?\.json$)|(^\.gitignore$)|(secret)|(credential)|(token)/i;
const GUARDED_FILES = new Set(['server/code/projects.ts', 'server/code/writer.ts', 'server/core/validation.ts', 'server/core/connections.ts', 'server/ai/claudeUsage.ts']);
const EXTENSIONS = new Set(['.ts', '.js', '.mjs', '.cjs', '.css', '.html', '.md', '.json', '.txt']);

/** Departments with the "Write code" capability (V2 / H7). */
export function codeWriters() {
  return state.departments.filter((d) => hasCapability(d, 'write_code', state.settings)).map((d) => d.id);
}
export const canWrite = (agent) => state.settings.codeEditing === true && hasCapability(findDept(agent.departmentId), 'write_code', state.settings);

let queue: Promise<unknown> = Promise.resolve();
/** Runs one write at a time. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p; return p; };

function writeRoots() {
  const extras = Array.isArray(state.settings.projetosEscrita) ? state.settings.projetosEscrita : [];
  return [...(PACKAGED ? [] : [APP_ROOT]), ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolveWrite(relPath) {
  const c = String(relPath ?? '').trim();
  if (!c) throw new Error('Provide the file path.');
  const targetPath = path.isAbsolute(c) ? path.resolve(c) : path.resolve(APP_ROOT, c);
  const rootDir = writeRoots().find((r) => {
    const rel = path.relative(r, targetPath);
    return !rel.startsWith('..') && !path.isAbsolute(rel) && rel !== '';
  });
  if (!rootDir) throw new Error('This path is outside the folders allowed for writing.');
  // the real path (symbolic links) must also stay inside the root
  let parentDir = path.dirname(targetPath);
  while (!fs.existsSync(parentDir) && parentDir !== path.dirname(parentDir)) parentDir = path.dirname(parentDir);
  const realParent = fs.realpathSync(parentDir);
  const realRel = path.relative(fs.realpathSync(rootDir), realParent);
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw new Error('This path leaves the allowed folder.');
  const rel = path.relative(rootDir, targetPath).split(path.sep).join('/');
  const parts = rel.split('/');
  if (parts.some((p) => BLOCKED_DIRS.has(p))) throw new Error(`Folder blocked for writing: ${rel}`);
  if (BLOCKED_FILES.test(parts.at(-1))) throw new Error(`File blocked for writing: ${rel}`);
  if (rootDir === APP_ROOT && GUARDED_FILES.has(rel)) throw new Error(`${rel} holds the safety rules and only the owner edits it.`);
  if (!EXTENSIONS.has(path.extname(targetPath).toLowerCase())) throw new Error(`Extension not allowed: ${path.extname(targetPath) || '(none)'}`);
  return { alvo: targetPath, raiz: rootDir, rel };
}

function run(cmd: string, args: string[], { cwd = APP_ROOT, timeoutMs = 60000, input }: { cwd?: string; timeoutMs?: number; input?: string } = {}): Promise<Output> {
  return new Promise((resolve) => {
    let out = '';
    let ch;
    // only npx needs a shell on Windows; with a shell, arguments with spaces break (e.g. the commit message)
    try { ch = spawn(cmd, args, { cwd, shell: process.platform === 'win32' && cmd === 'npx', windowsHide: true }); } catch (e) { return resolve({ code: -1, out: e.message }); }
    const t = setTimeout(() => { ch.kill(); resolve({ code: -2, out: out + '\n[timed out]' }); }, timeoutMs);
    ch.stdout.on('data', (d) => (out += d));
    ch.stderr.on('data', (d) => (out += d));
    ch.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    ch.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
    if (input != null) ch.stdin.end(input); else ch.stdin.end();
  });
}

/** Checks the syntax of what will be saved. Returns error text, or '' if it is ok. */
async function checkSyntax(rel, bodyText) {
  const ext = path.extname(rel).toLowerCase();
  if (ext === '.json') { try { JSON.parse(bodyText); return ''; } catch (e) { return `Invalid JSON: ${e.message}`; } }
  if (!['.ts', '.js', '.mjs', '.cjs'].includes(ext)) return '';
  const tmp = path.join(os.tmpdir(), `keita-chk-${Date.now()}-${Math.random().toString(36).slice(2)}${ext === '.cjs' ? '.cjs' : ext === '.ts' ? '.mts' : '.mjs'}`);
  fs.writeFileSync(tmp, bodyText, 'utf8');
  try {
    const r = await run(process.execPath, ['--check', tmp], { timeoutMs: 20000 });
    return r.code === 0 ? '' : r.out.replaceAll(tmp, rel).trim().slice(0, 800);
  } finally { fs.rmSync(tmp, { force: true }); }
}

async function commitChange(baseDir, rel, agent, reason) {
  const git = await run('git', ['-C', baseDir, 'rev-parse', '--is-inside-work-tree'], { cwd: baseDir, timeoutMs: 15000 });
  if (git.code !== 0) return 'no git: not committed';
  const msg = `agente: ${agent.name} · ${String(reason || rel).replace(/\s+/g, ' ').slice(0, 90)}`;
  const add = await run('git', ['-C', baseDir, 'add', '--', rel], { cwd: baseDir, timeoutMs: 20000 });
  if (add.code !== 0) return 'git add failed';
  const args = ['-C', baseDir, 'commit', '-q', '-m', msg, '--only', '--', rel];
  let c = await run('git', args, { cwd: baseDir, timeoutMs: 20000 });
  if (c.code !== 0 && /identity|user\.name|user\.email|tell me who you are/i.test(c.out)) {
    // no git identity on this PC: use an identity just for the commit (does not change the config)
    c = await run('git', ['-c', 'user.name=Keita Agents', '-c', 'user.email=agentes@keita.local', ...args], { cwd: baseDir, timeoutMs: 20000 });
  }
  return c.code === 0 ? 'committed' : `not committed: ${c.out.trim().replace(/\s+/g, ' ').slice(0, 160) || 'no changes'}`;
}

async function persist(agent, pathArg, newValue, reasonText) {
  const resolved = resolveWrite(pathArg);
  const rel = resolved.rel;
  // a task writes in its own branch and folder (V2 / O1); the project changes only when the owner approves
  const ws = await ensureWorkspace(resolved.raiz);
  const baseDir = ws ? ws.dir : resolved.raiz;
  const targetFile = ws ? path.join(ws.dir, rel) : resolved.alvo;
  if (Buffer.byteLength(newValue, 'utf8') > MAX_WRITE) throw new Error('File too large (200 KB limit). Split it into smaller files.');
  const errorMsg = await checkSyntax(rel, newValue);
  if (errorMsg) throw new Error(`Did not save ${rel}: syntax error.\n${errorMsg}`);
  const existed = fs.existsSync(targetFile);
  if (existed) {
    const dest = path.join(BACKUPS, new Date().toISOString().replace(/[:.]/g, '-'), rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(targetFile, dest);
  }
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  fs.writeFileSync(targetFile, newValue, 'utf8');
  const git = await commitChange(baseDir, rel, agent, reasonText);
  const textLines = newValue.split('\n').length;
  console.log(`[code] ${agent.name} ${existed ? 'changed' : 'created'} ${rel} (${textLines} lines, ${git})`);
  return { rel, existia: existed, linhas: textLines, git };
}

/** Creates or replaces a whole file. */
export function writeProjectFile(agent, pathArg, fileContent, reasonText): Promise<Recording> {
  return serial(async () => {
    if (!canWrite(agent)) throw new Error('Code editing by agents is turned off in the settings.');
    const r = await persist(agent, pathArg, String(fileContent ?? ''), reasonText);
    return { ...r, aviso: restartNotice(r.rel) };
  });
}

/** Replaces an exact snippet (which must appear ONCE). */
export function editFile(agent, pathArg, old, updated, reasonText): Promise<Recording> {
  return serial(async () => {
    if (!canWrite(agent)) throw new Error('Code editing by agents is turned off in the settings.');
    const { alvo, raiz } = resolveWrite(pathArg);
    const targetFile = remap(raiz, alvo); // the task's own copy, once it has one
    if (!fs.existsSync(targetFile)) throw new Error('The file does not exist. To create it, use escrever_arquivo.');
    const txt = fs.readFileSync(targetFile, 'utf8');
    const a = String(old ?? '');
    if (!a) throw new Error('trecho_antigo is empty.');
    const n = txt.split(a).length - 1;
    if (n === 0) throw new Error('trecho_antigo was not found (check spaces and line breaks with ler_projeto).');
    if (n > 1) throw new Error(`trecho_antigo appears ${n} times: include more surrounding lines to make it unique.`);
    const r = await persist(agent, pathArg, txt.replace(a, () => String(updated ?? '')), reasonText);
    return { ...r, aviso: restartNotice(r.rel) };
  });
}

function restartNotice(rel) {
  if (rel.startsWith('server/')) return 'Server change: only takes effect after the owner restarts the app.';
  if (rel.startsWith('src/') || rel === 'index.html') return 'Interface change: run verificar_projeto with tipo "build" for it to show up.';
  return '';
}

/** Fixed checks (agents do not run free-form commands). */
export function verifyProject(typeName, pathArg) {
  return serial(async () => {
    const APP_ROOT = currentWorkspace(APP_HOME)?.dir ?? APP_HOME; // checks run on the task's branch when it has one
    if (typeName === 'sintaxe') {
      const folders = ['server', 'src'];
      const fileNames = folders.flatMap((p) => {
        const d = path.join(APP_ROOT, p);
        return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.(ts|m?js|cjs)$/.test(f) && !f.endsWith('.d.ts')).map((f) => path.join(d, f)) : [];
      });
      const targetFile = pathArg ? [resolveRead(pathArg, APP_ROOT)] : fileNames;
      if (pathArg && !/\.(ts|m?js|cjs|json)$/i.test(pathArg)) return `No syntax check for ${pathArg} (only .ts, .js, .mjs, .cjs and .json): nothing to verify.`;
      const errors = [];
      for (const f of targetFile) {
        if (/\.json$/i.test(f)) { try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { errors.push(`${path.basename(f)}: invalid JSON: ${e.message}`); } continue; }
        const r = await run(process.execPath, ['--check', f], { timeoutMs: 20000 });
        if (r.code !== 0) errors.push(r.out.trim().slice(0, 400));
      }
      return errors.length ? `Syntax errors:\n${errors.join('\n---\n')}` : `Syntax ok in ${targetFile.length} file(s).`;
    }
    if (typeName === 'tipos') {
      if (!fs.existsSync(path.join(APP_ROOT, 'tsconfig.json'))) return 'No tsconfig.json: nothing to check.';
      const r = await run('npx', ['tsc', '-p', '.'], { cwd: APP_ROOT, timeoutMs: 3 * 60 * 1000 });
      const endAt = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? 'Types ok.' : `Types FAILED (code ${r.code}):\n${endAt}`;
    }
    if (typeName === 'build') {
      const r = await run('npx', ['vite', 'build'], { cwd: APP_ROOT, timeoutMs: 4 * 60 * 1000 });
      const endPos = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? `Build ok.\n${endPos}` : `Build FAILED (code ${r.code}):\n${endPos}`;
    }
    if (typeName === 'testes') {
      const hasTests = ['test', 'tests', 'src', 'server'].some((p) => {
        const d = path.join(APP_ROOT, p);
        return fs.existsSync(d) && fs.readdirSync(d).some((f) => /\.test\.(ts|m?js|cjs)$/.test(f) || f === 'test' || f === 'tests');
      });
      if (!hasTests) return 'There are no test files in the project (looked for *.test.ts, *.test.js and the test/tests folders). Create tests with node:test.';
      const r = await run(process.execPath, ['--test', '--test-force-exit'], { cwd: APP_ROOT, timeoutMs: 3 * 60 * 1000 });
      const tail = r.out.trim().split('\n').slice(-40).join('\n');
      return r.code === 0 ? `Tests ok.\n${tail}` : `Tests FAILED (code ${r.code}):\n${tail}`;
    }
    return 'Invalid tipo. Use: sintaxe, build or testes.';
  });
}

function resolveRead(pathArg, base = APP_ROOT) {
  const targetFile = path.resolve(base, pathArg);
  const rel = path.relative(base, targetFile);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(targetFile)) throw new Error('File not found in the app folder.');
  return targetFile;
}

/** Latest changes made by agents (for the owner to review). */
export async function agentChanges(n = 30) {
  const r = await run('git', ['-C', APP_ROOT, 'log', `-${n}`, '--grep=^agente:', '--pretty=format:%h|%ad|%s', '--date=format:%d/%m %H:%M'], { timeoutMs: 15000 });
  if (r.code !== 0) return [];
  return r.out.split('\n').filter(Boolean).map((l) => { const [hash, when, ...m] = l.split('|'); return { hash, quando: when, mensagem: m.join('|') }; });
}

/** Undoes an agent change (git revert). */
export function revertChange(hash) {
  return serial(async () => {
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error('Invalid hash');
    const msg = await run('git', ['-C', APP_ROOT, 'log', '-1', '--pretty=%s', hash], { timeoutMs: 15000 });
    if (!/^agente:/.test(msg.out.trim())) throw new Error('Only commits made by agents can be reverted.');
    const r = await run('git', ['-C', APP_ROOT, 'revert', '--no-edit', hash], { timeoutMs: 30000 });
    if (r.code !== 0) { await run('git', ['-C', APP_ROOT, 'revert', '--abort'], { timeoutMs: 15000 }); throw new Error(`Could not revert: ${r.out.slice(0, 300)}`); }
    return 'reverted';
  });
}
