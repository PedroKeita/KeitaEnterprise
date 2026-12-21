// Owner decisions: when an agent needs a choice from you, the task stops (without spending quota),
// the question goes to the Decisions screen and the task resumes with the answer.
// Pure: builds, checks and summarizes decisions, with no state or AI. Easy to test.

export interface DecisionOption {
  titulo: string;
  detalhe?: string;
}

/** Open question on a task (the task's `decisao` field, in data). */
export interface Decision {
  pergunta: string;
  contexto: string;
  opcoes: DecisionOption[];
  /** Index of the option the agent recommends, or null. */
  recomendada: number | null;
  /** 'agente' = the agent used pedir_decisao; 'resposta' = the final answer was a question to the owner. */
  origem: 'agente' | 'resposta';
  agentId: string;
  pedidaEm: number;
  /** Text the agent had already written when it asked (only when the origin is the answer). */
  rascunho?: string;
  /** Permission request for a connector tool (options: allow once, always allow, block). */
  mcp?: { connector: string; tool: string; key: string };
}

/** Already answered decision (the task's `decisoes` field). */
export interface AnsweredDecision {
  pergunta: string;
  resposta: string;
  rascunho?: string;
  em: number;
}

export const MAX_OPTIONS = 5;
const MAX_QUESTION = 300;
const MAX_CONTEXT = 1200;
const MAX_TITLE = 120;
const MAX_DETAIL = 300;
const MAX_DRAFT = 2000;

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Reads the pedir_decisao tool arguments. Returns the decision or an error for the agent to fix. */
export function decisionFromTool(input: any, agentId: string, now = Date.now()): { decision?: Decision; error?: string } {
  const pergunta = clip(input?.pergunta, MAX_QUESTION);
  if (pergunta.length < 5) return { error: 'Write the question for the owner in "pergunta".' };
  const raw = Array.isArray(input?.opcoes) ? input.opcoes : [];
  const opcoes = raw
    .map((o) => (typeof o === 'string' ? { titulo: clip(o, MAX_TITLE) } : { titulo: clip(o?.titulo, MAX_TITLE), detalhe: clip(o?.detalhe, MAX_DETAIL) || undefined }))
    .filter((o) => o.titulo)
    .slice(0, MAX_OPTIONS);
  const rec = Number.isInteger(input?.recomendada) && input.recomendada >= 0 && input.recomendada < opcoes.length ? input.recomendada : null;
  return { decision: { pergunta, contexto: clip(input?.contexto, MAX_CONTEXT), opcoes, recomendada: rec, origem: 'agente', agentId, pedidaEm: now } };
}

