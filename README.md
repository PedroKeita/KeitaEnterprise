# 🏢 Keita Enterprise

**English** · [日本語](docs/readme/README.ja.md) · [Русский](docs/readme/README.ru.md) · [中文](docs/readme/README.zh.md)

Your personal company of AI agents, in 3D. Each area of your life (college, work, projects, studies) becomes a **department**, and the **employees are AI agents**. You chat with them and assign tasks; they split the work among themselves, save documents and hand you the result. You watch it all happen as the characters walk around the office.

![Keita Enterprise running (fictional data)](docs/media/demo.gif)

**[⬇️ Download for Windows](https://github.com/PedroKeita/KeitaEnterprise/releases/latest)**

---

## 1. Install

Requirements: **Windows 10 or 11 (64-bit)**. No Node, Python or anything else is needed.

1. Open the **[Releases](https://github.com/PedroKeita/KeitaEnterprise/releases/latest)** page and download `Keita-Enterprise-Setup-<version>.exe` under **Assets**.
2. Run the downloaded file.
3. The installer is not digitally signed yet. If Windows shows **"Windows protected your PC"**, click **More info** and then **Run anyway**.
4. Pick a folder, type **your company's name** (it is used for the shortcuts, the window and the app header) and choose whether the app starts with Windows.
5. Done: shortcuts are on the desktop and in the Start menu.

## 2. First run

A 3-step wizard helps you get started:

1. **Name:** confirm the company name and tell the agents what to call you.
2. **AI:** connect at least one AI (see below). You can skip it and do it later.
3. **Team:** pick a starting template.

| Template | Departments |
|---|---|
| Studies | Board, College, Studies, Documentation, Research |
| Software team | Board, Projects, UX, QA, Architecture, Documentation, Research |
| Content | Board, Projects, Documentation, Research |
| Full | All of them |

Everything can be changed later: create departments, hire or fire employees, change names, colors and personalities.

## 3. Connect an AI

Agents need an AI to think. Open **Connections** in the side menu. Everything uses your own accounts.

| Type | Options | Cost |
|---|---|---|
| **Free, online** | Gemini (Google): create a key at [aistudio.google.com](https://aistudio.google.com/apikey) and paste it in Connections | Free with a daily limit |
| **Free, on your PC** | Ollama or LM Studio | Free, but needs a PC with a good graphics card |
| **API key** | OpenAI, OpenRouter, Groq, DeepSeek, Mistral, xAI (Grok), Cerebras, Together AI, Fireworks AI, NVIDIA NIM, Moonshot (Kimi), Qwen | Pay per use, on the provider's account |
| **Subscription** | Claude, GitHub Copilot, Antigravity | Uses the subscription you already pay for; you log in through a terminal built into the app |

- Each key is **tested before it is saved** and is stored **only on your PC**.
- In **Automatic** mode (default), each employee uses the best available AI and switches to another one when a quota runs out.
- **AI quotas** (AI quotas) shows how much of each one you have used.

**Recommended to start:** Gemini, which is free and does not need a powerful PC.

## 4. How to use

- **Chat:** click an employee in the 3D office. A panel opens with a *Conversa* (chat) tab and a *Tarefas* (tasks) tab.
- **Assign work:** use **Nova tarefa** (New task). Broad requests go to the **Board**, which splits the work and passes it to the departments. You see the characters walking to their colleagues' desks.
- **Track progress:** the **Tasks** board shows pending, in progress, waiting for a colleague and done. Click a task to see the result, who helped and the timeline.
- **Deliverables:** documents saved by the agents are listed under **Entregas**.
- **Ask in the chat:** for example *"create a task to build my exam schedule"*. The agent creates the task itself.
- **Deadlines:** tasks due in 2 days or more can go to the local AI queue, at no cost.
- **Meeting:** gathers the department heads to discuss a topic with you.

**View mode** (top of the screen): **3D** shows the campus; **Painel** (Panel) shows the company as cards, with each employee's task and what they are doing right now. The Panel is light and works on any PC; if 3D does not open, the app switches to the Panel by itself.

Floor colors under each character: gray = free, green = working, yellow = waiting for a colleague, blue = thinking.

## 5. How the company works

| Level | Who | What they do |
|---|---|---|
| 👑 Director | 1 per company | Receives broad requests and engages the heads |
| ⭐ Head | 1 per department | Plans and splits the department's work |
| 🤝 Right hand | 1 per department | Details instructions, assigns them to rooms and reviews |
| 🔧 Agent | 1 per room | Does small, specific tasks |

- Employees **delegate tasks to each other** and work at the same time.
- **Skills** are step-by-step procedures (e.g. "summarize content", "plan the week") the agents follow.
- **Obsidian (optional):** if you use Obsidian, set your vault folder in the settings. All agents can read your notes; only the Documentation department writes, and only in its own folder.
- **Research:** the Research department looks up news on the internet, always with source and date (**Atualizar radar**).

## 6. Settings, accessibility and low-end PCs

Open **⚙️ Settings**:

- **Company name**, what the agents call you and a **context about you** that every agent reads.
- **Font size:** Normal, Large or Larger.
- **High contrast.**
- **Reduce motion:** the camera stops gliding and animations are removed (on by default if Windows is set to reduce animations).
- **Low-end PC mode:** 3D without shadows and with lower resolution. Even without it, the app lowers quality by itself when it gets slow.
- **Code editing by agents:** **off** by default. When on, the Projects and Architecture departments can create and change files in the project folders you allow. Each change becomes a git commit and can be undone.

Everything works with the keyboard: **Tab** moves, **Enter** confirms, **Esc** closes windows.

## 7. Updates, data and uninstalling

- **Automatic updates:** the app checks for a new version on start and every 6 hours. When it finds one, it downloads it in the background and asks to restart. If you choose "Later", it is installed when you quit.
- **Your data** (company, chats, tasks, deliverables and keys) lives in `%APPDATA%\Keita Enterprise`. Updating **never** deletes anything.
- **Tray:** closing the window keeps the app next to the clock. To really quit, right-click the icon and choose **Sair** (Quit).
- **Uninstall:** in *Windows Settings → Apps*. The uninstaller asks whether to delete your data too.

## 8. Privacy and security

- There is no Keita Enterprise server: the app runs **on your PC** and only talks to the AIs **you** connected.
- API keys stay on your computer and never appear in the diagnostics.
- The interface only accepts connections from your own PC.
- Agents only read the folders you allow and, by default, **do not edit code**.

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| "Windows protected your PC" | **More info → Run anyway** (the installer has no paid digital signature) |
| Agents do not answer | Open **Connections** and check that at least one AI is connected; also check **AI quotas** |
| Slow 3D | Turn on **low-end PC mode** in the settings |
| Local AI too slow | Use a smaller model in Ollama or leave heavy tasks to Gemini |
| Anything else | **Help → Copy diagnostics** and open an [issue](https://github.com/PedroKeita/KeitaEnterprise/issues) with the text. It includes the version, AI status and the end of the log, **never** your keys |

## 10. For developers

Requirements: **Node.js 24** and **Git**.

```bash
git clone https://github.com/PedroKeita/KeitaEnterprise.git
cd KeitaEnterprise
npm install
npm run dev      # server + UI with hot reload
npm test         # type check + tests
npm run app      # opens the Electron app from the local code
npm run dist     # builds the installer into release/
```

Stack: Electron, Express, Three.js and TypeScript (Node 24 runs `.ts` directly; Vite builds the UI; esbuild bundles the server for the installer).

```
electron/          desktop app: window, tray, updates, installer (installer.nsh)
server/
  index.ts         API and live events (SSE)
  core/            saved state, paths, validation, connections, diagnostics
  ai/              brains: providers, Claude, CLIs, APIs, quotas
  team/            agents, hierarchy, tools, meetings, routines, skills, team templates
  code/            code writing by agents (locks and commits)
  skills/          starter skills (Markdown)
src/
  main.ts          main interface
  scene/           3D campus and office (Three.js)
  ui/              screens: connections, quotas, onboarding, preferences, modal
scripts/           server build, restart, push to GitHub
docs/              distribution plan, release notes, translated READMEs
```

**Releasing:** write the notes in `docs/releases/vX.Y.Z.md`, then create and push a tag:

```bash
git tag -a v1.0.1 -m "Keita Enterprise 1.0.1"
git push origin v1.0.1
```

GitHub Actions runs the tests, builds the installer on Windows and publishes the Release with the `.exe`, `latest.yml` (used by auto-update) and the notes.

## License

All rights reserved. No license to use, copy, modify or distribute is granted without the author's written permission. See [LICENSE](LICENSE).
