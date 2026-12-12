// Rotinas periódicas: radar da Pesquisa e revisões de UX e QA.
import fs from 'node:fs';
import path from 'node:path';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, DELIVERABLES_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_BRACO } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsSummary } from './skills.ts';
import { listProject, readProject, searchProject, projectRoots } from '../code/projects.ts';
import { escapeRegex } from '../core/validation.ts';
import { writeProjectFile, editFile, verifyProject, canWrite } from '../code/writer.ts';
import type { Tool, Routine } from '../core/types.ts';
import { rankOf } from './hierarchy.ts';
import { saveDeliverable, vault, OBS_FOLDER } from './documents.ts';
import { createTask, runTask } from './agents.ts';

// ---------- ROTINAS: radar (Pesquisa) e revisões de UX e QA ----------
// Rodam sozinhas de tempos em tempos e também pelos botões. Cada uma pede o trabalho ao chefe do departamento
// (que delega à equipe), guarda o resultado em Entregas e no Obsidian e avisa o dono.
export const RADAR_FILE = path.join(path.dirname(DELIVERABLES_DIR), 'radar.md');
export const ROUTINES_FILE = path.join(path.dirname(DELIVERABLES_DIR), 'rotinas.json');
export const inProgress = new Set();

export const loadRoutines = () => {
  try { return JSON.parse(fs.readFileSync(ROUTINES_FILE, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    // QA: arquivo corrompido não pode disparar todas as rotinas pagas de novo em silêncio
    console.error(`[rotinas] ${ROUTINES_FILE} ilegível (${e.message}); guardei uma cópia .bak e as rotinas ficam marcadas como feitas agora`);
    try { fs.copyFileSync(ROUTINES_FILE, ROUTINES_FILE + '.bak'); } catch { /* sem cópia */ }
    const now = Object.fromEntries(Object.keys(ROUTINES).map((k) => [k, Date.now()]));
    saveRoutines(now);
    return now;
  }
};
export function saveRoutines(r) {
  fs.mkdirSync(path.dirname(ROUTINES_FILE), { recursive: true });
  fs.writeFileSync(ROUTINES_FILE + '.tmp', JSON.stringify(r));
  fs.renameSync(ROUTINES_FILE + '.tmp', ROUTINES_FILE);
}
export const markRoutine = (apiKey) => {
  const r = loadRoutines();
  r[apiKey] = Date.now();
  saveRoutines(r);
};

export function readRadar() {
  try { return { texto: fs.readFileSync(RADAR_FILE, 'utf8'), em: fs.statSync(RADAR_FILE).mtimeMs }; } catch { return null; }
}

/** Resumo curto das últimas novidades, que entra no prompt de todos para eles se manterem atualizados. */
export function radarText() {
  const r = readRadar();
  if (!r) return '';
  const data = new Date(r.em).toLocaleDateString('pt-BR');
  return `Radar de IA e tecnologia (atualizado em ${data} pelo departamento de Pesquisa; use como contexto atual):\n${r.texto.slice(0, 1500)}`;
}

export function radarInfo() {
  const r = readRadar();
  return { rodando: inProgress.has('radar'), atualizadoEm: r?.em ?? null, texto: r?.texto ?? '' };
}

export const todayStr = () => new Date().toISOString().slice(0, 10);

/** Salva o relatório em Entregas e, se houver cofre, também no Obsidian (pasta "Escritório IA/<pasta>"). */
export function storeReport(leader, folder, heading, textValue) {
  const fileName = `${slug(heading)}-${todayStr()}.md`;
  const reportBody = `# ${heading} (${todayStr()})\n\n${textValue}\n`;
  const rel = saveDeliverable(leader, fileName, reportBody);
  try {
    const v = vault();
    if (v && fs.existsSync(v)) {
      const full = path.join(v, OBS_FOLDER, folder, `${heading} ${todayStr()}.md`);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, reportBody, 'utf8');
    }
  } catch (e) { console.error('Obsidian:', e.message); }
  return rel;
}

export const ROUTINES: Record<string, Routine> = {
  radar: {
    horas: 24, dep: 'dep_pesquisa', pasta: 'Pesquisa', titulo: 'Radar de IA e tecnologia',
    tarefa: (focusTopic) => `Monte o radar das últimas novidades e diga o que eu INDICO para o dono. Use a busca na web (WebSearch/WebFetch).
Delegue em UM lote: Inês pesquisa IA (modelos, agentes, ferramentas, pesquisas, lançamentos) e Tomás pesquisa tecnologia em geral (linguagens, frameworks, mercado de software, segurança)${focusTopic ? `; Bruna pesquisa a fundo: ${focusTopic}` : ''}.
Peça a cada um de 3 a 5 itens dos últimos 30 dias, cada um com data, fonte (veículo e link) e uma frase sobre o que muda na prática. Rejeite item sem data ou sem fonte.
Entregue em Markdown, nesta ordem:
1. "## Radar de IA" e "## Radar de tecnologia": tópicos curtos com data e fonte.
2. "## Específico para você": o que se relaciona com Empresa X, Universidade X, estudos (idiomas, programação) e os projetos do dono.
3. "## O que eu indico": de 3 a 5 recomendações CONCRETAS, cada uma com: o que fazer (estudar, testar, adotar ou ignorar), por quê e quanto tempo leva.
Se a pesquisa falhar e não houver itens verificados, responda SOMENTE "FALHOU: " e o motivo. Contexto do dono: ${state.settings.context}`,
    salvarRadar: true,
  },
  ux: {
    horas: 24 * 7, dep: 'dep_ux', pasta: 'UX', titulo: 'Revisão de UX',
    tarefa: (focusArg) => `Faça a revisão de UX. Delegue em UM lote: Yara revisa a interface do próprio Keita Enterprise (index.html, src/main.ts, src/style.css e src/scene/office.ts) e Nico revisa a experiência dos projetos do dono liberados (listar_projeto sem caminho mostra as raízes; se só houver o Keita Enterprise, revise também o fluxo de uso de ponta a ponta: conversa, reunião, tarefas, entregas)${focusArg ? `. Foco pedido: ${focusArg}` : ''}.
Peça achados reais, vindos do código lido. Consolide em Markdown: "## Resumo" (3 linhas), "## Melhorias priorizadas" (tabela: prioridade, problema, arquivo, sugestão, esforço) e "## Fazer primeiro" (as 3 melhores). Máximo de 12 achados.`,
  },
  arquiteto: {
    horas: 0, manual: true, dep: 'dep_arquitetura', pasta: 'Arquitetura', titulo: 'Plano técnico do campus',
    tarefa: (focusArg) => `Planeje a implementação do campus descrita em docs/campus-spec.md. Leia PRIMEIRO esse arquivo e depois o código real (src/scene/office.ts por inteiro, e src/main.ts, src/style.css e server/core/store.ts onde precisar) com listar_projeto e ler_projeto. Planeje em cima do que existe: cite arquivos, funções e constantes reais, sem inventar nada.
Entregue em Markdown: 1) "## Diagnóstico": o que no código manda hoje no layout (constantes, grade, rotas, colisores, câmera) e o que impede o campus; 2) "## Modelo de dados": como descrever edifícios, grupos e andares por dados; 3) "## Mudanças por arquivo": função por função, o que muda e por quê; 4) "## Rota entre edifícios": o algoritmo, reaproveitando corridorPath e route; 5) "## Câmera, painel e primeira pessoa"; 6) "## Etapas": pequenas, em ordem, cada uma com critério de aceite testável e o que NÃO deve quebrar; 7) "## Riscos": e como reduzi-los; 8) "## Perguntas para o dono".${focusArg ? ` Foco pedido: ${focusArg}.` : ''}
Antes de entregar, critique o seu próprio rascunho e corrija.`,
  },
  qa: {
    horas: 24 * 7, dep: 'dep_qa', pasta: 'QA', titulo: 'Revisão de QA',
    tarefa: (focusArg) => `Faça a revisão de QA. Delegue em UM lote: Dudu revisa o código do próprio Keita Enterprise (server/*.js e src/*.js) atrás de bugs, casos de borda, erros sem tratamento e riscos de segurança; Maya faz o mesmo nos projetos liberados (listar_projeto sem caminho mostra as raízes) ou monta o plano de testes do Keita Enterprise se não houver outros${focusArg ? `. Foco pedido: ${focusArg}` : ''}.
Peça achados reais, vindos do código lido, com arquivo, como reproduzir e correção. Consolide em Markdown: "## Resumo" (3 linhas), "## Achados priorizados" (tabela: severidade, problema, arquivo, como reproduzir, correção) e "## Fazer primeiro" (os 3 mais graves). Máximo de 12 achados e descarte o que for só suspeita sem base no código.`,
  },
};

/** Pede a rotina ao chefe do departamento. Retorna logo; o trabalho roda em segundo plano. */
export function runRoutine(keyName, focusArg = '') {
  const routine = ROUTINES[keyName];
  if (!routine) return { ok: false, motivo: 'Rotina desconhecida.' };
  if (inProgress.has(keyName)) return { ok: false, motivo: `${routine.titulo}: já está rodando.` };
  const chief = state.agents.find((a) => a.departmentId === routine.dep && rankOf(a) === 'chefe');
  if (!chief) return { ok: false, motivo: 'Esse departamento ainda não tem chefe.' };
  inProgress.add(keyName);
  const t = createTask({ agentId: chief.id, title: routine.titulo, description: routine.tarefa(focusArg), createdBy: 'dono' });
  setTimeout(async () => {
    try {
      const r = String(await runTask(t.id) ?? '').trim();
      if (r && !/^(Erro|FALHOU)/i.test(r)) {
        markRoutine(keyName);
        if (routine.salvarRadar) { fs.mkdirSync(path.dirname(RADAR_FILE), { recursive: true }); fs.writeFileSync(RADAR_FILE, r); }
        const rel = storeReport(chief, routine.pasta, routine.titulo, r);
        emit({ type: 'toast', kind: 'ok', text: `✅ ${routine.titulo} pronto: veja em 📄 Entregas (${rel})` });
      } else {
        emit({ type: 'toast', kind: 'erro', text: `⚠️ ${routine.titulo} não ficou pronto: ${r.slice(0, 140)}` });
      }
    } catch (e) {
      console.error(`[rotina ${keyName}]`, e.message);
      emit({ type: 'toast', kind: 'erro', text: `⚠️ ${routine.titulo} falhou: ${e.message}` });
    } finally { inProgress.delete(keyName); changed(); }
  }, 300);
  return { ok: true, tarefa: t.id };
}
export const refreshRadar = (focusArg) => runRoutine('radar', focusArg);

export function routinesInfo() {
  const doneItems = loadRoutines();
  return Object.entries(ROUTINES).map(([keyName, r]) => ({ chave: keyName, titulo: r.titulo, rodando: inProgress.has(keyName), ultima: doneItems[keyName] ?? null, a_cada_horas: r.horas }));
}

/** Na partida: prepara as skills e agenda as rotinas (só rodam se estiverem atrasadas). */
export async function startRoutines() {
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (process.env.ROTINAS_AUTO === '0' || process.env.RADAR_AUTO === '0') return;
  const check = async () => {
    for (const [keyName, routineDef] of Object.entries(ROUTINES)) {
      if (routineDef.manual) continue; // só roda pelo botão
      const hours = Number(process.env[`ROTINA_${keyName.toUpperCase()}_HORAS`]) || routineDef.horas;
      const last = loadRoutines()[keyName] ?? 0;
      if (Date.now() - last < hours * 3600e3 || inProgress.size) continue; // uma rotina por vez
      const chief = state.agents.find((a) => a.departmentId === routineDef.dep && rankOf(a) === 'chefe');
      if (chief && !(await resolveModel(chief)).mock) { console.log(`🔁 Rotina: ${routineDef.titulo}`); runRoutine(keyName); }
    }
  };
  setTimeout(check, 90e3); // espera os cérebros subirem
  setInterval(check, 3600e3);
}
