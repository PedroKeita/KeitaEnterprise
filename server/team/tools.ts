// Tools the agents can call (tool-use format) and which ones each agent gets.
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
import { actionablesOf, readsCode } from './hierarchy.ts';
import { hasCapability } from './capabilities.ts';
import { mcpToolsFor } from '../core/mcp.ts';
import { chat } from './agents.ts';

// ---------- tools ----------
export const TOOL_SAVE = {
  name: 'salvar_entrega',
  description: 'Saves a document (Markdown) in your department deliverables folder, for the owner to check later.',
  input_schema: {
    type: 'object',
    properties: {
      nome_arquivo: { type: 'string', description: 'Short file name, e.g. week-plan.md' },
      conteudo: { type: 'string', description: 'Full content in Markdown' },
    },
    required: ['nome_arquivo', 'conteudo'],
  },
};
export const TOOL_LIST = {
  name: 'listar_entregas',
  description: 'Lists the documents already saved by the departments (to reuse earlier work).',
  input_schema: { type: 'object', properties: { filtro: { type: 'string', description: 'Part of the name (optional)' } } },
};
export const TOOL_READ = {
  name: 'ler_entrega',
  description: 'Reads a saved document, by the path returned by listar_entregas.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, de: { type: 'number', description: 'First line to show (optional; use for large files)' }, ate: { type: 'number', description: 'Last line to show (optional)' } }, required: ['caminho'] },
};
export const TOOL_SEARCH_PROJECT = {
  name: 'buscar_projeto',
  description: 'Searches the code files for a text (function, variable, snippet) and returns file:line. Use it before editing, to find where to change.',
  input_schema: { type: 'object', properties: { texto: { type: 'string' }, caminho: { type: 'string', description: 'Folder or file (optional; default: the whole project)' } }, required: ['texto'] },
};
export const TOOL_WRITE = {
  name: 'escrever_arquivo',
  description: 'Creates a new file or replaces a whole one (code, CSS, HTML, MD, JSON). The code is checked before saving and the change becomes a commit the owner can revert. To change only a snippet, prefer editar_arquivo.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'E.g. src/scene/campus.ts' }, conteudo: { type: 'string', description: 'The COMPLETE file content' }, motivo: { type: 'string', description: 'One sentence: what and why' } }, required: ['caminho', 'conteudo', 'motivo'] },
};
export const TOOL_EDIT = {
  name: 'editar_arquivo',
  description: 'Replaces an exact snippet of an existing file with another. trecho_antigo must appear ONCE (copy it from ler_projeto, without the line numbers). Checks the code before saving and commits.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, trecho_antigo: { type: 'string' }, trecho_novo: { type: 'string' }, motivo: { type: 'string', description: 'One sentence: what and why' } }, required: ['caminho', 'trecho_antigo', 'trecho_novo', 'motivo'] },
};
export const TOOL_VERIFY = {
  name: 'verificar_projeto',
  description: 'Runs a fixed check: "sintaxe" (checks the .ts/.js files), "tipos" (TypeScript, tsc), "build" (builds the interface; makes src/ changes show up) or "testes" (node --test). Use it after editing: the task only completes if types and tests pass.',
  input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['sintaxe', 'tipos', 'build', 'testes'] }, caminho: { type: 'string', description: 'Only for sintaxe: a specific file (optional)' } }, required: ['tipo'] },
};
export const TOOL_DELEGATE = {
  name: 'delegar_tarefas',
  description: 'Sends a batch of subtasks to people on your team (and, if you are a chief, to the chiefs of other departments). They work at the same time and you get all the results together.',
  input_schema: {
    type: 'object',
    properties: {
      tarefas: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            agente_id: { type: 'string' },
            titulo: { type: 'string' },
            descricao: { type: 'string', description: 'Goal, needed context and exact delivery format' },
            pronto_quando: { type: 'string', description: 'How you will know it is done: the evidence you expect back (e.g. "a list of 5 sources with dates", "tests pass")' },
          },
          required: ['agente_id', 'titulo', 'descricao'],
        },
      },
    },
    required: ['tarefas'],
  },
};
export const TOOL_CREATE = {
  name: 'criar_tarefa',
  description: 'Creates a task for you or for someone on your team. It runs in the background and shows up on the task board.',
  input_schema: {
    type: 'object',
    properties: { agente_id: { type: 'string' }, titulo: { type: 'string' }, descricao: { type: 'string' } },
    required: ['agente_id', 'titulo', 'descricao'],
  },
};
/** Pauses the task and asks the owner. Only for directly requested tasks (not subtasks: those answer to the chief). */
/** Agent memory (V2 / O8). */
export const TOOL_REMEMBER = {
  name: 'lembrar',
  description: 'Saves ONE lasting fact to your memory, which you read in every future task and chat: an owner preference, a decision, how a project works. Not for details of the current task. Short, one sentence.',
  input_schema: { type: 'object', properties: { fato: { type: 'string', description: 'The fact, one sentence (e.g. "The owner wants reports under one page")' } }, required: ['fato'] },
};
/** Subtasks ask whoever delegated, not the owner (V2 / O3). */
export const TOOL_ASK_LEAD = {
  name: 'perguntar_chefe',
  description: 'Asks whoever gave you this task a short question you cannot answer by reading the files (a choice, missing context). You get the answer right away and continue. Do not use it for things you can decide yourself.',
  input_schema: { type: 'object', properties: { pergunta: { type: 'string', description: 'The question, short and direct, with the options you see' } }, required: ['pergunta'] },
};
export const TOOL_ASK_OWNER = {
  name: 'pedir_decisao',
  description: 'Whenever you need to ask the owner something, use this tool instead of writing the question in your answer. Use it when the task depends on a choice or information only the owner has (e.g. where to publish, which option to follow, spending something, deleting something). The task pauses without using quota, the question shows up for the owner in Decisions and you continue where you left off when they answer. Give 2 to 4 concrete options and mark the one you recommend. Do not use it for doubts you can resolve yourself by reading the files.',
  input_schema: {
    type: 'object',
    properties: {
      pergunta: { type: 'string', description: 'The question, short and direct' },
      contexto: { type: 'string', description: 'What you have already done and why you need the choice (2 or 3 sentences)' },
      opcoes: {
        type: 'array',
        items: { type: 'object', properties: { titulo: { type: 'string' }, detalhe: { type: 'string', description: 'Consequence of the choice, in one sentence' } }, required: ['titulo'] },
      },
      recomendada: { type: 'integer', description: 'Index (starting at 0) of the option you recommend' },
    },
    required: ['pergunta', 'opcoes'],
  },
};
export const TOOL_SEARCH_DOCS = {
  name: 'buscar_docs',
  description: 'Searches notes in the owner Obsidian vault by keywords. Returns paths and snippets.',
  input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] },
};
export const TOOL_READ_DOC = {
  name: 'ler_doc',
  description: 'Reads an Obsidian note by the path returned by buscar_docs.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};
export const TOOL_CREATE_DOC = {
  name: 'criar_doc',
  description: 'Creates or updates a Markdown note in Obsidian, inside the vault folder "Escritório IA".',
  input_schema: {
    type: 'object',
    properties: {
      caminho: { type: 'string', description: 'E.g. College/Calculus - summary.md (goes inside "Escritório IA/")' },
      conteudo: { type: 'string' },
    },
    required: ['caminho', 'conteudo'],
  },
};

export const TOOL_READ_SKILL = {
  name: 'ler_skill',
  description: 'Reads a skill (step-by-step procedure) by name, as it appears in the list of available skills.',
  input_schema: { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] },
};
export const TOOL_CREATE_SKILL = {
  name: 'criar_skill',
  description: 'Creates or updates a skill. Markdown content, starting with the block "---\nname: ...\ndescription: ...\n---" and then short numbered steps.',
  input_schema: {
    type: 'object',
    properties: { nome: { type: 'string', description: 'Short name, e.g. review-code' }, conteudo: { type: 'string' } },
    required: ['nome', 'conteudo'],
  },
};
export const TOOL_LIST_PROJECT = {
  name: 'listar_projeto',
  description: 'Lists files and folders of an allowed project (Keita Enterprise itself or the owner projects). Without a path, shows the allowed roots.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Folder, e.g. src or server (relative to the Keita Enterprise root) or a full path' } } },
};
export const TOOL_READ_PROJECT = {
  name: 'ler_projeto',
  description: 'Reads a code or text file from an allowed project (read-only; secrets like .env are blocked).',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};

export function toolsFor(agent, mode) {
  const t: Tool[] = [TOOL_SAVE, TOOL_LIST, TOOL_READ, TOOL_SEARCH_DOCS, TOOL_READ_DOC, TOOL_READ_SKILL, TOOL_REMEMBER];
  const dept = findDept(agent.departmentId);
  if (hasCapability(dept, 'notes', state.settings)) t.push(TOOL_CREATE_DOC);
  if (hasCapability(dept, 'skills', state.settings)) t.push(TOOL_CREATE_SKILL);
  if (readsCode(agent)) t.push(TOOL_LIST_PROJECT, TOOL_READ_PROJECT, TOOL_SEARCH_PROJECT);
  if (canWrite(agent)) t.push(TOOL_EDIT, TOOL_WRITE, TOOL_VERIFY);
  if (actionablesOf(agent).length) t.push(mode === 'chat' ? TOOL_CREATE : TOOL_DELEGATE);
  else if (mode === 'chat') t.push(TOOL_CREATE);
  t.push(...mcpToolsFor(agent)); // connectors (V2 / H9): the same text protocol for every AI
  return t;
}
