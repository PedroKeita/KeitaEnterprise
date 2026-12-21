# Distribution to friends: to-do list

Goal: anyone downloads an `.exe` from the GitHub **Releases** page, installs it choosing their own company name, and uses their own AIs. Shell: **Electron**.

## Phase 1: the app runs with nothing else installed
- [x] Server running inside Electron (no Node install required): bundle the server to JavaScript at build time (esbuild) and start it from the main process.
- [x] Per-user data in `%APPDATA%\<company name>` (`empresa.json`, `.env`, logs), separate from the program folder. Updating the app never deletes data.
- [x] Generic starter company: remove the current sample company from `server/core/store.ts` and offer ready-made templates ("Studies", "Software team", "Content") or start empty.
- [x] Skills and texts without personal references (e.g. `weekly-plan.md`, `obsidian-note.md`, `routines.ts`).
- [x] Configurable paths (Obsidian vault, project folders) only through the UI, with no personal defaults.

## Phase 2: installer
- [x] `electron-builder` with an NSIS installer.
- [x] Extra installer page: **"What will your company be called?"** sets the name of the shortcut, the Start menu entry, the window and the app header.
- [x] Options: desktop shortcut (checked), start with Windows (unchecked).
- [x] Uninstalling asks whether to keep or delete the data.
- [x] node-pty (embedded terminal) included with the prebuilt Windows binary.

## Phase 3: first run and UX/UI
- [x] First-run wizard: company name and what to call you, then connect an AI (free Gemini, Ollama or a subscription; visible "Skip"), then a team template (Studies, Software team, Content, Full), then a suggested first task. (Color and logo come later.)
- [ ] Review every screen to use the same components (buttons, cards, empty states, errors that say what to do).
- [ ] Jargon-free texts.
- [x] Accessibility: contrast checked, full keyboard support, screen reader, adjustable font size, option to reduce 3D motion.
- [x] "Low-end PC" mode in the settings (no shadows, 1x resolution); the FPS meter still lowers quality on its own.
- [x] Code editing by agents off by default, with a clear warning when turned on.

## Phase 4: Releases and updates
- [x] GitHub Actions: when a `v*` tag is created, build the `.exe` on Windows and attach it to the **Releases** page automatically.
- [x] `electron-updater` reading the Releases: the app announces a new version and updates with one click.
- [x] App version visible in Help, plus a "Copy diagnostics" button (version, connection status, end of the log; never keys).
- [x] Release notes for every Release.
- [ ] Optional: code-signing certificate (without it Windows shows "unknown publisher": *More info → Run anyway*).

## Before making the repository public
- [x] History rewritten without personal data (email, company, college) and author using a private GitHub email.
- [x] License (all rights reserved, see `LICENSE`).
- [x] README for newcomers: what it is, screenshots, how to install from the `.exe`, how to run the code.
- [ ] Final scan for secrets in the history.
