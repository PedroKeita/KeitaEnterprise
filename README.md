# 🏢 Keita Enterprise

**English** · [日本語](docs/readme/README.ja.md) · [Русский](docs/readme/README.ru.md) · [中文](docs/readme/README.zh.md)

**Your own company of AI agents, in 3D.** Each area of your life (college, work, projects, studies) becomes a **department**, and the **employees are AI agents**. Give them a task: they split the work, talk to each other, ask you when a choice is yours, and hand you the result to review. You watch it all happen in the office.

[![Keita Enterprise in 40 seconds (fictional data)](docs/media/demo.gif)](docs/media/keita-enterprise.mp4)

<p align="center"><a href="docs/media/keita-enterprise.mp4">▶️ <b>Watch in full quality, with sound</b></a> &nbsp;·&nbsp; <a href="https://github.com/PedroKeita/KeitaEnterprise/releases/latest">⬇️ <b>Download for Windows</b></a></p>

| | |
|---|---|
| 🏙️ **A living 3D office** | Buildings, floors and desks. Each desk shows who is working, who is done and who needs you. |
| 🧩 **Work that splits itself** | Ask for something big. The Board divides it between departments and puts the parts back together. |
| 🙋 **You make the calls** | Questions, permissions and deliverables wait for you in one place. Nothing is approved without you. |
| 🔌 **Your AIs, your apps** | Claude, Gemini, Copilot, Antigravity, local models and more than a dozen APIs. Connects to Notion, Figma, GitHub, Google Drive, Obsidian and LousIA. |
| 🔒 **On your PC** | No Keita server. Your company, chats and keys stay on your computer. |

![The office: a floor open, with its people and what each one is doing](docs/media/office.jpg)

---

## 1. Install

Requirements: **Windows 10 or 11 (64-bit)**. No Node, Python or anything else is needed.

