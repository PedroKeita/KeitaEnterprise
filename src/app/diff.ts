// Unified diff → files, hunks and numbered lines, for the review with notes per line (V2 / O2). Pure.
export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }
export interface DiffFile { path: string; added: number; removed: number; hunks: { header: string; lines: DiffLine[] }[] }

export function parseUnified(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null, hunk = null, oldNo = 0, newNo = 0;
  for (const raw of String(diff ?? '').split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(raw);
      file = { path: m ? m[1] : raw.slice(11), added: 0, removed: 0, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (raw.startsWith('+++ ')) { const p = raw.slice(4).replace(/^b\//, ''); if (p !== '/dev/null') file.path = p; continue; }
    if (raw.startsWith('--- ') || raw.startsWith('index ') || raw.startsWith('new file') || raw.startsWith('deleted file') || raw.startsWith('similarity') || raw.startsWith('rename ')) continue;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (h) { oldNo = Number(h[1]); newNo = Number(h[2]); hunk = { header: raw, lines: [] }; file.hunks.push(hunk); continue; }
    if (!hunk || raw.startsWith('\\')) continue;
    if (raw.startsWith('+')) { hunk.lines.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo: newNo++ }); file.added++; }
    else if (raw.startsWith('-')) { hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++, newNo: null }); file.removed++; }
    else if (raw.startsWith(' ')) hunk.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
  }
  return files;
}

/** Notes per line become the change request the agent reads. */
export function notesText(notes: { path: string; line: number; quote: string; note: string }[]): string {
  if (!notes.length) return '';
  return ['Notes on the code (file:line):', ...notes.map((n) => `- ${n.path}:${n.line} (\`${n.quote.trim().slice(0, 80)}\`): ${n.note.trim()}`)].join('\n');
}