// Phrases of someone asking the owner for a choice or confirmation (English and Portuguese: the owner may write in either).
const ASKS = /\b(would you (prefer|like)|do you (prefer|want)|which (one|option|path|approach|do you)|want me to|should I (go|continue|proceed|use|do)|can I (go ahead|continue|proceed)|let me know|(please|could you|can you) confirm|what do you (think|prefer|decide)|how would you like|voc[eê] prefere|prefere que|qual (voc[eê]|das op[cç][oõ]es|op[cç][aã]o|caminho)|quer que eu|deseja que eu|posso (seguir|continuar|prosseguir|fazer)|devo (seguir|continuar|usar|fazer)|me (diga|confirme|avise)|confirma(r)? (se|que|qual)|pode confirmar|o que voc[eê] (acha|prefere|decide)|como (voc[eê] )?prefere)\b/i;
// A question addressed to you: second person (you, your…). "What is the capital? Brasília." doesn't count.
const SECOND_PERSON = /\b(you|your|yours|voc[eê]s?|sua|suas|seu|seus|te|contigo|prefere|quer|deseja|pode|consegue|topa)\b/i;
// A request for an answer without a question mark: "Let me know…", "I'll wait for your answer".
const REQUEST = /\b(let me know|tell me|please (confirm|reply|answer|tell me|let me know)|(I'?ll|I will) wait for your|waiting for your (answer|reply|decision|confirmation)|I need (you to|to know|your)|once you (reply|answer|confirm|tell me)|me (diga|conte|fale|avise|confirme|responda|passe|mande|informe)|aguardo (a |o )?(sua|seu)|preciso (que voc[eê]|saber|da sua)|assim que voc[eê] (responder|confirmar|disser))\b/i;
// How far back to look for the question (the last part of the answer).
const TAIL_PARAGRAPHS = 5;

const plain = (t: string) => t.replace(/[*_`#>]/g, '').replace(/^\s*[-•]\s*/, '').trim();
const sentences = (paragraph: string) => paragraph.split(/(?<=[?.!])\s+|\n+/).map(plain).filter(Boolean);
const isQuestion = (sent: string) => sent.endsWith('?') && (ASKS.test(sent) || SECOND_PERSON.test(sent));
const isRequest = (sent: string) => REQUEST.test(sent);

// A short answer with no saved file that asks the owner something is almost always stopped waiting for them.
const SHORT_ANSWER = 2500;
// An offer of help at the end of a deliverable ("Want me to go deeper?") is not a request: the deliverable is done.
const OFFER = /^(and )?(would you like|do you want|want) me to (also |still )?(expand|detail|elaborate|explain|go deeper|do more|help|create more|add more)|^I can (also|help|expand|elaborate|explain|go deeper)|^if you('d)? (like|want|need|prefer)|^(e )?(quer|deseja|gostaria|prefere) que eu (tamb[eé]m |ainda )?(detalhe|aprofunde|expanda|explique|fa[cç]a mais|ajude|crie mais|adicione mais)|^posso (tamb[eé]m|ajudar|detalhar|aprofundar|explicar)|^se (quiser|precisar|preferir)/i;

interface Ask { pergunta: string; opcoes: DecisionOption[] }

/** A list right after the question (2 to 5 items) becomes options: "**Studies**: English…" → title "Studies", detail "English…". */
function optionsAfter(paragraphs: string[], index: number): DecisionOption[] {
  const next = paragraphs[index + 1] ?? '';
  const lines = next.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > MAX_OPTIONS || !lines.every((l) => /^([-*•]|\d+[.)])\s+/.test(l))) return [];
  return lines.map((l) => {
    const item = l.replace(/^([-*•]|\d+[.)])\s+/, '');
    const bold = /^\*\*(.+?)\*\*\s*[:—–-]?\s*(.*)$/.exec(item);
    const colon = /^([^:]{2,60}):\s*(.+)$/.exec(plain(item));
    const [titulo, detalhe] = bold ? [bold[1], bold[2]] : colon ? [colon[1], colon[2]] : [plain(item), ''];
    return { titulo: clip(plain(titulo), MAX_TITLE), ...(detalhe && { detalhe: clip(plain(detalhe), MAX_DETAIL) }) };
  });
}

/** Finds the request to the owner at the end of the answer. In a short answer with no saved deliverable, it is enough for the last paragraphs
 *  to ask you something; in a long or saved deliverable, the last paragraph must ask for something (an offer of help doesn't count).
 *  The question shown is the first one in that part. */
export function findAsk(textValue: unknown, delivered = false): Ask | null {
  const t = String(textValue ?? '').trim();
  if (!t) return null;
  const paragraphs = t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const asks = (p: string) => sentences(p).some((x) => isQuestion(x) || isRequest(x));
  // long or already saved deliverable: stop only if the last paragraph really asks for something (not an offer of help)
  const long = delivered || t.length > SHORT_ANSWER;
  if (long && !sentences(paragraphs.at(-1) ?? '').some((x) => (isQuestion(x) || isRequest(x)) && !OFFER.test(x))) return null;
  const start = Math.max(0, paragraphs.length - TAIL_PARAGRAPHS);
  const first = paragraphs.findIndex((p, i) => i >= start && asks(p));
  if (first < 0) return null;
  const sentence = sentences(paragraphs[first]).find((x) => isQuestion(x) || isRequest(x));
  return { pergunta: clip(sentence, MAX_QUESTION), opcoes: optionsAfter(paragraphs, first) };
}

/** Just the question (or null). */
export function ownerQuestion(textValue: unknown, delivered = false): string | null {
  return findAsk(textValue, delivered)?.pergunta ?? null;
}

/** Decision built from an answer that asks the owner something. The list right after the question becomes options;
 *  without a list, the owner answers in text. `delivered`: the task already saved a file (then it only counts if the end asks for an answer). */
export function decisionFromAnswer(textValue: string, agentId: string, now = Date.now(), delivered = false): Decision | null {
  const ask = findAsk(textValue, delivered);
  if (!ask) return null;
  const draft = String(textValue).trim();
  return { pergunta: ask.pergunta, contexto: clip(plain(draft).slice(-MAX_CONTEXT), MAX_CONTEXT), opcoes: ask.opcoes, recomendada: null, origem: 'resposta', agentId, pedidaEm: now, rascunho: draft.slice(0, MAX_DRAFT) };
}

/** Text of the owner's answer: the chosen option and/or what they wrote. Error if nothing valid came. */
export function ownerAnswer(d: Decision, choice: unknown, freeText: unknown): { resposta?: string; error?: string } {
  const text = clip(freeText, 1000);
  const i = choice === null || choice === undefined || choice === '' ? null : Number(choice);
  if (i !== null && (!Number.isInteger(i) || i < 0 || i >= d.opcoes.length)) return { error: 'Invalid option' };
  if (i === null && !text) return { error: 'Pick an option or write your answer' };
  const opt = i !== null ? d.opcoes[i] : null;
  return { resposta: [opt && `${opt.titulo}${opt.detalhe ? ` (${opt.detalhe})` : ''}`, text].filter(Boolean).join('. Owner note: ') };
}

/** Text for the agent when the task resumes: what it asked and what the owner answered. */
export function decisionsSummary(list: AnsweredDecision[] | undefined): string {
  if (!list?.length) return '';
  const items = list.map((d, i) => `${i + 1}. You asked: ${d.pergunta}\n   The owner answered: ${d.resposta}${d.rascunho ? `\n   Your draft up to that point:\n${d.rascunho}` : ''}`);
  return ['## Owner decisions', 'You stopped to ask and the owner has answered. Follow the answer and continue the task from where you stopped, without asking the same thing again.', '', ...items].join('\n');
}
