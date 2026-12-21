// READ-ONLY access to project code, so the UX and QA departments can review it.
// Allowed roots: the Escritorio IA folder itself and those in settings.projetosPermitidos (in data/empresa.json).
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGED } from '../core/paths.ts';
import { state } from '../core/store.ts';
import { currentWorkspace, remap } from './worktrees.ts';

const APP_ROOT = path.resolve('.');
// when installed, the app itself is not editable by agents: only the folders the owner allows
const IGNORED = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'build', 'bin', 'obj', '.vs', '.idea', 'target']);
const SECRET_RE = /(^\.env)|(\.(pem|key|pfx|p12|crt|jks|keystore)$)|(^id_rsa)|(secret)|(credential)|(token)/i;
const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|zip|7z|rar|gz|tar|exe|dll|so|bin|class|jar|woff2?|ttf|otf|mp[34]|wav|mov|pdf|lock|bundle)$/i;
const MAX_FILE = 60 * 1024;

export function projectRoots() {
  const extras = Array.isArray(state.settings.projetosPermitidos) ? state.settings.projetosPermitidos : [];
  return [...(PACKAGED ? [] : [APP_ROOT]), ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolveFn(relPath) {
  const projects = projectRoots();
  let targetPath = path.isAbsolute(relPath) ? path.resolve(relPath) : path.resolve(APP_ROOT, relPath || '.');
  // a task with its own branch reads its own copy (V2 / O1), so it sees what it just wrote
  const owner = projects.find((r) => { const rel = path.relative(r, targetPath); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); });
  if (owner) targetPath = remap(owner, targetPath);
  const roots = [...projects.map((r) => currentWorkspace(r)?.dir).filter(Boolean), ...projects];
  let real;
  try { real = fs.realpathSync(targetPath); } catch { throw new Error(`Does not exist: ${relPath}`); }
  const rootDir = roots.find((r) => {
    let rr = r; try { rr = fs.realpathSync(r); } catch { /* use it as is */ }
    const rel = path.relative(rr, real);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  if (!rootDir) throw new Error('This path is not allowed. Allowed roots: ' + roots.join(' | '));
  const parts = path.relative(rootDir, real).split(path.sep).filter(Boolean);
  if (parts.some((p) => IGNORED.has(p) || SECRET_RE.test(p))) throw new Error('This path is blocked (secrets, dependencies or data).');
  return { real, raiz: rootDir };
}

export function listProject(pathArg) {
  if (!pathArg) return 'Allowed roots:\n' + projectRoots().map((r) => `- ${r}`).join('\n');
  const { real } = resolveFn(pathArg);
  if (!fs.statSync(real).isDirectory()) return 'This is a file; use ler_projeto.';
  const items = fs.readdirSync(real, { withFileTypes: true })
    .filter((d) => !IGNORED.has(d.name) && !SECRET_RE.test(d.name))
    .map((d) => d.isDirectory() ? `📁 ${d.name}/` : `📄 ${d.name} (${Math.round(fs.statSync(path.join(real, d.name)).size / 1024 * 10) / 10} KB)`);
  return items.length ? items.join('\n') : '(empty)';
}

export function readProject(pathArg, fromLine, toLine) {
  const { real } = resolveFn(pathArg);
  const st = fs.statSync(real);
  if (st.isDirectory()) return 'This is a folder; use listar_projeto.';
  if (BINARY.test(real)) return 'Binary or generated file: not read.';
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
  const footer = last < textLines.length ? `\n\n[file has ${textLines.length} lines; showed ${startIdx} to ${last}. To see more, call ler_projeto again with de=${last + 1} and ate=...]` : '';
  return out.join('\n') + footer;
}

/** Searches for a text (case-insensitive) in the code files and returns file:line. */
export function searchProject(textValue, pathArg) {
  const word = String(textValue ?? '').trim().toLowerCase();
  if (word.length < 2) return 'Provide a text with at least 2 characters.';
  const { real } = resolveFn(pathArg || '.');
  const findings = [];
  const walk = (dir) => {
    let itemList;
    try { itemList = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // QA: a folder without permission does not break the search
    for (const d of itemList) {
      if (findings.length >= 60) return;
      if (IGNORED.has(d.name) || SECRET_RE.test(d.name)) continue;
      const f = path.join(dir, d.name);
      if (d.isDirectory()) { walk(f); continue; }
      if (BINARY.test(d.name)) continue;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (st.size > 400 * 1024) continue;
      let lineArr;
      try { lineArr = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; } // locked file: skip
      for (let i = 0; i < lineArr.length && findings.length < 60; i++) {
        if (lineArr[i].toLowerCase().includes(word)) findings.push(`${path.relative(APP_ROOT, f).split(path.sep).join('/')}:${i + 1}: ${lineArr[i].trim().slice(0, 160)}`);
      }
    }
  };
  if (fs.statSync(real).isDirectory()) walk(real);
  else { const fileLines = fs.readFileSync(real, 'utf8').split('\n'); fileLines.forEach((l, i) => { if (l.toLowerCase().includes(word)) findings.push(`${i + 1}: ${l.trim().slice(0, 160)}`); }); }
  return findings.length ? findings.join('\n') + (findings.length >= 60 ? '\n[…showing only the first 60]' : '') : 'Nothing found.';
}
