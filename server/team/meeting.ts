// Reunião geral com o CEO: quem responde, fila de falas e ata.
import fs from 'node:fs';
import path from 'node:path';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, DELIVERABLES_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_RIGHT_HAND } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsSummary } from './skills.ts';
import { listProject, readProject, searchProject, projectRoots } from '../code/projects.ts';
import { escapeRegex } from '../core/validation.ts';
import { writeProjectFile, editFile, verifyProject, canWrite } from '../code/writer.ts';
import type { Tool, Routine } from '../core/types.ts';
import { rankOf, systemPrompt } from './hierarchy.ts';
import { chat, sleep } from './agents.ts';

// ---------- reunião geral com o CEO ----------
export const CEO = () => `${state.settings.ownerName || 'CEO'} (CEO)`;
export const meeting = () => (state.reuniao ??= { ativa: false, mensagens: [] });
export const nameOf = (m) => (m.from === 'ceo' ? CEO() : findAgent(m.from)?.name ?? 'Alguém');

/** Resumo do que foi dito na última reunião geral: entra no prompt de todos para lembrarem. */
export function meetingMinutes() {
  const r = state.reuniao;
  if (!r?.mensagens?.length) return '';
  const textLines = r.mensagens.slice(-16).map((m) => `${nameOf(m)}: ${m.text.slice(0, 300)}`);
  const when = new Date(r.inicio ?? r.mensagens[0].at).toLocaleString('pt-BR');
  return `\n${r.ativa ? 'Reunião geral com o CEO acontecendo agora' : `Última reunião geral com o CEO (${when})`}. Leve em conta o que foi combinado:\n${textLines.join('\n')}\n`;
}

export function beginMeeting() {
  state.reuniao = { ativa: true, inicio: Date.now(), mensagens: [] };
  changed();
  emit({ type: 'reuniao', acao: 'inicio' });
}

export function closeMeeting() {
  const r = meeting();
  r.ativa = false;
  r.fim = Date.now();
  changed();
  emit({ type: 'reuniao', acao: 'fim' });
}

export const stripAccents = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Quem responde: quem foi chamado pelo nome; senão diretoria e chefes (ou todos / ninguém). */
export function whoAnswers(textValue, taskMode) {
  const t = stripAccents(textValue);
  const sequence = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
  const byRank = [...state.agents].sort((a, b) => (sequence[rankOf(a)] ?? 3) - (sequence[rankOf(b)] ?? 3));
  if (taskMode === 'ninguem') return [];
  const cited = byRank.filter((a) => new RegExp(`\\b${escapeRegex(stripAccents(a.name.split(/\s+/)[0]))}\\b`).test(t));
  if (cited.length) return cited;
  if (taskMode === 'todos') return byRank;
  return byRank.filter((a) => ['diretora', 'chefe'].includes(rankOf(a))).slice(0, 6);
}

export let meetingQueue = Promise.resolve();

/** O CEO fala na reunião; os escolhidos respondem um de cada vez (cada um ouve o que os outros disseram). */
export function speakInMeeting(textArg, { falado: spoken = false, modo: modeName = 'lideres' } = {}) {
  const r = meeting();
  if (!r.ativa) throw new Error('Nenhuma reunião acontecendo. Clique em 📣 Reunião geral.');
  const msg = { from: 'ceo', text: textArg, at: Date.now(), falado: spoken };
  r.mensagens.push(msg);
  changed();
  emit({ type: 'reuniao', acao: 'fala', msg });
  const respond = whoAnswers(textArg, modeName);
  meetingQueue = meetingQueue.then(async () => {
    for (const agent of respond) {
      if (!state.reuniao?.ativa) break;
      emit({ type: 'reuniao', acao: 'pensando', agentId: agent.id });
      let text;
      try {
        text = await meetingAnswer(agent);
      } catch (e) {
        text = `(não consegui responder: ${e.message})`;
      }
      text = String(text || '').trim();
      if (!text) continue;
      const m = { from: agent.id, text, at: Date.now() };
      r.mensagens.push(m);
      changed();
      emit({ type: 'reuniao', acao: 'fala', msg: m });
    }
    emit({ type: 'reuniao', acao: 'pronto' });
  }).catch(() => {});
  return { responder: respond.map((a) => a.id) };
}

export async function meetingAnswer(agent) {
  if ((await resolveModel(agent)).mock) {
    await sleep(600);
    return `Entendido! Aqui é ${agent.name}, ${agent.role}. (Estou sem cérebro de IA conectado.)`;
  }
  const r = meeting();
  const conversation = r.mensagens.slice(-20).map((m) => `${nameOf(m)}: ${m.text}`).join('\n');
  const present = state.agents.map((a) => `${a.name} (${a.role})`).join(', ');
  const request = `Você está numa REUNIÃO GERAL presencial, em pé na sala de reunião, com o CEO ${CEO()} e todos os funcionários: ${present}.

Conversa até agora:
${conversation}

Agora é a sua vez de falar, como ${agent.name}. Responda ao que o CEO disse do ponto de vista da sua função, sem repetir o que os colegas já falaram. Fale curto (1 a 3 frases), natural, como numa conversa em voz alta: sem listas, sem markdown, sem emojis, sem começar com o seu nome.`;
  return llmLoop({
    agent,
    system: systemPrompt(agent, 'chat'),
    effort: 'low',
    messages: [{ role: 'user', content: request }],
    tools: [],
    onTool: async () => 'Na reunião não dá para usar ferramentas.',
  });
}
