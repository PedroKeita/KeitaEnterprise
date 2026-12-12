// Escrita de código pelos agentes, com travas de segurança:
//  - só dentro da pasta do app (ou de settings.projetosEscrita), nunca em segredos, dados, dependências ou scripts de instalação;
//  - arquivos .ts/.js/.json são checados (sintaxe) ANTES de salvar: código quebrado é recusado;
//  - o arquivo antigo vai para data/backups/codigo/ e cada mudança vira um commit "agente: ..." no git (dá para reverter);
//  - nunca mexe nos arquivos que guardam estas próprias regras.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state } from '../core/store.ts';

import type { Gravacao, Saida } from '../core/types.ts';
const RAIZ_APP = path.resolve('.');
const BACKUPS = path.resolve('data', 'backups', 'codigo');
const MAX_ESCRITA = 200 * 1024;
const BLOQUEAR_PASTAS = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'electron', 'desktop', 'scripts', 'build', 'bin', 'obj', '.vs', '.idea']);
const BLOQUEAR_ARQUIVOS = /(^\.env)|(\.(pem|key|pfx|p12|crt|bat|cmd|vbs|ps1|sh|exe|dll|lnk)$)|(^package(-lock)?\.json$)|(^\.gitignore$)|(secret)|(credential)|(token)/i;
const GUARDAS = new Set(['server/code/projects.ts', 'server/code/writer.ts', 'server/core/validation.ts', 'server/core/connections.ts', 'server/ai/claudeUsage.ts']);
const EXTENSOES = new Set(['.ts', '.js', '.mjs', '.cjs', '.css', '.html', '.md', '.json', '.txt']);

/** Departamentos que podem escrever código (settings.escritoresCodigo; padrão: Projetos Pessoais e Arquitetura). */
export function escritoresCodigo() {
  const l = state.settings.escritoresCodigo;
  return Array.isArray(l) ? l : ['dep_projetos', 'dep_arquitetura'];
}
export const podeEscrever = (agent) => escritoresCodigo().includes(agent.departmentId);

