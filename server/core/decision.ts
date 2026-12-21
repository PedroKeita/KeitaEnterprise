// Decisões do dono: quando um agente precisa de uma escolha sua, a tarefa para (sem gastar cota),
// a pergunta vai para a tela Decisões e a tarefa retoma com a resposta.
// Puro: monta, confere e resume decisões, sem estado nem IA. Fácil de testar.

export interface DecisionOption {
  titulo: string;
  detalhe?: string;
}

/** Pergunta aberta numa tarefa (campo `decisao` da tarefa, em dados). */
export interface Decision {
  pergunta: string;
  contexto: string;
  opcoes: DecisionOption[];
  /** Índice da opção recomendada pelo agente, ou null. */
  recomendada: number | null;
  /** 'agente' = o agente usou pedir_decisao; 'resposta' = a resposta final era uma pergunta ao dono. */
  origem: 'agente' | 'resposta';
  agentId: string;
  pedidaEm: number;
  /** Texto que o agente já tinha escrito quando perguntou (só quando a origem é a resposta). */
  rascunho?: string;
}

/** Decisão já respondida (campo `decisoes` da tarefa). */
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

/** Lê os argumentos da ferramenta pedir_decisao. Devolve a decisão ou um erro para o agente corrigir. */
export function decisionFromTool(input: any, agentId: string, now = Date.now()): { decision?: Decision; error?: string } {
  const pergunta = clip(input?.pergunta, MAX_QUESTION);
  if (pergunta.length < 5) return { error: 'Escreva a pergunta para o dono em "pergunta".' };
  const raw = Array.isArray(input?.opcoes) ? input.opcoes : [];
  const opcoes = raw
    .map((o) => (typeof o === 'string' ? { titulo: clip(o, MAX_TITLE) } : { titulo: clip(o?.titulo, MAX_TITLE), detalhe: clip(o?.detalhe, MAX_DETAIL) || undefined }))
    .filter((o) => o.titulo)
    .slice(0, MAX_OPTIONS);
  const rec = Number.isInteger(input?.recomendada) && input.recomendada >= 0 && input.recomendada < opcoes.length ? input.recomendada : null;
  return { decision: { pergunta, contexto: clip(input?.contexto, MAX_CONTEXT), opcoes, recomendada: rec, origem: 'agente', agentId, pedidaEm: now } };
}

// Frases de quem está pedindo uma escolha ou confirmação ao dono.
const ASKS = /\b(voc[eê] prefere|prefere que|qual (voc[eê]|das op[cç][oõ]es|op[cç][aã]o|caminho)|quer que eu|deseja que eu|posso (seguir|continuar|prosseguir|fazer)|devo (seguir|continuar|usar|fazer)|me (diga|confirme|avise)|confirma(r)? (se|que|qual)|pode confirmar|o que voc[eê] (acha|prefere|decide)|como (voc[eê] )?prefere)\b/i;
// Pergunta feita a você: segunda pessoa (você, sua, seu, te…). "Qual é a capital? Brasília." não conta.
const SECOND_PERSON = /\b(voc[eê]s?|sua|suas|seu|seus|te|contigo|prefere|quer|deseja|pode|consegue|topa)\b/i;
// Pedido de resposta sem ponto de interrogação: "Me diga…", "Aguardo sua resposta".
const REQUEST = /\b(me (diga|conte|fale|avise|confirme|responda|passe|mande|informe)|aguardo (a |o )?(sua|seu)|preciso (que voc[eê]|saber|da sua)|assim que voc[eê] (responder|confirmar|disser))\b/i;
// Até onde procurar a pergunta (a última parte da resposta).
const TAIL_PARAGRAPHS = 5;

