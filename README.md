# 🏢 Keita Enterprise

Sua "empresa" pessoal em 3D. Cada área da sua vida é um **departamento**, e os **funcionários são agentes de IA**, rodando no seu PC (Ollama) ou no Gemini que conversam com você, executam tarefas, salvam documentos e colaboram entre si.

Departamentos iniciais:

| Departamento | Funcionários | Cuida de |
|---|---|---|
| Diretoria | Isadora (Chefe de Gabinete) | Prioridades, agenda, distribui trabalho para os outros |
| Empresa X | Leo (Analista de Projetos), Bia (Comunicação) | Demandas, relatórios e e-mails do trabalho |
| Projetos Pessoais | Rafa (Gerente de Projetos) | Ideias e planos de projetos pessoais |
| Faculdade | Clara (Monitora Acadêmica) | Trabalhos, provas e prazos |
| Estudos | Theo (Tutor) | Planos de estudo, resumos e revisões |

Tudo isso é editável: crie departamentos, contrate ou demita funcionários e mude a personalidade deles pela própria interface.

## Instalação (Windows)

> Em breve: um instalador `.exe` na página de **Releases**. Por enquanto, pelo código:

1. Tenha o **Node.js 24** (https://nodejs.org) e o **Git**.
2. No terminal:
   ```bash
   git clone https://github.com/PedroKeita/KeitaEnterprise.git
   cd KeitaEnterprise
   npm install
   npm run build
   npm run app      # abre o aplicativo (o servidor sobe junto)
   ```
3. No app, abra **Conexões** (menu lateral) e conecte pelo menos uma IA.

## Cérebros dos funcionários

Tudo é conectado pela tela **Conexões**, com as suas próprias contas:

- **Local e grátis:** Ollama e LM Studio, rodando no seu PC.
- **Por chave de API:** Gemini, OpenAI, OpenRouter, Groq, DeepSeek e Mistral. A chave é testada antes de salvar e fica só no `.env` do seu PC.
- **Por assinatura:** Claude, GitHub Copilot e Antigravity. O login é feito num terminal embutido, sem chave de API.
- **Simulação:** respostas de exemplo, sem IA.
- **Automático (padrão):** cada nível da hierarquia usa a melhor IA disponível, com plano B quando a cota acaba.

## Hierarquia

| Nível | Quem | Cérebro (Automático) | O que faz |
|---|---|---|---|
| 👑 Diretora | Isadora | Claude Pro | Recebe pedidos amplos e aciona os chefes |
| ⭐ Chefe | 1 por departamento | Claude Pro | Planeja e divide o trabalho do departamento |
| 🤝 Braço direito | 1 por departamento | Gemini (flash-lite) | Detalha instruções, distribui para as salas e revisa |
| 🔧 Agente | 1 por sala | IA local | Executa tarefas pequenas e específicas |

Se um cérebro não estiver disponível, o funcionário usa o próximo (Claude → Gemini → local).
As delegações vão em lote e rodam ao mesmo tempo. Todos podem consultar o Obsidian; só o departamento de Documentação escreve, e apenas na pasta `Keita Enterprise` do cofre.
Salas novas: clique na placa de um departamento → **＋ Sala**.

## Como usar

- **Clique num funcionário** para abrir o painel: aba *Conversa* (chat) e aba *Tarefas* (atribuir trabalho).
- **Tarefas amplas → Diretoria.** A Isadora divide o trabalho e delega para os departamentos; você vê os bonecos andando até a mesa do colega.
- No chat, peça coisas como "cria uma tarefa pra Clara montar meu cronograma de provas": o agente cria a tarefa sozinho.
- **📋 Tarefas** mostra o quadro (pendentes, em andamento, aguardando colega, concluídas). Clique numa tarefa para ver resultado, colaborações e linha do tempo.
- **📄 Entregas** lista os documentos que os agentes salvaram (também ficam em `data/entregas/`).
- **⚙️** define como os agentes te chamam e o contexto sobre você que todos leem.
- Clique na placa de um departamento para editar, mudar a cor ou contratar alguém nele.

Status no chão de cada boneco: cinza = livre, verde = trabalhando, amarelo = aguardando colega, azul = pensando. Quando estão livres, de vez em quando vão tomar café na copa ☕.

## Para desenvolver

```bash
npm install
npm run dev      # servidor + interface com recarregamento automático
```

Estrutura:

```
electron/          casca do aplicativo de PC (janela, bandeja, ícones)
server/
  index.ts         API e eventos ao vivo (SSE)
  core/            estado salvo, tipos, validação, checkpoint, conexões
  ai/              cérebros: provedores, Claude, CLIs, APIs, cotas e vagas
  team/            agentes, hierarquia, ferramentas, reunião, rotinas, skills
  code/            escrita de código pelos agentes (travas e commits)
  skills/          skills iniciais (Markdown)
src/
  main.ts          interface principal
  scene/           campus e escritório 3D (Three.js)
  ui/              telas: conexões, cotas, linha do tempo, modal
  voice.ts         microfone e voz
scripts/           restart.py, push-github.bat, atalhos e início escondido
docs/              especificações e plano de distribuição
```

Ferramentas que os agentes usam (em `server/team/tools.ts`):

- `delegar_tarefa`: pede uma parte do trabalho a um colega e espera o resultado (até 3 níveis em cadeia)
- `criar_tarefa`: no chat, cria tarefas em segundo plano
- `salvar_entrega` / `listar_entregas` / `ler_entrega`: documentos em Markdown em `data/entregas/`

Ideias para evoluir: dar acesso ao Google Agenda ou ao Notion, reuniões diárias automáticas (a Diretoria revisa tudo de manhã), metas e métricas por departamento, voz.

## Desempenho

Modelos locais rodam na sua placa de vídeo (ou no processador, se ela não for compatível). Com uma RX 6600 (8 GB), modelos de até ~8B ficam inteiros na placa. Se as respostas estiverem lentas, use um modelo menor ou deixe as tarefas mais pesadas para o Gemini.
