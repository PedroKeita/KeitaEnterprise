// Escrita de código pelos agentes, com travas de segurança:
//  - só dentro da pasta do app (ou de settings.projetosEscrita), nunca em segredos, dados, dependências ou scripts de instalação;
//  - arquivos .ts/.js/.json são checados (sintaxe) ANTES de salvar: código quebrado é recusado;
//  - o arquivo antigo vai para data/backups/codigo/ e cada mudança vira um commit "agente: ..." no git (dá para reverter);
//  - nunca mexe nos arquivos que guardam estas próprias regras.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKAGED, DATA_DIR } from '../core/paths.ts';
import { spawn } from 'node:child_process';
import { state } from '../core/store.ts';

import type { Recording, Output } from '../core/types.ts';
const APP_ROOT = path.resolve('.');
// instalado, o próprio app não é editável pelos agentes: só as pastas que o dono liberar
const BACKUPS = path.join(DATA_DIR, 'backups', 'codigo');
const MAX_WRITE = 200 * 1024;
const BLOCKED_DIRS = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'electron', 'desktop', 'scripts', 'build', 'bin', 'obj', '.vs', '.idea']);
const BLOCKED_FILES = /(^\.env)|(\.(pem|key|pfx|p12|crt|bat|cmd|vbs|ps1|sh|exe|dll|lnk)$)|(^package(-lock)?\.json$)|(^\.gitignore$)|(secret)|(credential)|(token)/i;
const GUARDED_FILES = new Set(['server/code/projects.ts', 'server/code/writer.ts', 'server/core/validation.ts', 'server/core/connections.ts', 'server/ai/claudeUsage.ts']);
const EXTENSIONS = new Set(['.ts', '.js', '.mjs', '.cjs', '.css', '.html', '.md', '.json', '.txt']);

/** Departamentos que podem escrever código (settings.escritoresCodigo; padrão: Projetos Pessoais e Arquitetura). */
export function codeWriters() {
  const l = state.settings.escritoresCodigo;
  return Array.isArray(l) ? l : ['dep_projetos', 'dep_arquitetura'];
}
export const canWrite = (agent) => state.settings.codeEditing === true && codeWriters().includes(agent.departmentId);

let queue: Promise<unknown> = Promise.resolve();
/** Roda uma escrita por vez. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p; return p; };

function writeRoots() {
  const extras = Array.isArray(state.settings.projetosEscrita) ? state.settings.projetosEscrita : [];
  return [...(PACKAGED ? [] : [APP_ROOT]), ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolveWrite(relPath) {
  const c = String(relPath ?? '').trim();
  if (!c) throw new Error('Informe o caminho do arquivo.');
  const targetPath = path.isAbsolute(c) ? path.resolve(c) : path.resolve(APP_ROOT, c);
  const rootDir = writeRoots().find((r) => {
    const rel = path.relative(r, targetPath);
    return !rel.startsWith('..') && !path.isAbsolute(rel) && rel !== '';
  });
  if (!rootDir) throw new Error('Esse caminho está fora das pastas liberadas para escrita.');
  // o caminho real (links simbólicos) também precisa ficar dentro da raiz
  let parentDir = path.dirname(targetPath);
  while (!fs.existsSync(parentDir) && parentDir !== path.dirname(parentDir)) parentDir = path.dirname(parentDir);
  const realParent = fs.realpathSync(parentDir);
  const realRel = path.relative(fs.realpathSync(rootDir), realParent);
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw new Error('Esse caminho sai da pasta liberada.');
  const rel = path.relative(rootDir, targetPath).split(path.sep).join('/');
  const parts = rel.split('/');
  if (parts.some((p) => BLOCKED_DIRS.has(p))) throw new Error(`Pasta bloqueada para escrita: ${rel}`);
  if (BLOCKED_FILES.test(parts.at(-1))) throw new Error(`Arquivo bloqueado para escrita: ${rel}`);
  if (rootDir === APP_ROOT && GUARDED_FILES.has(rel)) throw new Error(`${rel} guarda as regras de segurança e só o dono edita.`);
  if (!EXTENSIONS.has(path.extname(targetPath).toLowerCase())) throw new Error(`Extensão não permitida: ${path.extname(targetPath) || '(nenhuma)'}`);
  return { alvo: targetPath, raiz: rootDir, rel };
}

function run(cmd: string, args: string[], { cwd = APP_ROOT, timeoutMs = 60000, input }: { cwd?: string; timeoutMs?: number; input?: string } = {}): Promise<Output> {
  return new Promise((resolve) => {
    let out = '';
    let ch;
    // só o npx precisa de shell no Windows; com shell, argumentos com espaço quebram (ex.: mensagem de commit)
    try { ch = spawn(cmd, args, { cwd, shell: process.platform === 'win32' && cmd === 'npx', windowsHide: true }); } catch (e) { return resolve({ code: -1, out: e.message }); }
    const t = setTimeout(() => { ch.kill(); resolve({ code: -2, out: out + '\n[tempo esgotado]' }); }, timeoutMs);
    ch.stdout.on('data', (d) => (out += d));
    ch.stderr.on('data', (d) => (out += d));
    ch.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    ch.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
    if (input != null) ch.stdin.end(input); else ch.stdin.end();
  });
}

/** Confere a sintaxe do que vai ser salvo. Devolve texto de erro ou '' se estiver ok. */
async function checkSyntax(rel, bodyText) {
  const ext = path.extname(rel).toLowerCase();
  if (ext === '.json') { try { JSON.parse(bodyText); return ''; } catch (e) { return `JSON inválido: ${e.message}`; } }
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
  if (git.code !== 0) return 'sem git: não foi commitado';
  const msg = `agente: ${agent.name} · ${String(reason || rel).replace(/\s+/g, ' ').slice(0, 90)}`;
  const add = await run('git', ['-C', baseDir, 'add', '--', rel], { cwd: baseDir, timeoutMs: 20000 });
  if (add.code !== 0) return 'git add falhou';
  const args = ['-C', baseDir, 'commit', '-q', '-m', msg, '--only', '--', rel];
  let c = await run('git', args, { cwd: baseDir, timeoutMs: 20000 });
  if (c.code !== 0 && /identity|user\.name|user\.email|tell me who you are/i.test(c.out)) {
    // sem identidade no git do PC: usa uma identidade só para o commit (não altera a configuração)
    c = await run('git', ['-c', 'user.name=Agentes Keita', '-c', 'user.email=agentes@keita.local', ...args], { cwd: baseDir, timeoutMs: 20000 });
  }
  return c.code === 0 ? 'commitado' : `não commitou: ${c.out.trim().replace(/\s+/g, ' ').slice(0, 160) || 'sem mudanças'}`;
}

