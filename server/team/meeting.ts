// All-hands meeting with the CEO: who answers, the speaking queue and the minutes.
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
import { saveDeliverable } from './documents.ts';

// ---------- all-hands meeting with the CEO ----------
export const CEO = () => `${state.settings.ownerName || 'CEO'} (CEO)`;
export const meeting = () => (state.reuniao ??= { ativa: false, mensagens: [] });
export const nameOf = (m) => (m.from === 'ceo' ? CEO() : findAgent(m.from)?.name ?? 'Someone');

/** Summary of what was said in the last all-hands meeting: goes into everyone prompt so they remember. */
export function meetingMinutes() {
  const r = state.reuniao;
  if (!r?.mensagens?.length) return '';
  const textLines = r.mensagens.slice(-16).map((m) => `${nameOf(m)}: ${m.text.slice(0, 300)}`);
  const when = new Date(r.inicio ?? r.mensagens[0].at).toLocaleString('en-US');
  return `\n${r.ativa ? 'All-hands meeting with the CEO happening now' : `Last all-hands meeting with the CEO (${when})`}. Take into account what was agreed:\n${textLines.join('\n')}\n`;
}

export function beginMeeting() {
  state.reuniao = { ativa: true, inicio: Date.now(), mensagens: [] };
  changed();
  emit({ type: 'reuniao', acao: 'inicio' });
}

/** End meeting (W36): the minutes go to Deliverables, with who said what. Returns the file, if anything was said. */
export function closeMeeting(): string | null {
  const r = meeting();
  r.ativa = false;
  r.fim = Date.now();
  let rel: string | null = null;
  if (r.mensagens?.length) {
    const lead = state.agents.find((a) => rankOf(a) === 'diretora') ?? state.agents[0];
    const when = new Date(r.inicio ?? r.mensagens[0].at);
    const lines = r.mensagens.map((m) => `- **${nameOf(m)}:** ${String(m.text ?? '').trim()}`);
    try { rel = saveDeliverable(lead, `Meeting minutes ${when.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`, `# General meeting, ${when.toLocaleString('en-US')}\n\n${lines.join('\n')}\n`); } catch (e) { console.error('Minutes:', e.message); }
  }
  changed();
  emit({ type: 'reuniao', acao: 'fim' });
  return rel;
}

export const stripAccents = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Who answers: whoever was called by name; otherwise the director and chiefs (or everyone / nobody). */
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

/** The CEO speaks in the meeting; the chosen ones answer one at a time (each hears what the others said). */
export function speakInMeeting(textArg, { falado: spoken = false, modo: modeName = 'lideres' } = {}) {
  const r = meeting();
  if (!r.ativa) throw new Error('No meeting in progress. Click 📣 All-hands meeting.');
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
        text = `(I could not answer: ${e.message})`;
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
    return `Got it! ${agent.name} here, ${agent.role}. (I have no AI brain connected.)`;
  }
  const r = meeting();
  const conversation = r.mensagens.slice(-20).map((m) => `${nameOf(m)}: ${m.text}`).join('\n');
  const present = state.agents.map((a) => `${a.name} (${a.role})`).join(', ');
  const request = `You are in an in-person ALL-HANDS MEETING, standing in the meeting room, with the CEO ${CEO()} and all the employees: ${present}.

Conversation so far:
${conversation}

Now it is your turn to speak, as ${agent.name}. Respond to what the CEO said from the point of view of your role, without repeating what your colleagues already said. Keep it short (1 to 3 sentences), natural, like a conversation out loud: no lists, no markdown, no emojis, do not start with your name.`;
  return llmLoop({
    agent,
    system: systemPrompt(agent, 'chat'),
    effort: 'low',
    messages: [{ role: 'user', content: request }],
    tools: [],
    onTool: async () => 'Tools cannot be used in the meeting.',
  });
}