let fila: Promise<unknown> = Promise.resolve();
/** Roda uma escrita por vez. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = fila.then(fn, fn); fila = p; return p; };

function raizesEscrita() {
  const extras = Array.isArray(state.settings.projetosEscrita) ? state.settings.projetosEscrita : [];
  return [RAIZ_APP, ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolverEscrita(caminho) {
  const c = String(caminho ?? '').trim();
  if (!c) throw new Error('Informe o caminho do arquivo.');
  const alvo = path.isAbsolute(c) ? path.resolve(c) : path.resolve(RAIZ_APP, c);
  const raiz = raizesEscrita().find((r) => {
    const rel = path.relative(r, alvo);
    return !rel.startsWith('..') && !path.isAbsolute(rel) && rel !== '';
  });
  if (!raiz) throw new Error('Esse caminho está fora das pastas liberadas para escrita.');
  // o caminho real (links simbólicos) também precisa ficar dentro da raiz
  let pai = path.dirname(alvo);
  while (!fs.existsSync(pai) && pai !== path.dirname(pai)) pai = path.dirname(pai);
  const paiReal = fs.realpathSync(pai);
  const relReal = path.relative(fs.realpathSync(raiz), paiReal);
  if (relReal.startsWith('..') || path.isAbsolute(relReal)) throw new Error('Esse caminho sai da pasta liberada.');
  const rel = path.relative(raiz, alvo).split(path.sep).join('/');
  const partes = rel.split('/');
  if (partes.some((p) => BLOQUEAR_PASTAS.has(p))) throw new Error(`Pasta bloqueada para escrita: ${rel}`);
  if (BLOQUEAR_ARQUIVOS.test(partes.at(-1))) throw new Error(`Arquivo bloqueado para escrita: ${rel}`);
  if (raiz === RAIZ_APP && GUARDAS.has(rel)) throw new Error(`${rel} guarda as regras de segurança e só o dono edita.`);
  if (!EXTENSOES.has(path.extname(alvo).toLowerCase())) throw new Error(`Extensão não permitida: ${path.extname(alvo) || '(nenhuma)'}`);
  return { alvo, raiz, rel };
}

function rodar(cmd: string, args: string[], { cwd = RAIZ_APP, timeoutMs = 60000, input }: { cwd?: string; timeoutMs?: number; input?: string } = {}): Promise<Saida> {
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
async function checarSintaxe(rel, conteudo) {
  const ext = path.extname(rel).toLowerCase();
  if (ext === '.json') { try { JSON.parse(conteudo); return ''; } catch (e) { return `JSON inválido: ${e.message}`; } }
  if (!['.ts', '.js', '.mjs', '.cjs'].includes(ext)) return '';
  const tmp = path.join(os.tmpdir(), `keita-chk-${Date.now()}-${Math.random().toString(36).slice(2)}${ext === '.cjs' ? '.cjs' : ext === '.ts' ? '.mts' : '.mjs'}`);
  fs.writeFileSync(tmp, conteudo, 'utf8');
  try {
    const r = await rodar(process.execPath, ['--check', tmp], { timeoutMs: 20000 });
    return r.code === 0 ? '' : r.out.replaceAll(tmp, rel).trim().slice(0, 800);
  } finally { fs.rmSync(tmp, { force: true }); }
}

async function commitar(raiz, rel, agent, motivo) {
  const git = await rodar('git', ['-C', raiz, 'rev-parse', '--is-inside-work-tree'], { cwd: raiz, timeoutMs: 15000 });
  if (git.code !== 0) return 'sem git: não foi commitado';
  const msg = `agente: ${agent.name} · ${String(motivo || rel).replace(/\s+/g, ' ').slice(0, 90)}`;
  const add = await rodar('git', ['-C', raiz, 'add', '--', rel], { cwd: raiz, timeoutMs: 20000 });
  if (add.code !== 0) return 'git add falhou';
  const args = ['-C', raiz, 'commit', '-q', '-m', msg, '--only', '--', rel];
  let c = await rodar('git', args, { cwd: raiz, timeoutMs: 20000 });
  if (c.code !== 0 && /identity|user\.name|user\.email|tell me who you are/i.test(c.out)) {
    // sem identidade no git do PC: usa uma identidade só para o commit (não altera a configuração)
    c = await rodar('git', ['-c', 'user.name=Agentes Keita', '-c', 'user.email=agentes@keita.local', ...args], { cwd: raiz, timeoutMs: 20000 });
  }
  return c.code === 0 ? 'commitado' : `não commitou: ${c.out.trim().replace(/\s+/g, ' ').slice(0, 160) || 'sem mudanças'}`;
}

async function gravar(agent, caminho, novo, motivo) {
  const { alvo, raiz, rel } = resolverEscrita(caminho);
  if (Buffer.byteLength(novo, 'utf8') > MAX_ESCRITA) throw new Error('Arquivo grande demais (limite 200 KB). Divida em arquivos menores.');
  const erro = await checarSintaxe(rel, novo);
  if (erro) throw new Error(`Não salvei ${rel}: erro de sintaxe.\n${erro}`);
  const existia = fs.existsSync(alvo);
  if (existia) {
    const dest = path.join(BACKUPS, new Date().toISOString().replace(/[:.]/g, '-'), rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(alvo, dest);
  }
  fs.mkdirSync(path.dirname(alvo), { recursive: true });
  fs.writeFileSync(alvo, novo, 'utf8');
  const git = await commitar(raiz, rel, agent, motivo);
  const linhas = novo.split('\n').length;
  console.log(`[codigo] ${agent.name} ${existia ? 'alterou' : 'criou'} ${rel} (${linhas} linhas, ${git})`);
  return { rel, existia, linhas, git };
}

/** Cria ou substitui um arquivo inteiro. */
export function escreverArquivo(agent, caminho, conteudo, motivo): Promise<Gravacao> {
  return serial(async () => {
    const r = await gravar(agent, caminho, String(conteudo ?? ''), motivo);
    return { ...r, aviso: avisoDeReinicio(r.rel) };
  });
}

/** Troca um trecho exato (que deve aparecer UMA vez). */
export function editarArquivo(agent, caminho, antigo, novo, motivo): Promise<Gravacao> {
  return serial(async () => {
    const { alvo } = resolverEscrita(caminho);
    if (!fs.existsSync(alvo)) throw new Error('O arquivo não existe. Para criar, use escrever_arquivo.');
    const txt = fs.readFileSync(alvo, 'utf8');
    const a = String(antigo ?? '');
    if (!a) throw new Error('trecho_antigo está vazio.');
    const n = txt.split(a).length - 1;
    if (n === 0) throw new Error('trecho_antigo não foi encontrado (confira espaços e quebras de linha com ler_projeto).');
    if (n > 1) throw new Error(`trecho_antigo aparece ${n} vezes: inclua mais linhas em volta para ser único.`);
    const r = await gravar(agent, caminho, txt.replace(a, () => String(novo ?? '')), motivo);
    return { ...r, aviso: avisoDeReinicio(r.rel) };
  });
}

function avisoDeReinicio(rel) {
  if (rel.startsWith('server/')) return 'Mudança no servidor: só vale depois que o dono reiniciar o app.';
  if (rel.startsWith('src/') || rel === 'index.html') return 'Mudança na interface: rode verificar_projeto com tipo "build" para ela aparecer.';
  return '';
}

