"""Interface rules of Keita checked in a real browser (Playwright, headless): navigation, layers, shortcuts,
confirmations, first run. Saves a screenshot of every screen in regression-report/screens/ for a visual review.

Needs: pip install playwright && python -m playwright install chromium"""
from __future__ import annotations

import asyncio
import os
import shutil
import sys

from common import OUT, Checks, server, safe_print_header

try:
    from playwright.async_api import async_playwright
except ImportError:
    raise SystemExit("Playwright is missing: pip install playwright && python -m playwright install chromium")

SCREENS = OUT / "screens"
IGNORED_CONSOLE = ("WebGL", "GPU stall", "GL Driver", "swiftshader", "Failed to load resource", "net::ERR", "favicon")
PAGES = [  # (shortcut, expected address, what shows)
    ("Alt+1", "#/home", "#home:not(.hidden)"),
    ("Alt+2", "#/decisions", "#decisions .dec-list"),
    ("Alt+3", "#/office", "#scene"),
    ("Alt+4", "#/tasks", "#page h1:has-text('Tasks')"),
    ("Alt+5", "#/deliverables", "#page h1:has-text('Deliverables')"),
    ("Alt+6", "#/team", "#page h1:has-text('Team')"),
    ("Alt+7", "#/routines", "#page h1:has-text('Routines')"),
    ("Alt+8", "#/ais/quotas", "#page h1:has-text('AIs')"),
    ("Alt+9", "#/connectors", "#page h1:has-text('Connectors')"),
    ("Control+Comma", "#/settings", "#page h1:has-text('Settings')"),
    ("F1", "#/help", "#page h1:has-text('Help')"),
]


async def launch(p):
    args = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]
    try:
        return await p.chromium.launch(args=args)
    except Exception:
        chrome = os.environ.get("KEITA_CHROME") or shutil.which("google-chrome") or shutil.which("chromium")
        if not chrome:
            raise
        return await p.chromium.launch(executable_path=chrome, args=args)


async def open_app(browser, port, errors):
    pg = await browser.new_page(viewport={"width": 1280, "height": 800})
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" and not any(s in m.text for s in IGNORED_CONSOLE) else None)
    await pg.add_init_script("localStorage.setItem('keita.tour.done', '1')")
    await pg.goto(f"http://localhost:{port}/")
    await pg.wait_for_timeout(2500)
    return pg


async def first_run(c: Checks, browser):
    with server(onboarded=False) as (api, _):
        errors: list[str] = []
        pg = await open_app(browser, api.port, errors)
        c.check("First run opens full screen on a new company (W07a)", await pg.is_visible("#setup h1:has-text('Name your company')"))
        await pg.fill("#setup [name=companyName]", "Regression Inc")
        await pg.click("#setup [data-next]")
        await pg.wait_for_timeout(800)
        c.check("Continue goes to Connect an AI (W07)", await pg.is_visible("#setup h1:has-text('Give your agents an AI')"))
        await pg.click("#setup [data-next]")
        await pg.wait_for_timeout(400)
        c.check("Skip for now goes to the team template (W08)", await pg.is_visible("#setup button:has-text('Build my office')"))
        await pg.screenshot(path=str(SCREENS / "first-run.png"))
        await pg.click("#setup button:has-text('Build my office')")
        await pg.wait_for_timeout(2500)
        st = api.get("/state")[1]
        c.check("Build my office saves the company and closes the first run", not await pg.is_visible("#setup") and st["settings"]["companyName"] == "Regression Inc")
        c.check("No script errors during the first run", not errors, "; ".join(errors[:3]))
        await pg.close()


