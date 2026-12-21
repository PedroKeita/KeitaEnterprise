"""Restarts the Keita Enterprise server and waits for it to respond.

Usage:
  python scripts/restart.py            # stop, build the UI, start and check
  python scripts/restart.py --no-build
  python scripts/restart.py --stop     # stop only

Exits with code 0 if the server responded; otherwise prints the tail of logs/servidor.log and exits with 1.
"""
import os
import re
import subprocess
import sys
import time
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG = os.path.join(RAIZ, "logs", "servidor.log")
ESPERA_MAX_S = 60
WIN = sys.platform == "win32"


def read_port() -> int:
    env = os.path.join(RAIZ, ".env")
    if os.path.exists(env):
        with open(env, encoding="utf-8", errors="ignore") as f:
            for linha in f:
                m = re.match(r"\s*PORT\s*=\s*(\d+)", linha)
                if m:
                    return int(m.group(1))
    return 5173


def pids_on_port(p: int) -> set[int]:
    if not WIN:
        r = subprocess.run(["lsof", "-ti", f"tcp:{p}", "-sTCP:LISTEN"], capture_output=True, text=True)
        return {int(x) for x in r.stdout.split()}
    r = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, errors="ignore")
    pids = set()
    for linha in r.stdout.splitlines():
        partes = linha.split()
        if len(partes) >= 5 and partes[1].endswith(f":{p}") and partes[3] == "LISTENING":
            pids.add(int(partes[4]))
    return pids - {0}


def stop(p: int) -> None:
    pids = pids_on_port(p)
    for pid in pids:
        cmd = ["taskkill", "/PID", str(pid), "/T", "/F"] if WIN else ["kill", "-9", str(pid)]
        subprocess.run(cmd, capture_output=True)
    for _ in range(20):  # wait for the port to be released
        if not pids_on_port(p):
            break
        time.sleep(0.25)
    print(f"stopped ({len(pids)} process(es))" if pids else "nothing running on the port")


def build() -> None:
    print("building the UI…")
    r = subprocess.run("npx vite build", cwd=RAIZ, shell=True, capture_output=True, text=True, errors="ignore")
    if r.returncode != 0:
        print(r.stdout[-2000:], r.stderr[-2000:])
        sys.exit("build failed; server was not started")


def start() -> None:
    global LOG
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    try:
        log = open(LOG, "w", encoding="utf-8")
    except PermissionError:  # an old process (npm/cmd) still holds the file: use another one
        LOG = os.path.join(RAIZ, "logs", f"servidor-{int(time.time())}.log")
        log = open(LOG, "w", encoding="utf-8")
    opcoes = {"cwd": RAIZ, "stdout": log, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL}
    if WIN:
        # no window and detached from this process: the server keeps running after the script ends
        opcoes["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        opcoes["start_new_session"] = True
    subprocess.Popen("npm start", shell=True, **opcoes)


def wait_until_up(p: int) -> bool:
    url = f"http://127.0.0.1:{p}/api/state"
    fim = time.time() + ESPERA_MAX_S
    while time.time() < fim:
        try:
            req = urllib.request.Request(url, headers={"Host": f"127.0.0.1:{p}"})
            with urllib.request.urlopen(req, timeout=2) as r:
                if r.status == 200 and "json" in r.headers.get("content-type", ""):
                    return True
        except OSError:
            pass
        time.sleep(1)
    return False


def main() -> None:
    p = read_port()
    stop(p)
    if "--stop" in sys.argv or "--parar" in sys.argv:
        return
    if not {"--no-build", "--sem-build"} & set(sys.argv):
        build()
    start()
    t0 = time.time()
    if wait_until_up(p):
        print(f"server up at http://localhost:{p} ({time.time() - t0:.0f} s) · log: {os.path.relpath(LOG, RAIZ)}")
        return
    print(f"the server did not respond within {ESPERA_MAX_S} s. End of log:")
    if os.path.exists(LOG):
        with open(LOG, encoding="utf-8", errors="ignore") as f:
            print("".join(f.readlines()[-30:]))
    sys.exit(1)


if __name__ == "__main__":
    main()