async function persist(agent, pathArg, newValue, reasonText) {
  const { alvo: targetFile, raiz: baseDir, rel } = resolveWrite(pathArg);
  if (Buffer.byteLength(newValue, 'utf8') > MAX_WRITE) throw new Error('Arquivo grande demais (limite 200 KB). Divida em arquivos menores.');
  const errorMsg = await checkSyntax(rel, newValue);
  if (errorMsg) throw new Error(`Não salvei ${rel}: erro de sintaxe.\n${errorMsg}`);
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
  console.log(`[codigo] ${agent.name} ${existed ? 'alterou' : 'criou'} ${rel} (${textLines} linhas, ${git})`);
  return { rel, existia: existed, linhas: textLines, git };
}

/** Cria ou substitui um arquivo inteiro. */
export function writeProjectFile(agent, pathArg, fileContent, reasonText): Promise<Recording> {
  return serial(async () => {
    if (!canWrite(agent)) throw new Error('A edição de código pelos agentes está desligada nas configurações.');
    const r = await persist(agent, pathArg, String(fileContent ?? ''), reasonText);
    return { ...r, aviso: restartNotice(r.rel) };
  });
}

/** Troca um trecho exato (que deve aparecer UMA vez). */
export function editFile(agent, pathArg, old, updated, reasonText): Promise<Recording> {
  return serial(async () => {
    if (!canWrite(agent)) throw new Error('A edição de código pelos agentes está desligada nas configurações.');
    const { alvo: targetFile } = resolveWrite(pathArg);
    if (!fs.existsSync(targetFile)) throw new Error('O arquivo não existe. Para criar, use escrever_arquivo.');
    const txt = fs.readFileSync(targetFile, 'utf8');
    const a = String(old ?? '');
    if (!a) throw new Error('trecho_antigo está vazio.');
    const n = txt.split(a).length - 1;
    if (n === 0) throw new Error('trecho_antigo não foi encontrado (confira espaços e quebras de linha com ler_projeto).');
    if (n > 1) throw new Error(`trecho_antigo aparece ${n} vezes: inclua mais linhas em volta para ser único.`);
    const r = await persist(agent, pathArg, txt.replace(a, () => String(updated ?? '')), reasonText);
    return { ...r, aviso: restartNotice(r.rel) };
  });
}

function restartNotice(rel) {
  if (rel.startsWith('server/')) return 'Mudança no servidor: só vale depois que o dono reiniciar o app.';
  if (rel.startsWith('src/') || rel === 'index.html') return 'Mudança na interface: rode verificar_projeto com tipo "build" para ela aparecer.';
  return '';
}

