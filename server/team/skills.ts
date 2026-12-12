// Skills: procedimentos curtos (arquivos .md) que os agentes consultam para trabalhar melhor.
// Ficam no cofre do Obsidian ("Escritório IA/Skills"), então o dono também pode ler e editar.
// Se não houver cofre, usam a pasta data/skills.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { state, DATA_DIR, slug } from '../core/store.ts';

const SEED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');

export function skillsDir() {
  const v = state.settings.obsidianVault;
  return v && fs.existsSync(v) ? path.join(v, 'Escritório IA', 'Skills') : path.join(DATA_DIR, 'skills');
}

const NOMES_ANTIGOS = Object.freeze({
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
  for (const [antigo, novo] of Object.entries(NOMES_ANTIGOS)) {
    const de = path.join(dir, `${antigo}.md`), para = path.join(dir, `${novo}.md`);
    if (fs.existsSync(de) && !fs.existsSync(para)) {
      fs.renameSync(de, para);
      fs.writeFileSync(para, fs.readFileSync(para, 'utf8').replace(/^name:\s*.+$/m, `name: ${novo}`));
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
  const nome = path.basename(file, '.md');
  return { name: get('name') ?? nome, file: nome, description: get('description') ?? '' };
}

export function listSkills() {
  try {
    return fs.readdirSync(skillsDir()).filter((f) => f.endsWith('.md')).map((f) => meta(path.join(skillsDir(), f)));
  } catch { return []; }
}

export function readSkill(nome) {
  const alvo = slug(String(nome).replace(/\.md$/i, ''));
  const achada = listSkills().find((s) => slug(s.file) === alvo || slug(s.name) === alvo);
  if (!achada) return `Skill "${nome}" não existe. Skills disponíveis: ${listSkills().map((s) => s.name).join(', ') || 'nenhuma'}.`;
  return fs.readFileSync(path.join(skillsDir(), achada.file + '.md'), 'utf8');
}

export function writeSkill(nome, conteudo) {
  const arq = slug(String(nome).replace(/\.md$/i, '')) || 'skill';
  fs.mkdirSync(skillsDir(), { recursive: true });
  fs.writeFileSync(path.join(skillsDir(), arq + '.md'), String(conteudo));
  return `Skill salva: ${arq}.md`;
}

/** Linha para o prompt: o agente sabe que skills existem e consulta a que precisar. */
export function skillsResumo() {
  const l = listSkills();
  if (!l.length) return '';
  return `Skills disponíveis (procedimentos prontos; leia com ler_skill antes de fazer algo parecido):\n${l.map((s) => `- ${s.name}: ${s.description}`).join('\n')}`;
}
