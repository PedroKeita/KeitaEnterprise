"""Keita regression suite: one command checks that everything still works.

  python .claude/skills/keita-regression/scripts/run_all.py            # everything
  python .claude/skills/keita-regression/scripts/run_all.py --quick    # no browser (static + API rules)
  python .claude/skills/keita-regression/scripts/run_all.py --only ui  # one stage: static, rules or ui

Stages
  1. preflight  Node, npm, Python, the project's packages and Playwright are there
  2. static     npm test (type check + every test in tests/), npm run build, the server bundle
  3. rules      the business rules through the real API (check_rules.py)
  4. ui         the interface rules in a headless browser, with screenshots (check_ui.py)

It never touches data/: each server runs with a temporary data folder, in safe mode (no real AI is called).
The result is regression-report/REPORT.md (plus one JSON per stage and the screenshots). Exit code 0 = all passed."""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import importlib.util
import json
import platform
import sys
import time

from common import OUT, ROOT, Checks, run, safe_print_header, tool


def preflight(c: Checks, need_browser: bool) -> bool:
    safe_print_header("Preflight")
    code, out = run([tool("node"), "--version"])
    major = int(out.strip().lstrip("v").split(".")[0]) if code == 0 else 0
    c.check("Node.js 22 or newer (24 recommended)", major >= 22, out.strip())
    c.check("npm is installed", bool(tool("npm")))
    c.check("Python 3.10 or newer", sys.version_info >= (3, 10), platform.python_version())
    c.check("The project's packages are installed (node_modules)", (ROOT / "node_modules").exists(), "run npm install")
    if need_browser:
        ok = importlib.util.find_spec("playwright") is not None
        c.check("Playwright for Python is installed", ok, "pip install playwright && python -m playwright install chromium")
    return all(r["ok"] for r in c.results)


def static(c: Checks) -> bool:
    safe_print_header("Static checks")
    t = time.time()
    code, out = run([tool("npm"), "test"], timeout=1200)
    summary = [l for l in out.splitlines() if l.startswith(("# pass", "# fail", "not ok"))]
    c.check("npm test: type check and every unit/e2e test pass", code == 0, " | ".join(summary[:6]) or out[-400:])
    (OUT / "npm-test.log").write_text(out, encoding="utf-8")
    code, out = run([tool("npm"), "run", "build"], timeout=900)
    c.check("The interface builds (npm run build)", code == 0, out[-400:])
    code, out = run([tool("node"), "scripts/build-server.mjs"], timeout=600)
    c.check("The server bundle builds (scripts/build-server.mjs)", code == 0, out[-400:])
    print(f"  ({time.time() - t:.0f} s)")
    return all(r["ok"] for r in c.results)


def report(stages: dict[str, list[dict]], started: float):
    rows, failed = [], []
    for name, results in stages.items():
        ok = sum(r["ok"] for r in results)
        rows.append(f"| {name} | {ok} / {len(results)} | {'pass' if ok == len(results) else 'FAIL'} |")
        failed += [r for r in results if not r["ok"]]
    shots = sorted((OUT / "screens").glob("*.png")) if (OUT / "screens").exists() else []
    lines = [
        "# Keita regression report", "",
        f"{dt.datetime.now():%Y-%m-%d %H:%M} · {platform.system()} · {time.time() - started:.0f} s", "",
        "| Stage | Passed | Result |", "| --- | --- | --- |", *rows, "",
    ]
    if failed:
        lines += ["## What failed", "", *[f"- **{r['area']}**: {r['rule']}" + (f" — {r['detail']}" if r['detail'] else "") for r in failed], ""]
    else:
        lines += ["Everything passed.", ""]
    if shots:
        lines += ["## Screens to look at", "", "Compare them with the Figma handoff (page 15) when the change touched the interface.", "",
                  *[f"- screens/{p.name}" for p in shots], ""]
    lines += ["Logs: npm-test.log, and server.log inside each temporary data folder printed above."]
    (OUT / "REPORT.md").write_text("\n".join(lines), encoding="utf-8")
    (OUT / "summary.json").write_text(json.dumps({k: v for k, v in stages.items()}, indent=2, ensure_ascii=False), encoding="utf-8")
    return not failed


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--quick", action="store_true", help="skip the browser stage")
    ap.add_argument("--only", choices=["static", "rules", "ui"], help="run one stage (after the preflight)")
    a = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    started = time.time()
    want = {a.only} if a.only else ({"static", "rules"} if a.quick else {"static", "rules", "ui"})
    stages: dict[str, list[dict]] = {}

    pre = Checks("preflight")
    if not preflight(pre, "ui" in want):
        stages["preflight"] = pre.results
        report(stages, started)
        print(f"\nPreflight failed: fix the items above. Report: {OUT / 'REPORT.md'}")
        sys.exit(2)
    stages["preflight"] = pre.results

    if "static" in want:
        s = Checks("static")
        static(s)
        stages["static"] = s.results
    elif not (ROOT / "dist" / "index.html").exists():
        run([tool("npm"), "run", "build"], timeout=900)

    if "rules" in want:
        import check_rules
        check_rules.main()
        stages["rules"] = json.loads((OUT / "rules.json").read_text(encoding="utf-8"))
    if "ui" in want:
        import check_ui
        asyncio.run(check_ui.main())
        stages["ui"] = json.loads((OUT / "ui.json").read_text(encoding="utf-8"))

    ok = report(stages, started)
    total = sum(len(v) for v in stages.values())
    passed = sum(r["ok"] for v in stages.values() for r in v)
    print(f"\n{'ALL PASSED' if ok else 'SOME CHECKS FAILED'}: {passed} / {total}. Report: {OUT / 'REPORT.md'}")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