async def app(c: Checks, browser):
    with server() as (api, _):
        st = api.get("/state")[1]
        worker = next(a for a in st["agents"] if a.get("rank") == "agente")
        _, task = api.post("/tasks", {"title": "UI regression task", "description": "One line.", "agentId": worker["id"]})
        await asyncio.sleep(3)
        errors: list[str] = []
        pg = await open_app(browser, api.port, errors)

        c.check("The 2D view stays hidden until it has a screen (decision of 22/12)", not await pg.is_visible("[data-view='2d']"))
        for key, address, shows in PAGES:
            await pg.keyboard.press("Escape")
            await pg.keyboard.press(key)
            await pg.wait_for_timeout(900)
            got = await pg.evaluate("location.hash")
            visible = await pg.is_visible(shows)
            c.check(f"{key} opens {address}", got == address and visible, f"address {got}, visible {visible}")
            await pg.screenshot(path=str(SCREENS / f"{address.strip('#/').replace('/', '-') or 'office'}.png"))

        # layers and Esc (15.1)
        await pg.keyboard.press("Alt+4")
        await pg.wait_for_timeout(600)
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(500)
        c.check("Esc on a page goes back to the office", await pg.evaluate("location.hash") == "#/office")

        await pg.evaluate(f"location.hash = '#/tasks/{task['id']}'")
        await pg.wait_for_timeout(1500)
        c.check("A task opens as a panel at /tasks/:id (W05)", await pg.is_visible("#task-panel:not(.hidden)"))
        order = await pg.evaluate("""() => { const p = document.querySelector('#task-panel'); const i = (s) => [...p.querySelectorAll('*')].indexOf(p.querySelector(s));
            return [i('.state-pill'), i('.stepper'), i('.story')]; }""")
        c.check("The task panel keeps one order: state, stages, timeline (15.4)", all(x >= 0 for x in order) and order == sorted(order), str(order))
        await pg.screenshot(path=str(SCREENS / "task-panel.png"))
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(400)
        c.check("Esc closes the panel and the address goes back", not await pg.is_visible("#task-panel:not(.hidden)") and not (await pg.evaluate("location.hash")).startswith("#/tasks/"))

        # W40: the same confirmation for anything that deletes
        await pg.keyboard.press("Alt+4")
        await pg.wait_for_timeout(800)
        over = await pg.evaluate("""() => { const chip = document.querySelector('#page .ktable-row .ai-chip'), name = chip.querySelector('.ai-name'), old = name.textContent;
            name.textContent = 'A very long AI name that does not fit'; const out = chip.getBoundingClientRect().right - chip.parentElement.getBoundingClientRect().right; name.textContent = old; return out; }""")
        c.check("A long AI name stays inside its column", over <= 1, f"{over:.0f}px over the next column")
        await pg.click(f"[data-delete='{task['id']}']")
        await pg.wait_for_timeout(300)
        title = await pg.text_content("#confirm-title") if await pg.is_visible("#confirm-root .modal") else ""
        focus = await pg.evaluate("document.activeElement?.textContent?.trim()")
        c.check("Delete asks first with W40, the safe button has the focus", title == "Delete this task?" and focus == "Keep task", f"{title!r} / focus {focus!r}")
        await pg.screenshot(path=str(SCREENS / "confirm.png"))
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(300)
        still = any(t["id"] == task["id"] for t in api.get("/state")[1]["tasks"])
        c.check("Esc on the confirmation keeps the task (and the page under it)", still and not await pg.is_visible("#confirm-root .modal") and await pg.is_visible("#page h1:has-text('Tasks')"))

        # typed text is never thrown away (15.1)
        await pg.keyboard.press("Alt+6")
        await pg.wait_for_timeout(800)
        await pg.click("[data-edit-dept]")
        await pg.wait_for_timeout(400)
        await pg.fill("#modal-root [name=description]", "Changed by the regression test")
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(300)
        asked = await pg.is_visible("#confirm-root .modal:has-text('Discard what you typed?')")
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(300)
        c.check("Esc on a window with typed text asks before discarding", asked and await pg.is_visible("#modal-root .modal"))
        await pg.click("#modal-root [data-close]")
        await pg.wait_for_timeout(300)
        if await pg.is_visible("#confirm-root .modal"):
            await pg.click("#confirm-root [data-ok]")
            await pg.wait_for_timeout(300)

        # New task keeps its draft, so it closes without asking
        await pg.keyboard.press("Control+n")
        await pg.wait_for_timeout(500)
        c.check("Ctrl+N opens New task (W04)", await pg.is_visible("#modal-root h2:has-text('New task')"))
        text = await pg.inner_text("#modal-root .modal")
        leftovers = [w for w in ("Cancelar", "Atribuir", "Salvar", "Tarefa", "Carregando") if w in text]
        c.check("Interface text is in English", not leftovers, ", ".join(leftovers))
        await pg.screenshot(path=str(SCREENS / "new-task.png"))
        await pg.fill("#nt-text", "A draft")
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(300)
        c.check("New task closes on Esc and keeps the draft", not await pg.is_visible("#modal-root .modal") and not await pg.is_visible("#confirm-root .modal"))

        # search (W30)
        await pg.keyboard.press("Control+k")
        await pg.wait_for_timeout(400)
        await pg.fill("#palette-q", "zzqx nothing like this")
        await pg.wait_for_timeout(300)
        c.check("Search with no results offers to create a task with the text", await pg.is_visible("#palette-list :text('Create a task with')"))
        await pg.keyboard.press("Escape")

        # popovers (W31): one at a time, Esc closes
        await pg.keyboard.press("Alt+3")
        await pg.wait_for_timeout(500)
        await pg.click("#meters")
        await pg.wait_for_timeout(300)
        c.check("The AI meter opens its own popover", await pg.is_visible(".popover[aria-label='AIs and quotas']"))
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(200)
        c.check("Esc closes the popover first", not await pg.is_visible(".popover"))
        await pg.click("#bell")
        await pg.wait_for_timeout(300)
        clash = await pg.evaluate("""() => [...document.querySelectorAll('#bell-list .bell-item')].filter((r) => { const p = [...r.children].map((x) => x.getBoundingClientRect());
            return p.some((a, i) => p.some((b, j) => j > i && a.width && b.width && a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)); }).length""")
        rows = await pg.locator("#bell-list .bell-item").count()
        c.check("Notifications list what needs the owner, with nothing overlapping (W31)", rows > 0 and clash == 0, f"{rows} rows, {clash} overlapping")
        await pg.screenshot(path=str(SCREENS / "notifications.png"))
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(200)
        await pg.click("#place-btn")
        await pg.wait_for_timeout(300)
        c.check("The place name opens the place menu (W34b)", await pg.is_visible(".popover[aria-label='Choose a place']"))
        await pg.screenshot(path=str(SCREENS / "place-menu.png"))
        await pg.keyboard.press("Escape")

        # office layout (W41) and brand icons
        await pg.evaluate("location.hash = '#/office'")
        await pg.wait_for_timeout(800)
        spots = await pg.evaluate("""() => { const b = document.querySelector('#scene').getBoundingClientRect(), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
            const at = (s) => { const e = document.querySelector(s), r = e?.getBoundingClientRect(); return r?.width ? (r.y + r.height / 2 < cy ? 'top' : 'bottom') + ' ' + (r.x + r.width / 2 < cx ? 'left' : 'right') : 'missing'; };
            return ['.scene-tools', '.scene-expand', '.scene-actions', '.scene-zoom'].map(at); }""")
        c.check("Office tools sit where the design puts them (W41)", spots == ["top left", "top right", "bottom left", "bottom right"], str(spots))
        c.check("The floor buttons are gone from the bottom bar", not await pg.is_visible("#floors"))
        await pg.screenshot(path=str(SCREENS / "office-campus.png"))
        labels = await pg.evaluate("[...document.querySelectorAll('.labels-layer > div')].filter((e) => e.offsetWidth).map((e) => e.textContent).join(' ')")
        c.check("Labels in 3D have no emoji (W41)", not any(ord(x) > 0x2600 for x in labels), labels[:120])
        box = await pg.evaluate("(() => { const r = document.querySelector('.topbar .search').getBoundingClientRect(); return [r.left, r.width]; })()")
        c.check("The search sits in the center of the top bar (W01)", abs(box[0] - 424) <= 4 and abs(box[1] - 396) <= 2, str(box))
        await pg.click("#place-btn")
        await pg.click(".popover .lvl1")
        await pg.wait_for_timeout(2500)
        c.check("An open building lists its floors (W42)", await pg.locator("#floor-queue [data-floor]").count() > 0)
        c.check("With a building open, the actions sit beside the view selector (W42)", await pg.is_visible(".scene-tools .scene-actions"))
        await pg.screenshot(path=str(SCREENS / "office-building.png"))
        await pg.click("#floor-queue [data-floor] >> nth=1")
        await pg.wait_for_timeout(2500)
        c.check("An open floor shows the path back: Campus, building, floor (W34)", await pg.locator("#floor-queue .fq-crumbs [data-go]").count() == 2)
        await pg.screenshot(path=str(SCREENS / "office-floor.png"))
        await pg.evaluate("location.hash = '#/office/board'")
        await pg.wait_for_timeout(1000)
        c.check("The board shows a card per department and New department (W33)", await pg.locator(".painel-dep").count() > 1 and await pg.locator(".painel-new").count() == 1)
        await pg.screenshot(path=str(SCREENS / "office-board.png"))
        await pg.evaluate("location.hash = '#/office'")
        await pg.wait_for_timeout(1500)
        before = await pg.text_content("[data-zoom-level]")
        await pg.click("[data-zoom='in']")
        await pg.wait_for_timeout(400)
        after = await pg.text_content("[data-zoom-level]")
        c.check("Zoom in changes the zoom level", before != after, f"{before} -> {after}")
        await pg.evaluate("location.hash = '#/connectors'")
        await pg.wait_for_timeout(1200)
        c.check("Connectors show their brand icon", await pg.locator("#page svg.brand-mark").count() >= 4, str(await pg.locator("#page svg.brand-mark").count()))

        # the address is kept for the next opening
        await pg.keyboard.press("Alt+7")
        await pg.wait_for_timeout(600)
        c.check("The last place is saved to reopen there", await pg.evaluate("localStorage.getItem('keita.route.last')") == "/routines")

        c.check("No script errors in the whole run", not errors, "; ".join(errors[:3]))
        await pg.close()


async def main() -> bool:
    SCREENS.mkdir(parents=True, exist_ok=True)
    c = Checks("ui")
    safe_print_header("Interface rules (browser)")
    async with async_playwright() as p:
        browser = await launch(p)
        try:
            await first_run(c, browser)
            await app(c, browser)
        finally:
            await browser.close()
    print(f"  Screenshots: {SCREENS}")
    return c.save("ui")


if __name__ == "__main__":
    sys.exit(0 if asyncio.run(main()) else 1)
