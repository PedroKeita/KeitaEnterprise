// Difficulty rating: the (free) local AI reads the task first and easy ones don't go to Claude.
// Pure here; agents.ts is what calls the AI. Stored values stay 'facil' | 'dificil'.

export type Difficulty = 'facil' | 'dificil';

const MAX_DESCRIPTION = 2000;

export function classificationPrompt(task: { title?: string; description?: string }): string {
  const desc = String(task.description ?? '').slice(0, MAX_DESCRIPTION);
  return `Rate how hard this task is for an AI.
EASY: summarize, rewrite, translate, list, answer something directly, short text, no research and no long reasoning.
HARD: plan, analyze in depth, choose between options, write or review code, several steps, needs specialized knowledge.
Answer with ONE word: EASY or HARD.

Task: ${task.title ?? ''}
${desc}`;
}

export function readDifficulty(textValue: unknown): Difficulty | null {
  const t = String(textValue ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase();
  const easy = /\b(EASY|FACIL)\b/.test(t), hard = /\b(HARD|DIFICIL)\b/.test(t);
  if (easy === hard) return null; // neither or both: undecided
  return easy ? 'facil' : 'dificil';
}
