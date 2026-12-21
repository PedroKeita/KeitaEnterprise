// Agent memory (V2 / O8, decision D17; idea from Orca's MEMORY.md): one file per agent in data/memoria/,
// one fact per line, newest first, with date and where it came from. The owner edits it on the agent's panel.
// Only the first 200 lines go into the prompt; the rest stays on disk.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.ts';

export const MEMORY_LINE_CAP = 200;
export const MAX_FACT = 300;
export const MAX_MEMORY = 64 * 1024;
const SOURCE = ' · from: ';

const dir = () => path.join(DATA_DIR, 'memoria');
const fileOf = (agentId: string) => {
  if (!/^[a-z0-9_-]+$/i.test(agentId)) throw new Error('Invalid agent');
  return path.join(dir(), `${agentId}.md`);
};

export function readMemory(agentId: string): string {
  try { return fs.readFileSync(fileOf(agentId), 'utf8'); } catch { return ''; }
}

export function writeMemory(agentId: string, text: string) {
  const clean = String(text ?? '').replace(/\r\n/g, '\n');
  if (Buffer.byteLength(clean, 'utf8') > MAX_MEMORY) throw new Error('Memory is too long (64 KB). Remove old lines.');
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(fileOf(agentId), clean, 'utf8');
}

/** Puts a fact at the top (newest first); the same fact again only moves up. Pure. */
export function addFact(text: string, fact: string, date: string, source = ''): string {
  const f = String(fact ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FACT);
  if (!f) return text;
  const src = String(source ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const lines = String(text ?? '').split('\n').filter((l) => l.trim() !== '');
  const same = (l: string) => l.replace(/^-\s*(\d{4}-\d{2}-\d{2}\s+)?/, '').split(SOURCE)[0].trim().toLowerCase() === f.toLowerCase();
  const kept = lines.filter((l) => !same(l));
  return [`- ${date} ${f}${src ? `${SOURCE}${src}` : ''}`, ...kept].join('\n') + '\n';
}

/** What goes into the prompt: the first lines, and a note of how many stayed out. Pure. */
export function memoryForPrompt(text: string, cap = MEMORY_LINE_CAP): string {
  const lines = String(text ?? '').split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) return '';
  const shown = lines.slice(0, cap);
  const left = lines.length - shown.length;
  return `\n# What you remember (your memory; the owner can edit it)\n${shown.join('\n')}${left ? `\n(${left} older lines not loaded)` : ''}\n`;
}
