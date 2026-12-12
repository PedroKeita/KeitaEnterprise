# Distribuição para amigos — pendências

Objetivo: qualquer pessoa baixa um `.exe` na página de **Releases** do GitHub, instala escolhendo o nome da própria empresa e usa as próprias IAs. Casca: **Electron**.

## Fase 1 — o app roda sem nada instalado
- [x] Servidor rodando dentro do Electron (sem exigir Node instalado): converter o servidor para JavaScript no build (esbuild) e iniciá-lo pelo processo principal.
- [x] Dados por usuário em `%APPDATA%\<nome da empresa>` (`empresa.json`, `.env`, logs), separados da pasta do programa. Atualizar o app nunca apaga dados.
- [x] Empresa inicial genérica: tirar a empresa de exemplo atual de `server/core/store.ts` e oferecer modelos prontos ("Estudos", "Time de software", "Conteúdo") ou começar vazio.
- [ ] Skills e textos sem referências pessoais (ex.: `weekly-plan.md`, `obsidian-note.md`, `routines.ts`).
- [ ] Caminhos configuráveis (cofre do Obsidian, pastas de projetos) só pela tela, sem padrão pessoal.

## Fase 2 — instalador
- [x] `electron-builder` com instalador NSIS em português.
- [x] Tela extra no instalador: **"Como vai se chamar a sua empresa?"** → nome do atalho, do menu Iniciar, da janela e do topo do app.
- [x] Opções: atalho na área de trabalho (marcado), iniciar com o Windows (desmarcado).
- [x] Desinstalar pergunta se mantém ou apaga os dados.
- [x] node-pty (terminal embutido) incluído com o binário pronto do Windows.

## Fase 3 — primeiro uso e UX/UI
- [x] Assistente de primeiro uso: nome da empresa e como te chamar → conectar uma IA (Gemini grátis, Ollama ou assinatura; "Pular" visível) → modelo de equipe (Estudos, Time de software, Conteúdo, Completa) → primeira tarefa sugerida. (Cor e logo ficam para depois.)
- [ ] Revisão de todas as telas com os mesmos componentes (botões, cartões, estados vazios, erros dizendo o que fazer).
- [ ] Textos sem jargão.
- [x] Acessibilidade: contraste conferido, tudo por teclado, leitor de tela, tamanho de fonte ajustável, opção de reduzir movimento do 3D.
- [x] Modo "PC fraco" nas configurações (sem sombras, nitidez 1x); o medidor de FPS continua baixando a qualidade sozinho.
- [x] Modo de edição de código pelos agentes desligado por padrão, com aviso claro ao ligar.

## Fase 4 — Releases e atualização
- [ ] GitHub Actions: ao criar uma tag `v*`, gerar o `.exe` no Windows e anexar à página de **Releases** automaticamente.
- [ ] `electron-updater` lendo as Releases: o app avisa que há versão nova e atualiza com um clique.
- [ ] Versão do app visível em Ajuda + botão "Copiar diagnóstico" (versão, estado das conexões, fim do log; nunca chaves).
- [ ] Notas de versão em português em cada Release.
- [ ] Opcional: certificado de assinatura de código (sem ele o Windows mostra "editor desconhecido": *Mais informações → Executar assim mesmo*).

## Antes de deixar o repositório público
- [x] Histórico reescrito sem dados pessoais (e-mail, empresa, faculdade) e autor com e-mail privado do GitHub.
- [ ] Licença (sugestão: MIT).
- [ ] README para quem chega de fora: o que é, prints, como instalar pelo `.exe`, como rodar o código.
- [ ] Varredura final de segredos no histórico.
