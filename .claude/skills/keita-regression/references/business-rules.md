# Business rules of Keita Enterprise

Every rule the app must keep. The last column says what protects it:
- **rules**: `scripts/check_rules.py`
- **ui**: `scripts/check_ui.py`
- **unit**: `npm test` (`tests/`)
- **review**: no automatic check, look at the screenshots or the code

## Security

| Rule | Checked by |
|---|---|
| Only localhost can reach the API. | rules |
| Every change needs the `X-Keita` header, so another site cannot send one. | rules |
| A deliverable cannot be read outside its folder. | rules |
| The company logo only accepts a real PNG. | rules |
| Keys, tokens and connector secrets never reach the screen, the logs or git. | rules, review |
| An API key is tested before it is saved. | unit, review |
| Azure and custom APIs need an https address. | rules |
| `server/code/writer.ts`, `projects.ts`, `core/validation.ts` and `core/connections.ts` do not change unless the owner asks. | review |

## Tasks

| Rule | Checked by |
|---|---|
| A task needs a title and an existing employee. | rules |
| A finished task goes to review. Only the owner approves it. | rules |
| Approving takes the task out of review. | rules |
| A deliverable whose check failed cannot be approved. | review |
| A finished task cannot be canceled. | rules |
| "Wait until" does not accept a time in the past. | rules |
| A running task with no progress for 6 minutes counts as stalled. | unit |
| `GET /state` never sends the task's log, result or checkpoint. The detail endpoint does. | rules |

## Routines

| Rule | Checked by |
|---|---|
| The ready-made routines are AI radar, Backup and Week planning. | rules |
| Keita's internal reviews (UX, QA, architecture) are not listed. | rules |
| The owner can create routines, each with a schedule and an existing employee. | rules |
| A ready-made routine can be turned off, but not deleted. | rules |
| A routine that is off has no next run. | rules |
| Backup uses no AI and keeps a copy. | rules |

## Team and memory

| Rule | Checked by |
|---|---|
| A new company starts with departments and employees. | rules |
| The owner can create a department and hire into it. | rules |
| Undo on Hire removes the new employee. | rules |
| An employee's memory is saved exactly as written. | rules |
| Skills live in a view inside Team. | ui, review |

## Settings and files

| Rule | Checked by |
|---|---|
| Settings save on change. There is no Save button. | rules |
| Approved deliverables go to `Documents/Keita/Deliverables` by default. The owner can change the folder. | rules |
| That folder must be a full path. | rules |

## AIs and connectors

| Rule | Checked by |
|---|---|
| The API list includes Anthropic, Cohere, Azure OpenAI and a custom API. | rules |
| The app does not depend on Claude Desktop. | review |
| Presets: LousIA, Obsidian, Notion, Figma, GitHub and Google Drive. | rules |
| Notion and Figma sign in with OAuth. They never ask for a token. | rules |
| By default a connector's read tools are allowed, and its merge and delete tools are blocked. | unit |
| When a tool needs permission, the owner answers Allow once, Always allow or Deny. | review |

## Interface

| Rule | Checked by |
|---|---|
| The first run is full screen, with 3 steps: company, AI, team. The AI step can be skipped. | ui |
| Every page has its own address, and the last place opens again. | ui |
| Esc closes one layer at a time: popover, confirmation, window, panel, page, office. | ui |
| A window with typed text asks before discarding it. New task and Search keep the draft instead. | ui |
| Deleting always asks first, and the safe button has the focus. | ui |
| The task panel keeps one order: state, stages, timeline. | ui |
| Search with no results offers to create a task with the text. | ui |
| Alt+1 to Alt+9 open the pages, Ctrl+N a new task, Ctrl+, the settings and F1 help. | ui |
| Alt+letter shortcuts stay as extras. | review |
| Office: the place menu and views are at the top left, Expand at the top right, General meeting and Walk at the bottom left, zoom at the bottom right. | ui |
| With a building, a floor or the board open, General meeting and Walk sit beside the view selector. | ui |
| An open building lists its floors; an open floor shows its people and the path back. | ui |
| The campus is a block of land, and a building or floor shows alone. 3D labels have no emoji. | ui, review |
| The board has one card per department, plus New department. | ui |
| AI and connector brands show their icon. | ui |
| Notifications show an icon, the title, one line and the time, with nothing overlapping. | ui |
| A long AI name is cut inside its column, never over the next one. | ui |
| The 2D view stays in the code, but its option is hidden. | ui |
| A LousIA board opens in its own window. | review |
| No script errors on any screen. | ui |
| UI text and code names are in English. Stored values stay in Portuguese. | review |

## Decided and not built

These are not regressions:
- **Budget in R$**: the owner will discuss it later.
- **Continue in terminal**: removed by the owner's decision.
