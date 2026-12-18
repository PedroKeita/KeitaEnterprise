# 🏢 Keita Enterprise

**Português** · [English](docs/readme/README.en.md) · [日本語](docs/readme/README.ja.md) · [Русский](docs/readme/README.ru.md) · [中文](docs/readme/README.zh.md)

Sua empresa pessoal de agentes de IA, em 3D. Cada área da sua vida (faculdade, trabalho, projetos, estudos) vira um **departamento**, e os **funcionários são agentes de IA**. Você conversa com eles, manda tarefas, e eles dividem o trabalho entre si, salvam documentos e te entregam o resultado. Você acompanha tudo vendo os bonecos andando pelo escritório.

![Keita Enterprise rodando (dados fictícios)](docs/media/demo.gif)

**[⬇️ Baixar para Windows](https://github.com/PedroKeita/KeitaEnterprise/releases/latest)**

---

## Sumário
1. [Instalar](#1-instalar)
2. [Primeiro uso](#2-primeiro-uso)
3. [Conectar uma IA](#3-conectar-uma-ia)
4. [Como usar](#4-como-usar)
5. [Como a empresa funciona](#5-como-a-empresa-funciona)
6. [Configurações, acessibilidade e PC fraco](#6-configurações-acessibilidade-e-pc-fraco)
7. [Atualizações, dados e desinstalação](#7-atualizações-dados-e-desinstalação)
8. [Privacidade e segurança](#8-privacidade-e-segurança)
9. [Problemas e ajuda](#9-problemas-e-ajuda)
10. [Para desenvolvedores](#10-para-desenvolvedores)

---

## 1. Instalar

Requisitos: **Windows 10 ou 11 (64 bits)**. Não precisa instalar Node, Python nem nada além do app.

1. Abra a página de **[Releases](https://github.com/PedroKeita/KeitaEnterprise/releases/latest)** e baixe o `Keita-Enterprise-Setup-<versão>.exe`, que fica em **Assets**.
2. Abra o arquivo baixado.
3. O instalador ainda não tem assinatura digital. Se o Windows mostrar **"O Windows protegeu o computador"**, clique em **Mais informações** e depois em **Executar assim mesmo**.
4. Escolha a pasta, digite o **nome da sua empresa** (ele aparece nos atalhos, na janela e no topo do app) e decida se o app abre junto com o Windows.
5. Pronto: o atalho fica na área de trabalho e no menu Iniciar.

## 2. Primeiro uso

Na primeira vez, um assistente de 3 passos te ajuda a começar:

1. **Nome:** confirme o nome da empresa e diga como os agentes devem te chamar.
2. **IA:** conecte pelo menos uma inteligência artificial (veja a seção abaixo). Dá para pular e fazer depois.
3. **Equipe:** escolha um modelo para começar.

| Modelo | Departamentos |
|---|---|
| Estudos | Diretoria, Faculdade, Estudos, Documentação, Pesquisa |
| Time de software | Diretoria, Projetos, UX, QA, Arquitetura, Documentação, Pesquisa |
| Conteúdo | Diretoria, Projetos, Documentação, Pesquisa |
| Completa | Todos |

Depois, tudo pode ser mudado: criar departamentos, contratar ou demitir funcionários, trocar nomes, cores e personalidades.

## 3. Conectar uma IA

Os agentes precisam de uma IA para pensar. Abra **Conexões** no menu lateral. Tudo usa as suas próprias contas.

| Tipo | Opções | Custo |
|---|---|---|
| **Grátis, na internet** | Gemini (Google): crie a chave em [aistudio.google.com](https://aistudio.google.com/apikey) e cole em Conexões | Grátis com limite diário |
| **Grátis, no seu PC** | Ollama ou LM Studio | Grátis, mas pede um PC com boa placa de vídeo |
| **Chave de API** | OpenAI, OpenRouter, Groq, DeepSeek, Mistral, xAI (Grok), Cerebras, Together AI, Fireworks AI, NVIDIA NIM, Moonshot (Kimi), Qwen | Pago por uso, na conta do provedor |
| **Assinatura** | Claude, GitHub Copilot, Antigravity | Usa a assinatura que você já paga; o login é feito num terminal dentro do próprio app |

- Cada chave é **testada antes de salvar** e fica guardada **só no seu PC**.
- No modo **Automático** (padrão), cada funcionário usa a melhor IA disponível e troca sozinho para outra quando a cota acaba.
- **Cotas das IAs** (menu lateral) mostra quanto você já usou de cada uma.

**Recomendação para começar:** Gemini, que é grátis e não exige um PC forte.

## 4. Como usar

- **Converse:** clique num funcionário no escritório 3D. Abre um painel com a aba *Conversa* (chat) e a aba *Tarefas*.
- **Mande trabalho:** use **Nova tarefa**. Pedidos amplos vão para a **Diretoria**, que divide o trabalho e repassa aos departamentos. Você vê os bonecos indo até a mesa dos colegas.
- **Acompanhe:** o quadro de **Tarefas** separa pendentes, em andamento, aguardando colega e concluídas. Clique numa tarefa para ver o resultado, quem ajudou e a linha do tempo.
- **Entregas:** os documentos que os agentes salvam ficam em **Entregas**.
- **Peça pelo chat:** algo como *"crie uma tarefa para montar meu cronograma de provas"*. O agente cria a tarefa sozinho.
- **Prazo:** tarefas com prazo de 2 dias ou mais podem ir para a fila da IA local, sem custo.
- **Reunião:** junta os chefes para discutir um assunto com você.

**Modo de visualização** (topo da tela): **3D** mostra o campus; **Painel** mostra a empresa em cartões, com a tarefa e o que cada funcionário está fazendo agora. O Painel é leve e funciona em qualquer PC; se o 3D não abrir, o app usa o Painel sozinho.

Cores no chão de cada boneco: cinza = livre, verde = trabalhando, amarelo = aguardando colega, azul = pensando.

## 5. Como a empresa funciona

| Nível | Quem | O que faz |
|---|---|---|
| 👑 Diretora | 1 para a empresa | Recebe pedidos amplos e aciona os chefes |
| ⭐ Chefe | 1 por departamento | Planeja e divide o trabalho do departamento |
| 🤝 Braço direito | 1 por departamento | Detalha instruções, distribui para as salas e revisa |
| 🔧 Agente | 1 por sala | Executa tarefas pequenas e específicas |

- Os funcionários **delegam tarefas entre si** e trabalham ao mesmo tempo.
- **Skills** são procedimentos em passos (ex.: "resumir conteúdo", "planejar a semana") que os agentes seguem.
- **Obsidian (opcional):** se você usa o Obsidian, informe a pasta do cofre nas configurações. Todos os agentes podem consultar suas notas; só o departamento de Documentação escreve, e apenas na pasta própria dele.
- **Pesquisa:** o departamento de Pesquisa busca novidades na internet, sempre com fonte e data (**Atualizar radar**).

## 6. Configurações, acessibilidade e PC fraco

Abra **⚙️ Configurações**:

- **Nome da empresa**, como os agentes te chamam e um **contexto sobre você** que todos os agentes leem.
- **Tamanho da letra:** Normal, Grande ou Maior.
- **Alto contraste.**
- **Menos movimento:** a câmera não desliza e as animações somem (já vem ligado se o Windows estiver configurado para reduzir animações).
- **Modo PC fraco:** 3D sem sombras e com menos nitidez. Mesmo sem ele, o app reduz a qualidade sozinho se ficar lento.
- **Edição de código pelos agentes:** vem **desligada**. Se ligar, os departamentos de Projetos e Arquitetura podem criar e alterar arquivos nas pastas de projeto que você liberar. Cada mudança vira um commit no git e pode ser desfeita.

Tudo funciona pelo teclado: **Tab** navega, **Enter** confirma e **Esc** fecha janelas.

## 7. Atualizações, dados e desinstalação

- **Atualização automática:** o app verifica se há versão nova ao abrir e a cada 6 horas. Quando encontra, baixa em segundo plano e pergunta se pode reiniciar. Se você escolher "Depois", ela é instalada quando você sair do app.
- **Seus dados** (empresa, conversas, tarefas, entregas e chaves) ficam em `%APPDATA%\Keita Enterprise`. Atualizar **nunca** apaga nada.
- **Bandeja:** fechar a janela deixa o app perto do relógio. Para sair de verdade, clique com o botão direito no ícone e escolha **Sair**.
- **Desinstalar:** em *Configurações do Windows → Aplicativos*. O desinstalador pergunta se você quer apagar também os seus dados.

## 8. Privacidade e segurança

- Não existe servidor do Keita Enterprise: o app roda **no seu PC** e só conversa com as IAs que **você** conectou.
- As chaves de API ficam só no seu computador e nunca aparecem no diagnóstico.
- A interface só aceita conexões do próprio PC.
- Os agentes só leem as pastas que você liberar e, por padrão, **não editam código**.

## 9. Problemas e ajuda

| Problema | O que fazer |
|---|---|
| "O Windows protegeu o computador" | **Mais informações → Executar assim mesmo** (o instalador não tem assinatura digital paga) |
| Agentes não respondem | Abra **Conexões** e confira se pelo menos uma IA está conectada; veja também **Cotas das IAs** |
| 3D lento | Ligue o **Modo PC fraco** nas configurações |
| IA local muito lenta | Use um modelo menor no Ollama ou deixe tarefas pesadas para o Gemini |
| Outro problema | Menu **Ajuda → Copiar diagnóstico** e abra uma [issue](https://github.com/PedroKeita/KeitaEnterprise/issues) colando o texto. Ele leva a versão, o estado das IAs e o fim do log, **nunca** as suas chaves |

## 10. Para desenvolvedores

Requisitos: **Node.js 24** e **Git**.

```bash
git clone https://github.com/PedroKeita/KeitaEnterprise.git
cd KeitaEnterprise
npm install
npm run dev      # servidor + interface com recarregamento automático
npm test         # verificação de tipos + testes
npm run app      # abre o aplicativo Electron usando o código local
npm run dist     # gera o instalador em release/
```

Tecnologias: Electron, Express, Three.js e TypeScript (o Node 24 roda `.ts` direto; o Vite monta a interface; o esbuild empacota o servidor para o instalador).

```
electron/          app de PC: janela, bandeja, atualização, instalador (installer.nsh)
server/
  index.ts         API e eventos ao vivo (SSE)
  core/            estado salvo, caminhos, validação, conexões, diagnóstico
  ai/              cérebros: provedores, Claude, CLIs, APIs, cotas
  team/            agentes, hierarquia, ferramentas, reunião, rotinas, skills, modelos de equipe
  code/            escrita de código pelos agentes (travas e commits)
  skills/          skills iniciais (Markdown)
src/
  main.ts          interface principal
  scene/           campus e escritório 3D (Three.js)
  ui/              telas: conexões, cotas, primeiro uso, preferências, modal
scripts/           build do servidor, reinício, envio ao GitHub
docs/              plano de distribuição, notas de versão, README traduzidos
```

**Lançar uma versão:** escreva as notas em `docs/releases/vX.Y.Z.md`, crie a tag e envie:

```bash
git tag -a v1.0.1 -m "Keita Enterprise 1.0.1"
git push origin v1.0.1
```

O GitHub Actions roda os testes, gera o instalador no Windows e publica o Release com o `.exe`, o `latest.yml` (usado pela atualização automática) e as notas.

## Licença

Todos os direitos reservados. Nenhuma licença de uso, cópia, modificação ou distribuição é concedida sem autorização por escrito do autor. Veja [LICENSE](LICENSE).