const plain = (t: string) => t.replace(/[*_`#>]/g, '').replace(/^\s*[-•]\s*/, '').trim();
const sentences = (paragraph: string) => paragraph.split(/(?<=[?.!])\s+|\n+/).map(plain).filter(Boolean);
const isQuestion = (sent: string) => sent.endsWith('?') && (ASKS.test(sent) || SECOND_PERSON.test(sent));
const isRequest = (sent: string) => REQUEST.test(sent);

// Resposta curta e sem arquivo salvo que pergunta algo ao dono quase sempre está parada esperando ele.
const SHORT_ANSWER = 2500;
// Oferta de ajuda no fim de uma entrega ("Quer que eu detalhe mais?") não é pedido: a entrega já está pronta.
const OFFER = /^(e )?(quer|deseja|gostaria|prefere) que eu (tamb[eé]m |ainda )?(detalhe|aprofunde|expanda|explique|fa[cç]a mais|ajude|crie mais|adicione mais)|^posso (tamb[eé]m|ajudar|detalhar|aprofundar|explicar)|^se (quiser|precisar|preferir)/i;

interface Ask { pergunta: string; opcoes: DecisionOption[] }

/** Lista logo depois da pergunta (2 a 5 itens) vira opções: "**Estudos**: inglês…" → título "Estudos", detalhe "inglês…". */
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

/** Acha o pedido ao dono no fim da resposta. Numa resposta curta e sem entrega salva, basta os parágrafos finais
 *  perguntarem algo a você; numa entrega longa ou salva, o último parágrafo precisa pedir algo (oferta de ajuda não conta).
 *  A pergunta mostrada é a primeira desse trecho. */
export function findAsk(textValue: unknown, delivered = false): Ask | null {
  const t = String(textValue ?? '').trim();
  if (!t) return null;
  const paragraphs = t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const asks = (p: string) => sentences(p).some((x) => isQuestion(x) || isRequest(x));
  // entrega longa ou já salva: só para se o último parágrafo pedir algo de verdade (não uma oferta de ajuda)
  const long = delivered || t.length > SHORT_ANSWER;
  if (long && !sentences(paragraphs.at(-1) ?? '').some((x) => (isQuestion(x) || isRequest(x)) && !OFFER.test(x))) return null;
  const start = Math.max(0, paragraphs.length - TAIL_PARAGRAPHS);
  const first = paragraphs.findIndex((p, i) => i >= start && asks(p));
  if (first < 0) return null;
  const sentence = sentences(paragraphs[first]).find((x) => isQuestion(x) || isRequest(x));
  return { pergunta: clip(sentence, MAX_QUESTION), opcoes: optionsAfter(paragraphs, first) };
}

/** Só a pergunta (ou null). */
export function ownerQuestion(textValue: unknown, delivered = false): string | null {
  return findAsk(textValue, delivered)?.pergunta ?? null;
}

/** Decisão montada a partir de uma resposta que pergunta algo ao dono. A lista logo depois da pergunta vira opções;
 *  sem lista, o dono responde em texto. `delivered`: a tarefa já salvou arquivo (aí só vale se o fim pedir resposta). */
export function decisionFromAnswer(textValue: string, agentId: string, now = Date.now(), delivered = false): Decision | null {
  const ask = findAsk(textValue, delivered);
  if (!ask) return null;
  const draft = String(textValue).trim();
  return { pergunta: ask.pergunta, contexto: clip(plain(draft).slice(-MAX_CONTEXT), MAX_CONTEXT), opcoes: ask.opcoes, recomendada: null, origem: 'resposta', agentId, pedidaEm: now, rascunho: draft.slice(0, MAX_DRAFT) };
}

/** Texto da resposta do dono: a opção escolhida e/ou o que ele escreveu. Erro se não veio nada válido. */
export function ownerAnswer(d: Decision, choice: unknown, freeText: unknown): { resposta?: string; error?: string } {
  const text = clip(freeText, 1000);
  const i = choice === null || choice === undefined || choice === '' ? null : Number(choice);
  if (i !== null && (!Number.isInteger(i) || i < 0 || i >= d.opcoes.length)) return { error: 'Opção inválida' };
  if (i === null && !text) return { error: 'Escolha uma opção ou escreva a sua resposta' };
  const opt = i !== null ? d.opcoes[i] : null;
  return { resposta: [opt && `${opt.titulo}${opt.detalhe ? ` (${opt.detalhe})` : ''}`, text].filter(Boolean).join('. Observação do dono: ') };
}

/** Texto para o agente quando a tarefa retoma: o que ele perguntou e o que o dono respondeu. */
export function decisionsSummary(list: AnsweredDecision[] | undefined): string {
  if (!list?.length) return '';
  const items = list.map((d, i) => `${i + 1}. Você perguntou: ${d.pergunta}\n   O dono respondeu: ${d.resposta}${d.rascunho ? `\n   Seu rascunho até ali:\n${d.rascunho}` : ''}`);
  return ['## Decisões do dono', 'Você parou para perguntar e o dono já respondeu. Siga a resposta e continue a tarefa de onde parou, sem perguntar de novo o mesmo.', '', ...items].join('\n');
}