/** Verificações fixas (os agentes não rodam comandos livres). */
export function verificarProjeto(tipo, caminho) {
  return serial(async () => {
    if (tipo === 'sintaxe') {
      const pastas = ['server', 'src'];
      const arqs = pastas.flatMap((p) => {
        const d = path.join(RAIZ_APP, p);
        return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.(ts|m?js|cjs)$/.test(f) && !f.endsWith('.d.ts')).map((f) => path.join(d, f)) : [];
      });
      const alvo = caminho ? [resolverLeitura(caminho)] : arqs;
      if (caminho && !/\.(ts|m?js|cjs|json)$/i.test(caminho)) return `Sem checagem de sintaxe para ${caminho} (só .ts, .js, .mjs, .cjs e .json): nada a verificar.`;
      const erros = [];
      for (const f of alvo) {
        if (/\.json$/i.test(f)) { try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { erros.push(`${path.basename(f)}: JSON inválido: ${e.message}`); } continue; }
        const r = await rodar(process.execPath, ['--check', f], { timeoutMs: 20000 });
        if (r.code !== 0) erros.push(r.out.trim().slice(0, 400));
      }
      return erros.length ? `Erros de sintaxe:\n${erros.join('\n---\n')}` : `Sintaxe ok em ${alvo.length} arquivo(s).`;
    }
    if (tipo === 'tipos') {
      if (!fs.existsSync(path.join(RAIZ_APP, 'tsconfig.json'))) return 'Sem tsconfig.json: nada a conferir.';
      const r = await rodar('npx', ['tsc', '-p', '.'], { timeoutMs: 3 * 60 * 1000 });
      const fim = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? 'Tipos ok.' : `Tipos FALHARAM (código ${r.code}):\n${fim}`;
    }
    if (tipo === 'build') {
      const r = await rodar('npx', ['vite', 'build'], { timeoutMs: 4 * 60 * 1000 });
      const fim = r.out.trim().split('\n').slice(-25).join('\n');
      return r.code === 0 ? `Build ok.\n${fim}` : `Build FALHOU (código ${r.code}):\n${fim}`;
    }
    if (tipo === 'testes') {
      const temTestes = ['test', 'tests', 'src', 'server'].some((p) => {
        const d = path.join(RAIZ_APP, p);
        return fs.existsSync(d) && fs.readdirSync(d).some((f) => /\.test\.(ts|m?js|cjs)$/.test(f) || f === 'test' || f === 'tests');
      });
      if (!temTestes) return 'Não há arquivos de teste no projeto (procurei *.test.ts, *.test.js e as pastas test/tests). Crie testes com node:test.';
      const r = await rodar(process.execPath, ['--test', '--test-force-exit'], { timeoutMs: 3 * 60 * 1000 });
      const fim = r.out.trim().split('\n').slice(-40).join('\n');
      return r.code === 0 ? `Testes ok.\n${fim}` : `Testes FALHARAM (código ${r.code}):\n${fim}`;
    }
    return 'Tipo inválido. Use: sintaxe, build ou testes.';
  });
}

function resolverLeitura(caminho) {
  const alvo = path.resolve(RAIZ_APP, caminho);
  const rel = path.relative(RAIZ_APP, alvo);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(alvo)) throw new Error('Arquivo não encontrado na pasta do app.');
  return alvo;
}

/** Últimas mudanças feitas por agentes (para o dono revisar). */
export async function mudancasDeAgentes(n = 30) {
  const r = await rodar('git', ['-C', RAIZ_APP, 'log', `-${n}`, '--grep=^agente:', '--pretty=format:%h|%ad|%s', '--date=format:%d/%m %H:%M'], { timeoutMs: 15000 });
  if (r.code !== 0) return [];
  return r.out.split('\n').filter(Boolean).map((l) => { const [hash, quando, ...m] = l.split('|'); return { hash, quando, mensagem: m.join('|') }; });
}

/** Desfaz uma mudança de agente (git revert). */
export function reverterMudanca(hash) {
  return serial(async () => {
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error('Hash inválido');
    const msg = await rodar('git', ['-C', RAIZ_APP, 'log', '-1', '--pretty=%s', hash], { timeoutMs: 15000 });
    if (!/^agente:/.test(msg.out.trim())) throw new Error('Só dá para reverter commits feitos por agentes.');
    const r = await rodar('git', ['-C', RAIZ_APP, 'revert', '--no-edit', hash], { timeoutMs: 30000 });
    if (r.code !== 0) { await rodar('git', ['-C', RAIZ_APP, 'revert', '--abort'], { timeoutMs: 15000 }); throw new Error(`Não consegui reverter: ${r.out.slice(0, 300)}`); }
    return 'revertido';
  });
}
