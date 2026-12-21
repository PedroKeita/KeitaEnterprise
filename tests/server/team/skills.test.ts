import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// uses a temporary data folder so the real company is never touched; KEITA_DATA_DIR switches to the installed
// layout, where the starter skills come from <app>/skills, so the app folder gets a copy of server/skills
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-skills-'));
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-app-'));
fs.cpSync(path.join(import.meta.dirname, '..', '..', '..', 'server', 'skills'), path.join(appDir, 'skills'), { recursive: true });
process.env.KEITA_APP_DIR = appDir;
const { seedSkills, skillsDir, contentHash } = await import('../../../server/team/skills.ts');

// the weekly-plan starter skill exactly as it shipped in Portuguese
const PORTUGUESE_WEEKLY_PLAN = `---
name: weekly-plan
description: Monta o plano da semana distribuindo faculdade, trabalho, estudos e projetos em blocos de tempo.
---
# Plano semanal

1. Colete: aulas e provas (faculdade), horário de trabalho, metas de estudo (idiomas, programação) e projetos pessoais.
2. Coloque primeiro o que tem horário fixo (aulas, trabalho, entregas).
3. Reserve blocos para estudo: curtos e frequentes (30 a 60 min) valem mais que um bloco longo.
4. Reserve 1 bloco para projetos pessoais e 1 folga para imprevistos.
5. Confira prazos da semana seguinte e adiante o que for preciso.

Formato da entrega: tabela segunda a domingo com colunas Manhã, Tarde, Noite, e uma lista "Prazos desta semana".
`;

test('an untouched Portuguese starter skill is replaced by the English one, even with Windows line endings', () => {
  const dir = skillsDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'weekly-plan.md'), PORTUGUESE_WEEKLY_PLAN.replace(/\n/g, '\r\n'));
  seedSkills();
  assert.match(fs.readFileSync(path.join(dir, 'weekly-plan.md'), 'utf8'), /# Weekly plan/);
});

test('a skill the owner edited is kept as it is', () => {
  const file = path.join(skillsDir(), 'prioritize-tasks.md');
  fs.writeFileSync(file, '---\nname: prioritize-tasks\n---\nMy version');
  seedSkills();
  assert.equal(fs.readFileSync(file, 'utf8'), '---\nname: prioritize-tasks\n---\nMy version');
});

test('every starter skill is in English and has a name and description', () => {
  seedSkills();
  for (const f of fs.readdirSync(skillsDir()).filter((x) => x.endsWith('.md') && x !== 'prioritize-tasks.md')) {
    const text = fs.readFileSync(path.join(skillsDir(), f), 'utf8');
    assert.match(text, /^---\r?\nname: [a-z-]+\r?\ndescription: .+\r?\n---/, f);
    assert.doesNotMatch(text, /\b(Formato da entrega|Use quando|Liste|Confira)\b/, f);
  }
  assert.equal(contentHash('a\r\nb'), contentHash('a\nb'));
});
