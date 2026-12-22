// UI utilities: element lookup, API calls, toasts, dates and markdown.
import { escape } from '../scene/office.ts';
export { escape };

export const $ = (s: string, el: ParentNode = document): any => el.querySelector(s);
export const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];
export const RANKS = { diretora: 'Director', chefe: 'Head', braco: 'Right hand', agente: 'Agent' };
export const STATUS = { pendente: 'Pending', em_andamento: 'In progress', aguardando: 'Waiting for colleague', precisa_dono: 'Needs you', pausada: 'Paused', concluida: 'Done', erro: 'Error', interrompida: 'Interrupted' };

export const api = async (url: string, opts: { method?: string; body?: unknown } = {}): Promise<any> => {
  const res = await fetch('/api' + url, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Keita': '1' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || 'Error');
  // an HTML page instead of data means an old server (new route not loaded yet)
  if (ct.includes('text/html')) throw new Error('The server answered without data; restart the app');
  return data;
};


export const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return new Date(ts).toLocaleDateString('en-US');
};


export interface ToastAction { label: string; run: () => unknown }
/** Durations (V2 handoff 15.1): 5 s to confirm what was done, 10 s when it can be undone; errors 12 s. */
export const TOAST_MS = { plain: 5000, undo: 10000, error: 12000 };

/** Notice at the bottom. `action` adds one button (Undo, View, Open…); Undo keeps it on screen for 10 s. */
export function toast(text, kind = '', action?: ToastAction) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.setAttribute('role', kind === 'erro' ? 'alert' : 'status');
  const span = document.createElement('span');
  span.textContent = String(text).replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '');
  el.append(span);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-act'; b.textContent = action.label;
    b.addEventListener('click', () => { el.remove(); Promise.resolve(action.run()).catch((e) => toast(e?.message ?? String(e), 'erro')); });
    el.append(b);
  }
  // errors stay longer and can be dismissed
  if (kind === 'erro') {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'toast-x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Close notice');
    x.addEventListener('click', () => el.remove());
    el.append(x);
  }
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'erro' ? TOAST_MS.error : action && /^undo$/i.test(action.label) ? TOAST_MS.undo : TOAST_MS.plain);
}

/** Simple markdown (headings, lists, tables, bold, code). */
export function md(src = '') {
  const blocks = [];
  let s = escape(src).replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => `\u0000${blocks.push(code) - 1}\u0000`);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  const out = [];
  let list = null;
  // splits the table row into cells without breaking what is inside backticks
  const cells = (l) => {
    const t = l.trim().replace(/^\|/, '').replace(/\|$/, '');
    const r = []; let cur = '', cod = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '`') cod = !cod;
      if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
      if (c === '|' && !cod) { r.push(cur.trim()); cur = ''; } else cur += c;
    }
    r.push(cur.trim());
    return r;
  };
  const lines = s.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (/^\s*\|/.test(line)) {
      if (list) { out.push(`</${list}>`); list = null; }
      const rows = [line];
      // joins the table rows, even with blank lines between them
      for (let k = n + 1; k < lines.length; k++) {
        if (/^\s*\|/.test(lines[k])) { rows.push(lines[k]); n = k; } else if (!lines[k].trim()) continue; else break;
      }
      const sep = rows.length > 1 && /^[\s|:-]+$/.test(rows[1]) && rows[1].includes('-');
      const head = sep ? cells(rows[0]) : null;
      const body = rows.slice(sep ? 2 : 0).map(cells);
      out.push(`<div class="tabela"><table>${head ? `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)/);
    const li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    const ordered = /^\s*\d+\./.test(line);
    if (li) {
      const tag = ordered ? 'ol' : 'ul';
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join('').replace(/<p>\u0000(\d+)\u0000<\/p>|\u0000(\d+)\u0000/g, (_, a, b) => `<pre><code>${blocks[a ?? b]}</code></pre>`);
}
