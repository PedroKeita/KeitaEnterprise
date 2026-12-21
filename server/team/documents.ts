// Deliverables (data/entregas) and Obsidian notes the agents read and write.
import fs from 'node:fs';
import path from 'node:path';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, DELIVERABLES_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_RIGHT_HAND } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsSummary } from './skills.ts';
import { listProject, readProject, searchProject, projectRoots } from '../code/projects.ts';
import { escapeRegex } from '../core/validation.ts';
import { writeProjectFile, editFile, verifyProject, canWrite } from '../code/writer.ts';
import type { Tool, Routine } from '../core/types.ts';
import { DATA_DIR } from '../core/paths.ts';


// ---------- deliverables ----------
export function saveDeliverable(agent, displayName, bodyText) {
  const dept = findDept(agent.departmentId);
  const dir = path.join(DELIVERABLES_DIR, slug(dept?.name ?? 'geral'));
  fs.mkdirSync(dir, { recursive: true });
  const base = slug(path.basename(displayName).replace(/\.[a-z0-9]+$/i, '')), ext = path.extname(displayName) || '.md';
  // QA: never overwrites an earlier deliverable with the same name (becomes -2, -3…)
  let file = base + ext;
  for (let n = 2; fs.existsSync(path.join(dir, file)); n++) file = `${base}-${n}${ext}`;
  fs.writeFileSync(path.join(dir, file), bodyText, 'utf8');
  const rel = `${path.basename(dir)}/${file}`;
  emit({ type: 'toast', kind: 'ok', text: `📄 ${agent.name} saved ${rel}` });
  return rel;
}

export function listDeliverables() {
  if (!fs.existsSync(DELIVERABLES_DIR)) return [];
  const out = [];
  for (const dep of fs.readdirSync(DELIVERABLES_DIR)) {
    const dir = path.join(DELIVERABLES_DIR, dep);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, f));
      out.push({ path: `${dep}/${f}`, department: dep, name: f, size: st.size, mtime: st.mtimeMs });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export function readDeliverable(rel) {
  const full = path.resolve(DELIVERABLES_DIR, rel);
  if (!full.startsWith(path.resolve(DELIVERABLES_DIR) + path.sep)) throw new Error('Invalid path');
  return fs.readFileSync(full, 'utf8');
}

// ---------- notes (V2 / H8): a local folder by default; the Obsidian vault when set ----------
export const vault = () => state.settings.obsidianVault || '';
export const OBS_FOLDER = 'Escritório IA';
const usingVault = () => !!vault() && fs.existsSync(vault());
/** Where notes are read from: the Obsidian vault if it exists, else data/notas. */
export function notesRoot() {
  if (usingVault()) return vault();
  const dir = path.join(DATA_DIR, 'notas');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function walkNotes(dir, base = dir, out = []) {
  if (out.length > 8000) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkNotes(full, base, out);
    else if (e.name.endsWith('.md')) out.push(path.relative(base, full));
  }
  return out;
}

export function insideVault(rel) {
  const root = path.resolve(notesRoot());
  const full = path.resolve(root, rel);
  if (!(full === root || full.startsWith(root + path.sep))) throw new Error('Path outside the notes folder');
  return full;
}

export function searchDocs(query) {
  const root = notesRoot();
  const words = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  const res = [];
  for (const rel of walkNotes(root)) {
    const nameText = rel.toLowerCase();
    let txt = '';
    try { txt = fs.readFileSync(path.join(root, rel), 'utf8'); } catch { continue; }
    const low = txt.toLowerCase();
    let score = 0;
    for (const t of words) {
      if (nameText.includes(t)) score += 5;
      score += Math.min(10, low.split(t).length - 1);
    }
    if (score > 0) {
      const i = Math.max(0, low.indexOf(words.find((t) => low.includes(t)) ?? ''));
      res.push({ rel, score, trecho: txt.slice(Math.max(0, i - 80), i + 220).replace(/\s+/g, ' ') });
    }
  }
  res.sort((a, b) => b.score - a.score);
  if (!res.length) return 'No notes found.';
  return res.slice(0, 8).map((r) => `- ${r.rel}\n  …${r.trecho}…`).join('\n');
}

export function readDoc(rel) {
  const full = insideVault(rel);
  const txt = fs.readFileSync(full, 'utf8');
  return txt.length > 20000 ? txt.slice(0, 20000) + '\n\n[…note truncated…]' : txt;
}

export function writeDoc(agent, rel, fileContent) {
  const clean = rel.replace(/^[/\\]+/, '').replace(new RegExp(`^${OBS_FOLDER}[/\\\\]`), '');
  const file = clean.endsWith('.md') ? clean : `${clean}.md`;
  // in the vault, the agents write inside their own folder; the local folder is theirs already
  const full = insideVault(usingVault() ? path.join(OBS_FOLDER, file) : file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, fileContent, 'utf8');
  const shown = path.relative(notesRoot(), full);
  emit({ type: 'toast', kind: 'ok', text: `🗂️ ${agent.name} saved a note: ${shown}` });
  return `Note saved to ${shown}`;
}
