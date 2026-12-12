// Acesso SOMENTE LEITURA ao código de projetos, para os departamentos de UX e QA revisarem.
// Raízes liberadas: a pasta do próprio Escritório IA e as de settings.projetosPermitidos (em data/empresa.json).
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGED } from '../core/paths.ts';
import { state } from '../core/store.ts';

const APP_ROOT = path.resolve('.');
// instalado, o próprio app não é editável pelos agentes: só as pastas que o dono liberar
const IGNORED = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'build', 'bin', 'obj', '.vs', '.idea', 'target']);
const SECRET_RE = /(^\.env)|(\.(pem|key|pfx|p12|crt|jks|keystore)$)|(^id_rsa)|(secret)|(credential)|(token)/i;
const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|zip|7z|rar|gz|tar|exe|dll|so|bin|class|jar|woff2?|ttf|otf|mp[34]|wav|mov|pdf|lock|bundle)$/i;
const MAX_FILE = 60 * 1024;

export function projectRoots() {
  const extras = Array.isArray(state.settings.projetosPermitidos) ? state.settings.projetosPermitidos : [];
  return [...(PACKAGED ? [] : [APP_ROOT]), ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolveFn(relPath) {
  const roots = projectRoots();
  const targetPath = path.isAbsolute(relPath) ? path.resolve(relPath) : path.resolve(APP_ROOT, relPath || '.');
  let real;
  try { real = fs.realpathSync(targetPath); } catch { throw new Error(`Não existe: ${relPath}`); }
  const rootDir = roots.find((r) => {
    let rr = r; try { rr = fs.realpathSync(r); } catch { /* usa como está */ }
    const rel = path.relative(rr, real);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  if (!rootDir) throw new Error('Esse caminho não está liberado. Raízes liberadas: ' + roots.join(' | '));
  const parts = path.relative(rootDir, real).split(path.sep).filter(Boolean);
  if (parts.some((p) => IGNORED.has(p) || SECRET_RE.test(p))) throw new Error('Esse caminho é bloqueado (segredos, dependências ou dados).');
  return { real, raiz: rootDir };
}

export function listProject(pathArg) {
  if (!pathArg) return 'Raízes liberadas:\n' + projectRoots().map((r) => `- ${r}`).join('\n');
  const { real } = resolveFn(pathArg);
  if (!fs.statSync(real).isDirectory()) return 'Isso é um arquivo; use ler_projeto.';
  const items = fs.readdirSync(real, { withFileTypes: true })
    .filter((d) => !IGNORED.has(d.name) && !SECRET_RE.test(d.name))
    .map((d) => d.isDirectory() ? `📁 ${d.name}/` : `📄 ${d.name} (${Math.round(fs.statSync(path.join(real, d.name)).size / 1024 * 10) / 10} KB)`);
  return items.length ? items.join('\n') : '(vazia)';
}

export function readProject(pathArg, fromLine, toLine) {
  const { real } = resolveFn(pathArg);
  const st = fs.statSync(real);
  if (st.isDirectory()) return 'Isso é uma pasta; use listar_projeto.';
  if (BINARY.test(real)) return 'Arquivo binário ou gerado: não é lido.';
  const textLines = fs.readFileSync(real, 'utf8').split('\n');
  const startIdx = Math.max(1, Math.floor(Number(fromLine)) || 1);
  const endAt = Math.min(textLines.length, Math.floor(Number(toLine)) || textLines.length);
  let usedPct = 0, last = startIdx - 1;
  const out = [];
  for (let i = startIdx - 1; i < endAt; i++) {
    const l = `${i + 1}: ${textLines[i]}`;
    if (usedPct + l.length > MAX_FILE) break;
    usedPct += l.length + 1; out.push(l); last = i + 1;
  }
  const footer = last < textLines.length ? `\n\n[arquivo com ${textLines.length} linhas; mostrei ${startIdx} a ${last}. Para ver mais, chame ler_projeto de novo com de=${last + 1} e ate=...]` : '';
  return out.join('\n') + footer;
}

/** Procura um texto (sem diferenciar maiúsculas) nos arquivos de código e devolve arquivo:linha. */
export function searchProject(textValue, pathArg) {
  const word = String(textValue ?? '').trim().toLowerCase();
  if (word.length < 2) return 'Informe um texto com pelo menos 2 caracteres.';
  const { real } = resolveFn(pathArg || '.');
  const findings = [];
  const walk = (dir) => {
    let itemList;
    try { itemList = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // QA: pasta sem permissão não derruba a busca
    for (const d of itemList) {
      if (findings.length >= 60) return;
      if (IGNORED.has(d.name) || SECRET_RE.test(d.name)) continue;
      const f = path.join(dir, d.name);
      if (d.isDirectory()) { walk(f); continue; }
      if (BINARY.test(d.name)) continue;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (st.size > 400 * 1024) continue;
      let lineArr;
      try { lineArr = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; } // arquivo travado: pula
      for (let i = 0; i < lineArr.length && findings.length < 60; i++) {
        if (lineArr[i].toLowerCase().includes(word)) findings.push(`${path.relative(APP_ROOT, f).split(path.sep).join('/')}:${i + 1}: ${lineArr[i].trim().slice(0, 160)}`);
      }
    }
  };
  if (fs.statSync(real).isDirectory()) walk(real);
  else { const fileLines = fs.readFileSync(real, 'utf8').split('\n'); fileLines.forEach((l, i) => { if (l.toLowerCase().includes(word)) findings.push(`${i + 1}: ${l.trim().slice(0, 160)}`); }); }
  return findings.length ? findings.join('\n') + (findings.length >= 60 ? '\n[…mostrei só os 60 primeiros]' : '') : 'Nada encontrado.';
}