1. Open the **[Releases](https://github.com/PedroKeita/KeitaEnterprise/releases/latest)** page and download `Keita-Enterprise-Setup-<version>.exe` under **Assets**.
2. Run the downloaded file.
3. The installer is not digitally signed yet. If Windows shows **"Windows protected your PC"**, click **More info** and then **Run anyway**.
4. Pick a folder, type **your company's name** (it is used for the shortcuts, the window and the app header) and choose whether the app starts with Windows.
5. Done: shortcuts are on the desktop and in the Start menu.

## 2. First run

Three steps, on a full screen:

1. **Your company:** its name, color and logo, and what the agents should call you.
2. **Connect an AI:** pick one (see below), or skip it. Without an AI, Keita opens in **simulated mode** so you can try everything first.
3. **Team template:** choose a starting point.

| Template | Departments |
|---|---|
| Studies | Board, College, Studies, Documentation, Research |
| Software team | Board, Projects, UX, QA, Architecture, Documentation, Research |
| Content | Board, Projects, Documentation, Research |
| Full | All of them |

Everything can change later: create departments, hire or remove employees, and edit names, colors and personalities.

## 3. Connect an AI

Agents need an AI to think. Open **AIs → Connections**. Everything uses your own accounts.

| Type | Options | Cost |
|---|---|---|
| **Free, online** | Gemini: create a key at [aistudio.google.com](https://aistudio.google.com/apikey) and paste it | Free, with a daily limit |
| **Free, on your PC** | Ollama or LM Studio | Free, but needs a PC with a good graphics card |
| **Subscription** | Claude, GitHub Copilot, Antigravity | Uses the plan you already pay for. You sign in through a terminal inside the app |
| **API key** | OpenAI, Anthropic, OpenRouter, Groq, DeepSeek, Mistral, xAI, Cerebras, Together AI, Fireworks AI, NVIDIA NIM, Moonshot (Kimi), Qwen, Cohere, Azure OpenAI, or your own API | Pay per use, on the provider's account |

- Each key is **tested before it is saved** and stays **on your PC**.
- On **Automatic** (the default), each employee uses the best AI available and moves to another one when a quota runs out.
- **AIs → Quotas** shows how much of each one is left and when it resets. You can set a limit for each.

**Where to start:** Gemini. It is free and does not need a powerful PC.

![AIs and how much each one has left](docs/media/ais.jpg)

## 4. How to use

- **Give a task:** press **Ctrl + N**, write what you need and choose **Assign**. Leave *The Board decides* selected and the work goes to the right people.
- **Follow it:** open a task to see its stage, who is doing each part and the timeline. **Tasks** lists everything, with filters.
- **Decide:** when an agent needs a choice or a permission, it waits in **Decisions**. The task goes on as soon as you answer.
- **Review:** open a deliverable, then **Approve** it or **Ask for a change**. Approved files go to `Documents/Keita/Deliverables`, or to the folder you choose in Settings. Code changes open as a diff, with notes per line.
- **Chat:** click an employee in the office to talk to them.
- **Routines:** work that repeats on a schedule. **AI radar**, **Backup** and **Week planning** come ready, and you can add your own.
- **Connectors:** link Notion, Figma, GitHub, Google Drive, Obsidian or LousIA, choose which departments use each one, and what agents can do: always allow, ask first or block.
- **General meeting:** gather the department heads to discuss a topic with you.
- **Walk the building:** explore the office in first person.

The office has two views: **3D**, and **Board**, with one card per department. The Board is light and works on any PC; if 3D does not open, the app switches to it by itself.

| Shortcut | What it does |
|---|---|
| `Ctrl + K` | Search or run anything |
| `Ctrl + N` | New task |
| `Ctrl + M` | General meeting |
| `Alt + 1` to `Alt + 9` | Home to Connectors |
| `Ctrl + ,` | Settings |
| `Esc` | Go back one layer |

![A question from an agent, waiting for your answer](docs/media/decisions.jpg)

## 5. How the company works

| Level | Who | What they do |
|---|---|---|
| Director | 1 per company | Receives broad requests and engages the heads |
| Head | 1 per department | Plans and splits the department's work |
| Right hand | 1 per department | Details instructions, assigns them to rooms and reviews |
| Agent | 1 per room | Does small, specific tasks |

- Employees **delegate tasks to each other** and work at the same time.
- **Skills** are step-by-step procedures (e.g. "summarize content", "plan the week") the agents follow. See them in **Team → Skills**.
- **Obsidian (optional):** if you use Obsidian, set your vault folder in the settings. All agents can read your notes; only the Documentation department writes, and only in its own folder.
- **Memory:** each employee remembers facts from past work. You can read and edit them on their page.
- **Research:** the Research department looks up news on the internet, always with source and date.

## 6. Settings, accessibility and low-end PCs

Open **Settings**. Changes save by themselves.

- **Company name, color and logo**, what the agents call you and a **context about you** that every agent reads.
- **Text size** for the whole app.
- **High contrast.**
- **Reduce motion:** the camera stops gliding and animations are removed (on by default if Windows is set to reduce animations).
- **Low-power mode:** 3D without shadows and with lower resolution. Even without it, the app lowers quality by itself when it gets slow.
- **Code editing by agents:** **off** by default. When on, departments with permission can change files in the project folders you allow. Each task works on its own git branch, and nothing reaches your main branch until you approve.

Everything works with the keyboard. **Help** lists every shortcut.

## 7. Updates, data and uninstalling

- **Automatic updates:** the app checks for a new version on start and every 6 hours. When it finds one, it downloads it in the background and asks to restart. If you choose "Later", it is installed when you quit.
- **Your data** (company, chats, tasks, deliverables and keys) lives in `%APPDATA%\Keita Enterprise`. Updating **never** deletes anything.
- **Tray:** closing the window keeps the app next to the clock. To really quit, right-click the icon and choose **Quit**.
- **Uninstall:** in *Windows Settings → Apps*. The uninstaller asks whether to delete your data too.

## 8. Privacy and security

- There is no Keita Enterprise server: the app runs **on your PC** and only talks to the AIs **you** connected.
- API keys and connector tokens stay on your computer and never appear in the diagnostics. Connector tokens are encrypted.
- The interface only accepts connections from your own PC.
- Agents only read the folders you allow and, by default, **do not edit code**.

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| "Windows protected your PC" | **More info → Run anyway** (the installer has no paid digital signature) |
| Agents do not answer | Open **AIs → Connections** and check that at least one is connected; then check **Quotas** |
| Slow 3D | Turn on **Low-power mode** in Settings, or use the **Board** view |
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
python .claude/skills/keita-regression/scripts/run_all.py   # full regression: tests, builds, rules and screens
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
  screens/         one module per screen
  app/             router, shared state, frame (top bar, menu)
  ui/              shared pieces: icons, brands, modals, popovers
tests/             unit tests, mirroring the code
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
