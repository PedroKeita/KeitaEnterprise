// Skills: procedimentos curtos (arquivos .md) que os agentes consultam para trabalhar melhor.
// Ficam no cofre do Obsidian ("Escritório IA/Skills"), então o dono também pode ler e editar.
// Se não houver cofre, usam a pasta data/skills.
import fs from 'node:fs';
import crypto from 'node:crypto';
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

// SHA-1 of the starter skills as they shipped in Portuguese. A copy that still matches was never edited by
// the owner, so seedSkills replaces it with the English version; edited copies are left alone.
const PORTUGUESE_SEEDS = new Set([
  '8383640ce1a2379a7c239338270766488667a4db', '35463634391581905cc47b960d6a904e3bae30f1',
  '960546d13d487a1de8d53860990f90398f1d4780', '21deee51434d29b6928d4fb190553a3de556ff37',
  '26ac2405a6eecaaf8576dbfd79821abcb3e69451', '63efcb45013c444b9201c294c3b8ca4026ec2b58',
  '305004c79e1b661a398c242fbc51b610ffa4787e', '55797d8d3fc3f6c523f33563444fcaa417fd035d',
]);
export const contentHash = (text: string) => crypto.createHash('sha1').update(text.replace(/\r\n/g, '\n')).digest('hex');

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
    if (!f.endsWith('.md')) continue;
    const target = path.join(dir, f);
    const untouchedPortuguese = fs.existsSync(target) && PORTUGUESE_SEEDS.has(contentHash(fs.readFileSync(target, 'utf8')));
    if (!fs.existsSync(target) || untouchedPortuguese) fs.copyFileSync(path.join(SEED, f), target);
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
