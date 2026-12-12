// Reunião geral com o CEO: quem responde, fila de falas e ata.
import fs from 'node:fs';
import path from 'node:path';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, ENTREGAS_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_BRACO } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsResumo } from './skills.ts';
import { listarProjeto, lerProjeto, buscarProjeto, raizesProjetos } from '../code/projects.ts';
import { escaparRegex } from '../core/validation.ts';
import { escreverArquivo, editarArquivo, verificarProjeto, podeEscrever } from '../code/writer.ts';
import type { Ferramenta, Rotina } from '../core/types.ts';
import { rankOf, systemPrompt } from './hierarchy.ts';
import { chat, sleep } from './agents.ts';

// ---------- reunião geral com o CEO ----------
export const CEO = () => `${state.settings.ownerName || 'CEO'} (CEO)`;
export const reuniao = () => (state.reuniao ??= { ativa: false, mensagens: [] });
export const nomeDe = (m) => (m.from === 'ceo' ? CEO() : findAgent(m.from)?.name ?? 'Alguém');

/** Resumo do que foi dito na última reunião geral: entra no prompt de todos para lembrarem. */
export function ataReuniao() {
  const r = state.reuniao;
  if (!r?.mensagens?.length) return '';
  const linhas = r.mensagens.slice(-16).map((m) => `${nomeDe(m)}: ${m.text.slice(0, 300)}`);
  const quando = new Date(r.inicio ?? r.mensagens[0].at).toLocaleString('pt-BR');
  return `\n${r.ativa ? 'Reunião geral com o CEO acontecendo agora' : `Última reunião geral com o CEO (${quando})`}. Leve em conta o que foi combinado:\n${linhas.join('\n')}\n`;
}

export function iniciarReuniao() {
  state.reuniao = { ativa: true, inicio: Date.now(), mensagens: [] };
  changed();
  emit({ type: 'reuniao', acao: 'inicio' });
}

export function encerrarReuniao() {
  const r = reuniao();
  r.ativa = false;
  r.fim = Date.now();
  changed();
  emit({ type: 'reuniao', acao: 'fim' });
}

export const semAcento = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Quem responde: quem foi chamado pelo nome; senão diretoria e chefes (ou todos / ninguém). */
export function quemResponde(texto, modo) {
  const t = semAcento(texto);
  const ordem = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
  const porRank = [...state.agents].sort((a, b) => (ordem[rankOf(a)] ?? 3) - (ordem[rankOf(b)] ?? 3));
  if (modo === 'ninguem') return [];
  const citados = porRank.filter((a) => new RegExp(`\\b${escaparRegex(semAcento(a.name.split(/\s+/)[0]))}\\b`).test(t));
  if (citados.length) return citados;
  if (modo === 'todos') return porRank;
  return porRank.filter((a) => ['diretora', 'chefe'].includes(rankOf(a))).slice(0, 6);
}

export let filaReuniao = Promise.resolve();

/** O CEO fala na reunião; os escolhidos respondem um de cada vez (cada um ouve o que os outros disseram). */
export function falarNaReuniao(texto, { falado = false, modo = 'lideres' } = {}) {
  const r = reuniao();
  if (!r.ativa) throw new Error('Nenhuma reunião acontecendo. Clique em 📣 Reunião geral.');
  const msg = { from: 'ceo', text: texto, at: Date.now(), falado };
  r.mensagens.push(msg);
  changed();
  emit({ type: 'reuniao', acao: 'fala', msg });
  const responder = quemResponde(texto, modo);
  filaReuniao = filaReuniao.then(async () => {
    for (const agent of responder) {
      if (!state.reuniao?.ativa) break;
      emit({ type: 'reuniao', acao: 'pensando', agentId: agent.id });
      let text;
      try {
        text = await respostaNaReuniao(agent);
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
  return { responder: responder.map((a) => a.id) };
}

export async function respostaNaReuniao(agent) {
  if ((await resolveModel(agent)).mock) {
    await sleep(600);
    return `Entendido! Aqui é ${agent.name}, ${agent.role}. (Estou sem cérebro de IA conectado.)`;
  }
  const r = reuniao();
  const conversa = r.mensagens.slice(-20).map((m) => `${nomeDe(m)}: ${m.text}`).join('\n');
  const presentes = state.agents.map((a) => `${a.name} (${a.role})`).join(', ');
  const pedido = `Você está numa REUNIÃO GERAL presencial, em pé na sala de reunião, com o CEO ${CEO()} e todos os funcionários: ${presentes}.

Conversa até agora:
${conversa}

Agora é a sua vez de falar, como ${agent.name}. Responda ao que o CEO disse do ponto de vista da sua função, sem repetir o que os colegas já falaram. Fale curto (1 a 3 frases), natural, como numa conversa em voz alta: sem listas, sem markdown, sem emojis, sem começar com o seu nome.`;
  return llmLoop({
    agent,
    system: systemPrompt(agent, 'chat'),
    effort: 'low',
    messages: [{ role: 'user', content: pedido }],
    tools: [],
    onTool: async () => 'Na reunião não dá para usar ferramentas.',
  });
}
