---
name: keita-regression
description: Full regression test of Keita Enterprise. Use when the developer asks to test, check or validate the app, to see if everything still works after a change, before a commit or a release, or names this skill.
---

# Keita regression test

One request ("run the regression test", "is everything still working?") checks the whole app:
- the type check, every unit and e2e test, and both builds;
- the business rules, through the real API;
- the interface rules, in a headless browser, with a screenshot of every screen.

The developer only has to ask.

## What to do

1. From the repository root, run the whole suite and wait for it. It takes 5 to 10 minutes, so give the command a long timeout:

   ```
   python .claude/skills/keita-regression/scripts/run_all.py
   ```

   - `--quick` skips the browser stage. It runs only the static checks and the API rules, in about 3 minutes.
   - `--only static|rules|ui` runs one stage.
   - Exit code 0 means everything passed.

2. If the preflight fails, fix the setup and run again:
   - If `node_modules` is missing, run `npm install`.
   - If Playwright is missing, run `pip install playwright` and then `python -m playwright install chromium`.
   - If Playwright cannot download Chromium on this machine, set `KEITA_CHROME` to a Chrome or Chromium executable.

3. Read `regression-report/REPORT.md`. It lists each stage, what failed and why, and the screenshots taken.

4. If the change touched the interface, review the screenshots in `regression-report/screens/`:
   - Compare them with the rules in `references/business-rules.md`, section "Interface".
   - When the Figma tools are available, also compare them with the handoff. The file key is `pfIgLSD2XJuSlkqRSfhf9K`. The handoff is page 15 (node `20:123`) and the screens are on page 12 (node `117:2081`).
   - Report the differences. Do not "fix" a difference the design does not ask for.

5. Answer the developer in their language, briefly:
   - Give the result first: `76 / 76 passed`, or what failed.
   - For each failure, say which rule it protects and the likely cause in the code. Read the file the failing check points to, then suggest a fix. Make the fix only if they ask.
   - Do not commit anything.

## Rules for the suite

- **Never the real `data/` folder.** Every server runs:
  - with a temporary `KEITA_DATA_DIR`;
  - in `KEITA_SAFE_MODE`, where no AI is called and tasks finish with simulated text;
  - on a free port, so it does not clash with an open Keita.
- **No secrets.** Never print `.env`, keys or tokens in the report or in the answer.
- **A failing check is a regression** until proven otherwise. Do not loosen a check to make it pass. If a rule really changed because the owner decided so, change the check and the rule in `references/business-rules.md` together, and say so.

## When a developer adds a feature

Add the rule the feature introduces, so the next run protects it:
- **A server rule** (a validation, a permission, a state change): add a `c.check("<the rule in one sentence>", <condition>)` to `scripts/check_rules.py`. Call the API with `api.get/post/put/patch/delete`.
- **An interface rule** (a screen, a shortcut, a layer): add a Playwright step to `scripts/check_ui.py`. For a new screen, also take a screenshot.
- **A pure function** (a parser, a schedule, a permission default): add a unit test in `tests/`, mirroring the source path (see AGENTS.md). `npm test` already runs it.

Then add the rule to `references/business-rules.md`, under its area.

## Files

- `scripts/run_all.py`: runs the whole suite and writes the report.
- `scripts/check_rules.py`: checks the business rules through the API.
- `scripts/check_ui.py`: checks the interface rules in the browser and takes the screenshots.
- `scripts/common.py`: the temporary server, the API client and the results.
- `references/business-rules.md`: every rule the app must keep, and where each one is checked.
