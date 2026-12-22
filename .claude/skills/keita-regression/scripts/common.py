"""Shared helpers for the Keita regression suite: project paths, commands, a temporary server and HTTP calls.

Everything runs against a throwaway data folder (never the real data/), in safe mode (no real AI is called)."""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]  # <repo>/.claude/skills/keita-regression/scripts
OUT = ROOT / "regression-report"
IS_WIN = os.name == "nt"


def tool(name: str) -> str:
    """Absolute path of npm / node / npx (npm.cmd on Windows)."""
    found = shutil.which(name + (".cmd" if IS_WIN and name in ("npm", "npx") else "")) or shutil.which(name)
    if not found:
        raise SystemExit(f"'{name}' was not found in PATH. Install Node.js 24 and try again.")
    return found


def run(cmd: list[str], timeout: int = 900, env: dict | None = None) -> tuple[int, str]:
    """Runs a command in the project folder and returns (exit code, combined output)."""
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       timeout=timeout, env={**os.environ, **(env or {})})
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Api:
    """Tiny client for the local server. The server only accepts localhost and, for changes, the X-Keita header."""

    def __init__(self, port: int):
        self.base = f"http://localhost:{port}/api"
        self.port = port

    def call(self, method: str, path: str, body=None, headers: dict | None = None, raw: bytes | None = None,
             content_type: str = "application/json"):
        h = {"X-Keita": "1", **(headers or {})}
        data = raw
        if body is not None:
            data = json.dumps(body).encode()
        if data is not None:
            h["Content-Type"] = content_type
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                text = r.read().decode("utf-8", "replace")
                return r.status, _json(text)
        except urllib.error.HTTPError as e:
            return e.code, _json(e.read().decode("utf-8", "replace"))

    def get(self, path, **kw):
        return self.call("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.call("POST", path, body if body is not None else {}, **kw)

    def put(self, path, body=None, **kw):
        return self.call("PUT", path, body if body is not None else {}, **kw)

    def patch(self, path, body=None, **kw):
        return self.call("PATCH", path, body if body is not None else {}, **kw)

    def delete(self, path, **kw):
        return self.call("DELETE", path, **kw)


def _json(text: str):
    try:
        return json.loads(text)
    except ValueError:
        return text


@contextmanager
def server(onboarded: bool = True, data_dir: Path | None = None):
    """Starts `node server/index.ts --prod` on a free port with a temporary data folder, in safe mode.
    Yields (Api, data_dir). The interface must be built first (npm run build)."""
    if not (ROOT / "dist" / "index.html").exists():
        raise SystemExit("dist/ is missing: run `npm run build` first (run_all.py does it).")
    tmp = data_dir or Path(tempfile.mkdtemp(prefix="keita-regression-"))
    port = free_port()
    env = {**os.environ, "KEITA_SAFE_MODE": "1", "KEITA_DATA_DIR": str(tmp), "KEITA_APP_DIR": str(ROOT),
           "PORT": str(port), "ROTINAS_AUTO": "0", "OLLAMA_URL": "http://127.0.0.1:9"}
    log = open(tmp / "server.log", "w", encoding="utf-8")
    proc = subprocess.Popen([tool("node"), "server/index.ts", "--prod"], cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    api = Api(port)
    try:
        for _ in range(120):
            if proc.poll() is not None:
                raise SystemExit(f"The server stopped while starting. See {tmp / 'server.log'}")
            try:
                code, _ = api.get("/state")
                if code == 200:
                    break
            except OSError:
                pass
            time.sleep(0.5)
        else:
            raise SystemExit("The server did not answer in 60 s.")
        if onboarded:
            api.post("/onboarding", {"skip": True})
        yield api, tmp
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()


class Checks:
    """Collects pass/fail results with a short reason; printed as a table and saved as JSON for the report."""

    def __init__(self, area: str):
        self.area = area
        self.results: list[dict] = []

    def check(self, rule: str, ok: bool, detail: str = ""):
        self.results.append({"area": self.area, "rule": rule, "ok": bool(ok), "detail": detail})
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {rule}" + (f"  ({detail})" if detail and not ok else ""))
        return ok

    def save(self, name: str):
        OUT.mkdir(exist_ok=True)
        (OUT / f"{name}.json").write_text(json.dumps(self.results, indent=2, ensure_ascii=False), encoding="utf-8")
        return all(r["ok"] for r in self.results)


def safe_print_header(title: str):
    print(f"\n=== {title} ===")
    sys.stdout.flush()
