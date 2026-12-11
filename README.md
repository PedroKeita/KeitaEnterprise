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

1. Tenha o **Node.js LTS** (https://nodejs.org) e o **Ollama** (https://ollama.com) instalados, com pelo menos um modelo baixado (ex.: `ollama pull qwen3:8b`).
2. Dê dois cliques em **`instalar.bat`**. Ele:
   - instala as dependências e prepara a interface;
   - cria o arquivo `.env`;
   - coloca o escritório para **iniciar junto com o Windows** (atalho na pasta Inicializar);
   - já abre o escritório em http://localhost:5173.
3. (Opcional) Para a Diretoria usar o **Gemini**, crie uma chave grátis em https://aistudio.google.com/apikey, cole em `GEMINI_API_KEY=` no `.env` e rode **`reiniciar.bat`**.

## Cérebros dos funcionários

Cada funcionário pode usar uma IA diferente (botão ✏️ no painel dele → *Cérebro*):

- **💻 Local (Ollama):** roda no seu PC, grátis e sem internet. Qualquer modelo que você baixar com `ollama pull` aparece na lista.
- **✨ Gemini:** mais inteligente, usa a internet e o limite gratuito da sua chave.
- **🟠 Claude Pro:** usa o seu plano Claude Pro pelo Claude Code (sem chave de API). Rode **`instalar-claude.bat`** uma vez para instalar e fazer login. O uso conta no limite do seu plano (o mesmo do claude.ai), então prefira usá-lo só em quem coordena, como a Isadora.
- **🎭 Simulação:** respostas de exemplo, sem IA.
- **Automático (padrão):** a Diretoria usa o Claude Pro (se instalado) ou o Gemini (se houver chave), e o resto usa o modelo local. Dá pra mudar o padrão em ⚙️.

O topo da tela mostra se o Ollama e o Gemini estão disponíveis.

### Scripts

| Arquivo | O que faz |
|---|---|
| `instalar.bat` | Instala, configura a inicialização automática e abre |
| `instalar-claude.bat` | Instala o Claude Code e faz login no seu plano Pro |
| `reiniciar.bat` | Reinicia o servidor (use depois de mexer no `.env`) |
| `parar.bat` | Para o servidor |
| `remover-da-inicializacao.bat` | Tira da inicialização do Windows |

Para iniciar no boot **sem** abrir o navegador, edite o atalho `Escritorio IA` na pasta Inicializar (`Win + R` → `shell:startup`) e acrescente ` /semnavegador` no final do campo Destino.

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
server/
  index.js    API REST + eventos ao vivo (SSE) + serve a interface
  agents.js   agentes: prompts, ferramentas, delegação, modo simulação
  providers.js cérebros: Ollama (local), Gemini e Claude Pro (via Claude Code)
  store.js    estado salvo em data/empresa.json
src/
  office.js   escritório 3D (Three.js): salas, mesas, bonecos, caminhos e animações
  main.js     interface: painel do agente, chat, quadro de tarefas, modais
  style.css
```

Ferramentas que os agentes usam (em `server/agents.ts`):

- `delegar_tarefa`: pede uma parte do trabalho a um colega e espera o resultado (até 3 níveis em cadeia)
- `criar_tarefa`: no chat, cria tarefas em segundo plano
- `salvar_entrega` / `listar_entregas` / `ler_entrega`: documentos em Markdown em `data/entregas/`

Ideias para evoluir: dar acesso ao Google Agenda ou ao Notion, reuniões diárias automáticas (a Diretoria revisa tudo de manhã), metas e métricas por departamento, voz.

## Desempenho

Modelos locais rodam na sua placa de vídeo (ou no processador, se ela não for compatível). Com uma RX 6600 (8 GB), modelos de até ~8B ficam inteiros na placa. Se as respostas estiverem lentas, use um modelo menor ou deixe as tarefas mais pesadas para o Gemini.
