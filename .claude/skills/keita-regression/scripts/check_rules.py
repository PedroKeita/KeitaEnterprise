"""Business rules of Keita checked through the real server API (safe mode, temporary data).

Each check names the rule it protects. Run alone with `python check_rules.py`, or through run_all.py."""
from __future__ import annotations

import json
import sys
import time
import urllib.request

from common import Checks, server, safe_print_header


def wait_for(fn, timeout=20.0, step=0.3):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


def main() -> bool:
    c = Checks("rules")
    safe_print_header("Business rules (API)")
    with server() as (api, data):
        # ---------- security ----------
        req = urllib.request.Request(f"http://127.0.0.1:{api.port}/api/state", headers={"Host": "evil.example.com"})
        try:
            urllib.request.urlopen(req, timeout=10)
            c.check("Only localhost can reach the API", False, "a foreign Host was accepted")
        except urllib.error.HTTPError as e:
            c.check("Only localhost can reach the API", e.code == 403, f"status {e.code}")
        code, _ = api.call("POST", "/tasks", {"title": "x"}, headers={"X-Keita": ""})
        c.check("Changes need the X-Keita header (no cross-site requests)", code == 403, f"status {code}")
        code, body = api.get("/entregas/arquivo?path=../../empresa.json")
        c.check("Deliverables cannot be read outside their folder", code >= 400, f"status {code}")
        code, _ = api.call("PUT", "/settings/logo", raw=b"<svg onload=alert(1)>", content_type="image/png")
        c.check("The logo only takes a real PNG (no SVG script)", code >= 400, f"status {code}")

        code, st = api.get("/state")
        c.check("GET /state answers", code == 200)
        tasks_have_private = any(k in t for t in st.get("tasks", []) for k in ("log", "result", "checkpoint"))
        c.check("publicState never sends task log, result or checkpoint", not tasks_have_private)
        agents = st["agents"]
        c.check("A new company has employees and departments", len(agents) > 0 and len(st["departments"]) > 0)
        worker = next(a for a in agents if a.get("rank") == "agente")

        # ---------- tasks ----------
        code, t = api.post("/tasks", {"title": "Regression task", "description": "Write one line.", "agentId": worker["id"]})
        c.check("A task can be created", code == 200 and t.get("id"), str(t)[:120])
        done = wait_for(lambda: next((x for x in api.get("/state")[1]["tasks"] if x["id"] == t["id"] and x["status"] == "concluida"), None))
        c.check("In safe mode a task finishes and waits for review", bool(done) and done.get("revisao") == "pendente", str(done)[:160])
        code, _ = api.post("/tasks", {"title": "  "})
        c.check("A task needs a title", code >= 400)
        code, _ = api.post("/tasks", {"title": "x", "agentId": "nobody"})
        c.check("A task needs an existing employee", code >= 400)
        code, _ = api.post(f"/tasks/{t['id']}/esperar", {"ate": int(time.time() * 1000) - 1000})
        c.check("Wait until rejects a time in the past", code >= 400)
        code, _ = api.post(f"/tasks/{t['id']}/cancelar")
        c.check("A finished task cannot be canceled", code >= 400)
        code, full = api.get(f"/tasks/{t['id']}")
        c.check("The task detail has the timeline", code == 200 and isinstance(full.get("log"), list) and len(full["log"]) > 0)
        code, _ = api.post(f"/tasks/{t['id']}/aprovar")
        c.check("A deliverable ready for review can be approved", code == 200)
        st = api.get("/state")[1]
        c.check("Approving takes it out of review", next(x for x in st["tasks"] if x["id"] == t["id"]).get("revisao") == "aprovada")

        # ---------- routines (W26, W39) ----------
        code, routines = api.get("/rotinas")
        ready = [r["chave"] for r in routines if r.get("pronta")]
        c.check("Ready-made routines follow the design: AI radar, Backup, Week planning", ready == ["radar", "backup", "semana"], str(ready))
        c.check("Keita's internal reviews (UX, QA, campus) are not listed", not any(r["chave"] in ("ux", "qa", "arquiteto") for r in routines))
        code, r = api.post("/rotinas", {"texto": "Write the release notes.", "agentId": worker["id"], "agenda": {"repete": "semana", "dia": 5, "hora": "17:00"}})
        key = r.get("chave") if isinstance(r, dict) else None
        mine = next((x for x in api.get("/rotinas")[1] if x["chave"] == key), None)
        c.check("The owner creates a routine with a schedule", bool(mine) and mine["agendaTexto"] == "Fridays, 17:00", str(mine)[:160])
        code, _ = api.post("/rotinas", {"texto": "x", "agentId": "nobody"})
        c.check("A routine needs an existing employee", code >= 400)
        code, _ = api.delete("/rotinas/radar")
        c.check("Ready-made routines can be turned off, not deleted", code >= 400)
        api.put("/rotinas/radar", {"ligada": False})
        radar = next(x for x in api.get("/rotinas")[1] if x["chave"] == "radar")
        c.check("Turning a routine off removes its next run", radar["ligada"] is False and radar["proxima"] is None)
        code, res = api.post("/rotinas/backup")
        backups = list((data / "backups").glob("*")) if (data / "backups").exists() else []
        c.check("Backup runs with no AI and keeps a copy", res.get("ok") is True and len(backups) == 1, str(res))
        if key:
            api.delete(f"/rotinas/{key}")

        # ---------- memory (W17b) ----------
        text = "- 2026-12-21 The database uses PostgreSQL 16 · from: Migrate\n"
        api.put(f"/agents/{worker['id']}/memoria", {"text": text})
        c.check("An employee's memory is saved as written", api.get(f"/agents/{worker['id']}/memoria")[1].get("text") == text)

        # ---------- settings and files (W27) ----------
        code, _ = api.patch("/settings", {"destinoEntregas": "relative/folder"})
        c.check("The deliverables folder must be a full path", code >= 400)
        code, folder = api.get("/entregas/pasta")
        c.check("Settings can tell where approved deliverables go", code == 200 and "pasta" in folder)
        code, _ = api.patch("/settings", {"companyName": "Regression Inc"})
        c.check("Settings save at once", code == 200 and api.get("/state")[1]["settings"]["companyName"] == "Regression Inc")

        # ---------- AIs (W21c) ----------
        code, conns = api.get("/conexoes")
        ids = [a["id"] for a in conns.get("apis", [])]
        c.check("The API list includes Anthropic, Cohere, Azure OpenAI and a custom API", all(i in ids for i in ("anthropic", "cohere", "azure", "custom")), str(ids))
        code, body = api.post("/conexoes/api/azure/testar", {"chave": "k" * 30, "endereco": "http://evil.example.com"})
        c.check("Azure and custom APIs need an https address before any call", code >= 400 and "address" in json.dumps(body).lower(), str(body)[:120])

        # ---------- connectors (W22, W23) ----------
        code, cx = api.get("/connectors")
        presets = {p["id"]: p for p in cx.get("presets", [])}
        c.check("Connector presets: LousIA, Obsidian, Notion, Figma, GitHub, Google Drive", all(p in presets for p in ("lousia", "obsidian", "notion", "figma", "github", "gdrive")), str(list(presets)))
        c.check("Notion and Figma sign in with OAuth (no token)", presets.get("notion", {}).get("auth") == "oauth" and presets.get("figma", {}).get("auth") == "oauth")
        c.check("Connector secrets never reach the screen", "Bearer " not in json.dumps(cx.get("connectors", [])) or "••••" in json.dumps(cx))

        # ---------- skills (inside Team) ----------
        code, skills = api.get("/skills")
        c.check("Skills are listed for the Team page (empty in safe mode: they are seeded with the routines)", code == 200 and isinstance(skills, list))

        # ---------- departments and people (W18, W14, W40) ----------
        code, d = api.post("/departments", {"name": "Regression dept", "color": "#3b82f6"})
        c.check("A department can be created", code == 200 and d.get("id"))
        code, a = api.post("/agents", {"name": "Reggie", "role": "Tester", "departmentId": d["id"], "rank": "agente"})
        c.check("Someone can be hired into it", code == 200 and a.get("id"))
        code, _ = api.delete(f"/agents/{a['id']}")
        c.check("Someone can be removed from the team (Undo of Hire)", code == 200)
        api.delete(f"/departments/{d['id']}")
    return c.save("rules")


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
