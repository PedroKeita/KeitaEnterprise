// Ferramentas que os agentes podem pedir (formato tool use) e quais cada um recebe.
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
import { actionablesOf, READERS } from './hierarchy.ts';
import { chat } from './agents.ts';

// ---------- ferramentas ----------
export const TOOL_SAVE = {
  name: 'salvar_entrega',
  description: 'Salva um documento (Markdown) na pasta de entregas do seu departamento, para o dono consultar depois.',
  input_schema: {
    type: 'object',
    properties: {
      nome_arquivo: { type: 'string', description: 'Nome curto do arquivo, ex.: plano-semana.md' },
      conteudo: { type: 'string', description: 'Conteúdo completo em Markdown' },
    },
    required: ['nome_arquivo', 'conteudo'],
  },
};
export const TOOL_LIST = {
  name: 'listar_entregas',
  description: 'Lista os documentos já salvos pelos departamentos (para reaproveitar trabalho anterior).',
  input_schema: { type: 'object', properties: { filtro: { type: 'string', description: 'Parte do nome (opcional)' } } },
};
export const TOOL_READ = {
  name: 'ler_entrega',
  description: 'Lê um documento salvo, pelo caminho retornado em listar_entregas.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, de: { type: 'number', description: 'Primeira linha a mostrar (opcional; use em arquivos grandes)' }, ate: { type: 'number', description: 'Última linha a mostrar (opcional)' } }, required: ['caminho'] },
};
export const TOOL_SEARCH_PROJECT = {
  name: 'buscar_projeto',
  description: 'Procura um texto (função, variável, trecho) nos arquivos de código e devolve arquivo:linha. Use antes de editar, para achar onde mexer.',
  input_schema: { type: 'object', properties: { texto: { type: 'string' }, caminho: { type: 'string', description: 'Pasta ou arquivo (opcional; padrão: o projeto todo)' } }, required: ['texto'] },
};
export const TOOL_WRITE = {
  name: 'escrever_arquivo',
  description: 'Cria um arquivo novo ou substitui um inteiro (código, CSS, HTML, MD, JSON). O código é checado antes de salvar e a mudança vira um commit que o dono pode reverter. Para mudar só um trecho, prefira editar_arquivo.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Ex.: src/scene/campus.ts' }, conteudo: { type: 'string', description: 'Conteúdo COMPLETO do arquivo' }, motivo: { type: 'string', description: 'Uma frase: o que e por quê' } }, required: ['caminho', 'conteudo', 'motivo'] },
};
export const TOOL_EDIT = {
  name: 'editar_arquivo',
  description: 'Troca um trecho exato de um arquivo existente por outro. O trecho_antigo deve aparecer UMA vez (copie de ler_projeto, sem os números das linhas). Checa o código antes de salvar e faz commit.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, trecho_antigo: { type: 'string' }, trecho_novo: { type: 'string' }, motivo: { type: 'string', description: 'Uma frase: o que e por quê' } }, required: ['caminho', 'trecho_antigo', 'trecho_novo', 'motivo'] },
};
export const TOOL_VERIFY = {
  name: 'verificar_projeto',
  description: 'Roda uma verificação fixa: "sintaxe" (confere os arquivos .ts/.js), "tipos" (TypeScript, tsc), "build" (monta a interface; faz as mudanças de src/ aparecerem) ou "testes" (node --test). Use depois de editar: a tarefa só conclui se tipos e testes passarem.',
  input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['sintaxe', 'tipos', 'build', 'testes'] }, caminho: { type: 'string', description: 'Só para sintaxe: um arquivo específico (opcional)' } }, required: ['tipo'] },
};
export const TOOL_DELEGATE = {
  name: 'delegar_tarefas',
  description: 'Envia um lote de subtarefas para pessoas da sua equipe (e, se você é chefe, para os chefes de outros departamentos). Elas trabalham ao mesmo tempo e você recebe todos os resultados juntos.',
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
            descricao: { type: 'string', description: 'Objetivo, contexto necessário e formato exato da entrega' },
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
  description: 'Cria uma tarefa para você ou para alguém da sua equipe. Ela roda em segundo plano e aparece no quadro de tarefas.',
  input_schema: {
    type: 'object',
    properties: { agente_id: { type: 'string' }, titulo: { type: 'string' }, descricao: { type: 'string' } },
    required: ['agente_id', 'titulo', 'descricao'],
  },
};
/** Para a tarefa e pergunta ao dono. Só nas tarefas pedidas direto (não nas subtarefas: essas respondem ao chefe). */
export const TOOL_ASK_OWNER = {
  name: 'pedir_decisao',
  description: 'Sempre que precisar perguntar algo ao dono, use esta ferramenta em vez de escrever a pergunta na resposta. Use quando a tarefa depende de uma escolha ou informação que só o dono tem (ex.: onde publicar, qual opção seguir, gastar algo, apagar algo). A tarefa para sem gastar cota, a pergunta aparece para o dono em Decisões e você continua de onde parou quando ele responder. Dê de 2 a 4 opções concretas e marque a que você recomenda. Não use para dúvidas que você mesmo consegue resolver lendo os arquivos.',
  input_schema: {
    type: 'object',
    properties: {
      pergunta: { type: 'string', description: 'A pergunta, curta e direta' },
      contexto: { type: 'string', description: 'O que você já fez e por que precisa da escolha (2 ou 3 frases)' },
      opcoes: {
        type: 'array',
        items: { type: 'object', properties: { titulo: { type: 'string' }, detalhe: { type: 'string', description: 'Consequência da escolha, em uma frase' } }, required: ['titulo'] },
      },
      recomendada: { type: 'integer', description: 'Índice (a partir de 0) da opção que você recomenda' },
    },
    required: ['pergunta', 'opcoes'],
  },
};
export const TOOL_SEARCH_DOCS = {
  name: 'buscar_docs',
  description: 'Busca notas no cofre do Obsidian do dono por palavras-chave. Retorna caminhos e trechos.',
  input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] },
};
export const TOOL_READ_DOC = {
  name: 'ler_doc',
  description: 'Lê uma nota do Obsidian pelo caminho retornado em buscar_docs.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};
export const TOOL_CREATE_DOC = {
  name: 'criar_doc',
  description: 'Cria ou atualiza uma nota Markdown no Obsidian, dentro da pasta "Escritório IA" do cofre.',
  input_schema: {
    type: 'object',
    properties: {
      caminho: { type: 'string', description: 'Ex.: Faculdade/Calculo - resumo.md (fica dentro de "Escritório IA/")' },
      conteudo: { type: 'string' },
    },
    required: ['caminho', 'conteudo'],
  },
};

export const TOOL_READ_SKILL = {
  name: 'ler_skill',
  description: 'Lê uma skill (procedimento passo a passo) pelo nome, como aparece na lista de skills disponíveis.',
  input_schema: { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] },
};
export const TOOL_CREATE_SKILL = {
  name: 'criar_skill',
  description: 'Cria ou atualiza uma skill. Conteúdo em Markdown, começando com o bloco "---\nname: ...\ndescription: ...\n---" e depois passos curtos e numerados.',
  input_schema: {
    type: 'object',
    properties: { nome: { type: 'string', description: 'Nome curto, ex.: revisar-codigo' }, conteudo: { type: 'string' } },
    required: ['nome', 'conteudo'],
  },
};
export const TOOL_LIST_PROJECT = {
  name: 'listar_projeto',
  description: 'Lista arquivos e pastas de um projeto liberado (o próprio Keita Enterprise ou projetos do dono). Sem caminho, mostra as raízes liberadas.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Pasta, ex.: src ou server (relativo à raiz do Keita Enterprise) ou caminho completo' } } },
};
export const TOOL_READ_PROJECT = {
  name: 'ler_projeto',
  description: 'Lê um arquivo de código ou texto de um projeto liberado (somente leitura; segredos como .env ficam bloqueados).',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};

export function toolsFor(agent, mode) {
  const t: Tool[] = [TOOL_SAVE, TOOL_LIST, TOOL_READ, TOOL_SEARCH_DOCS, TOOL_READ_DOC, TOOL_READ_SKILL];
  if (agent.departmentId === 'dep_docs') t.push(TOOL_CREATE_DOC, TOOL_CREATE_SKILL);
  if (READERS.includes(agent.departmentId) || canWrite(agent)) t.push(TOOL_LIST_PROJECT, TOOL_READ_PROJECT, TOOL_SEARCH_PROJECT);
  if (canWrite(agent)) t.push(TOOL_EDIT, TOOL_WRITE, TOOL_VERIFY);
  if (actionablesOf(agent).length) t.push(mode === 'chat' ? TOOL_CREATE : TOOL_DELEGATE);
  else if (mode === 'chat') t.push(TOOL_CREATE);
  return t;
}
