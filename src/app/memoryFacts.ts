// An employee's memory as facts (W17b): the file keeps one line per fact, newest first. Pure.
export interface Fact { date: string; text: string; from: string }
const SOURCE = ' · from: ';
/** Memory file → facts (newest first): "- 2026-12-21 The database is PostgreSQL · from: Migrate". Pure. */
export function parseFacts(textValue: string): Fact[] {
  return String(textValue ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.replace(/^-\s*/, '').match(/^(\d{4}-\d{2}-\d{2})\s+(.*)$/);
    const body = m ? m[2] : l.replace(/^-\s*/, '');
    const [text, from = ''] = body.split(SOURCE);
    return { date: m?.[1] ?? '', text: text.trim(), from: from.trim() };
  });
}
export const factsText = (facts: Fact[]) => facts.map((f) => `- ${f.date ? `${f.date} ` : ''}${f.text}${f.from ? `${SOURCE}${f.from}` : ''}`).join('\n') + (facts.length ? '\n' : '');