/** Verificações fixas (os agentes não rodam comandos livres). */
export function verifyProject(typeName, pathArg) {
  return serial(async () => {
    if (typeName === 'sintaxe') {
      const folders = ['server', 'src'];
      const fileNames = folders.flatMap((p) => {
        const d = path.join(APP_ROOT, p);
        return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.(ts|m?js|cjs)$/.test(f) && !f.endsWith('.d.ts')).map((f) => path.join(d, f)) : [];
      });
      const targetFile = pathArg ? [resolveRead(pathArg)] : fileNames;
      if (pathArg && !/\.(ts|m?js|cjs|json)$/i.test(pathArg)) return `Sem checagem de sintaxe para ${pathArg} (só .ts, .js, .mjs, .cjs e .json): nada a verificar.`;
      const errors = [];
      for (const f of targetFile) {
        if (/\.json$/i.test(f)) { try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { errors.push(`${path.basename(f)}: JSON inválido: ${e.message}`); } continue; }
        const r = await run(process.execPath, ['--check', f], { timeoutMs: 20000 });
        if (r.code !== 0) errors.push(r.out.trim().slice(0, 400));
      }
      return errors.length ? `Erros de sintaxe:\n${errors.join('\n---\n')}` : `Sintaxe ok em ${targetFile.length} arquivo(s).`;
    }
    if (typeName === 'tipos') {
      if (!fs.existsSync(path.join(APP_ROOT, 'tsconfig.json'))) return 'Sem tsconfig.json: nada a conferir.';
      const r = await run('npx', ['tsc', '-p', '.'], { timeoutMs: 3 * 60 * 1000 });
      const endAt = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? 'Tipos ok.' : `Tipos FALHARAM (código ${r.code}):\n${endAt}`;
    }
    if (typeName === 'build') {
      const r = await run('npx', ['vite', 'build'], { timeoutMs: 4 * 60 * 1000 });
      const endPos = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? `Build ok.\n${endPos}` : `Build FALHOU (código ${r.code}):\n${endPos}`;
    }
    if (typeName === 'testes') {
      const hasTests = ['test', 'tests', 'src', 'server'].some((p) => {
        const d = path.join(APP_ROOT, p);
        return fs.existsSync(d) && fs.readdirSync(d).some((f) => /\.test\.(ts|m?js|cjs)$/.test(f) || f === 'test' || f === 'tests');
      });
      if (!hasTests) return 'Não há arquivos de teste no projeto (procurei *.test.ts, *.test.js e as pastas test/tests). Crie testes com node:test.';
      const r = await run(process.execPath, ['--test', '--test-force-exit'], { timeoutMs: 3 * 60 * 1000 });
      const tail = r.out.trim().split('\n').slice(-40).join('\n');
      return r.code === 0 ? `Testes ok.\n${tail}` : `Testes FALHARAM (código ${r.code}):\n${tail}`;
    }
    return 'Tipo inválido. Use: sintaxe, build ou testes.';
  });
}

function resolveRead(pathArg) {
  const targetFile = path.resolve(APP_ROOT, pathArg);
  const rel = path.relative(APP_ROOT, targetFile);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(targetFile)) throw new Error('Arquivo não encontrado na pasta do app.');
  return targetFile;
}

/** Últimas mudanças feitas por agentes (para o dono revisar). */
export async function agentChanges(n = 30) {
  const r = await run('git', ['-C', APP_ROOT, 'log', `-${n}`, '--grep=^agente:', '--pretty=format:%h|%ad|%s', '--date=format:%d/%m %H:%M'], { timeoutMs: 15000 });
  if (r.code !== 0) return [];
  return r.out.split('\n').filter(Boolean).map((l) => { const [hash, when, ...m] = l.split('|'); return { hash, quando: when, mensagem: m.join('|') }; });
}

/** Desfaz uma mudança de agente (git revert). */
export function revertChange(hash) {
  return serial(async () => {
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error('Hash inválido');
    const msg = await run('git', ['-C', APP_ROOT, 'log', '-1', '--pretty=%s', hash], { timeoutMs: 15000 });
    if (!/^agente:/.test(msg.out.trim())) throw new Error('Só dá para reverter commits feitos por agentes.');
    const r = await run('git', ['-C', APP_ROOT, 'revert', '--no-edit', hash], { timeoutMs: 30000 });
    if (r.code !== 0) { await run('git', ['-C', APP_ROOT, 'revert', '--abort'], { timeoutMs: 15000 }); throw new Error(`Não consegui reverter: ${r.out.slice(0, 300)}`); }
    return 'revertido';
  });
}
