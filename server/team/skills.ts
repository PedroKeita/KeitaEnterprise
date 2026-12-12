// Skills: procedimentos curtos (arquivos .md) que os agentes consultam para trabalhar melhor.
// Ficam no cofre do Obsidian ("Escritório IA/Skills"), então o dono também pode ler e editar.
// Se não houver cofre, usam a pasta data/skills.
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGED, APP_DIR } from '../core/paths.ts';
import { fileURLToPath } from 'node:url';
import { state, DATA_DIR, slug } from '../core/store.ts';

// instalado, as skills iniciais vêm junto com a tela (resources/skills); em desenvolvimento, de server/skills
const SEED = PACKAGED ? path.join(APP_DIR, 'skills') : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');

export function skillsDir() {
  const v = state.settings.obsidianVault;
  return v && fs.existsSync(v) ? path.join(v, 'Escritório IA', 'Skills') : path.join(DATA_DIR, 'skills');
}

const OLD_NAMES = Object.freeze({
  'controlar-prazos': 'track-deadlines', 'nota-obsidian': 'obsidian-note', 'pesquisar-com-fontes': 'research-with-sources',
  'plano-semanal': 'weekly-plan', 'priorizar-tarefas': 'prioritize-tasks', 'quebrar-tarefa': 'break-down-task',
  'resumir-conteudo': 'summarize-content', 'revisar-entrega': 'review-deliverable',
});

/** Copia as skills iniciais que ainda não existem (nunca sobrescreve o que o dono editou). */
export function seedSkills() {
  const dir = skillsDir();
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(SEED)) return;
  // nomes antigos (em português) viram os novos, guardando o que o dono editou
  for (const [old, newValue] of Object.entries(OLD_NAMES)) {
    const fromPath = path.join(dir, `${old}.md`), toPath = path.join(dir, `${newValue}.md`);
    if (fs.existsSync(fromPath) && !fs.existsSync(toPath)) {
      fs.renameSync(fromPath, toPath);
      fs.writeFileSync(toPath, fs.readFileSync(toPath, 'utf8').replace(/^name:\s*.+$/m, `name: ${newValue}`));
    }
  }
  for (const f of fs.readdirSync(SEED)) {
    if (f.endsWith('.md') && !fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(SEED, f), path.join(dir, f));
  }
}

function meta(file) {
  const txt = fs.readFileSync(file, 'utf8');
  const fm = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const get = (k) => fm.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim();
  const displayName = path.basename(file, '.md');
  return { name: get('name') ?? displayName, file: displayName, description: get('description') ?? '' };
}

export function listSkills() {
  try {
    return fs.readdirSync(skillsDir()).filter((f) => f.endsWith('.md')).map((f) => meta(path.join(skillsDir(), f)));
  } catch { return []; }
}

export function readSkill(nameText) {
  const targetPath = slug(String(nameText).replace(/\.md$/i, ''));
  const found = listSkills().find((s) => slug(s.file) === targetPath || slug(s.name) === targetPath);
  if (!found) return `Skill "${nameText}" não existe. Skills disponíveis: ${listSkills().map((s) => s.name).join(', ') || 'nenhuma'}.`;
  return fs.readFileSync(path.join(skillsDir(), found.file + '.md'), 'utf8');
}

export function writeSkill(nameText, bodyText) {
  const fileName = slug(String(nameText).replace(/\.md$/i, '')) || 'skill';
  fs.mkdirSync(skillsDir(), { recursive: true });
  fs.writeFileSync(path.join(skillsDir(), fileName + '.md'), String(bodyText));
  return `Skill salva: ${fileName}.md`;
}

/** Linha para o prompt: o agente sabe que skills existem e consulta a que precisar. */
export function skillsSummary() {
  const l = listSkills();
  if (!l.length) return '';
  return `Skills disponíveis (procedimentos prontos; leia com ler_skill antes de fazer algo parecido):\n${l.map((s) => `- ${s.name}: ${s.description}`).join('\n')}`;
}
