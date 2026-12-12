"""Reinicia o servidor do Keita Enterprise e espera ele responder.

Uso:
  python scripts/reiniciar.py            # para, gera o build da tela, sobe e confere
  python scripts/reiniciar.py --sem-build
  python scripts/reiniciar.py --parar    # só para

Sai com código 0 se o servidor respondeu; senão mostra o fim de logs/servidor.log e sai com 1.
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


def porta() -> int:
    env = os.path.join(RAIZ, ".env")
    if os.path.exists(env):
        with open(env, encoding="utf-8", errors="ignore") as f:
            for linha in f:
                m = re.match(r"\s*PORT\s*=\s*(\d+)", linha)
                if m:
                    return int(m.group(1))
    return 5173


def pids_na_porta(p: int) -> set[int]:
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


def parar(p: int) -> None:
    pids = pids_na_porta(p)
    for pid in pids:
        cmd = ["taskkill", "/PID", str(pid), "/T", "/F"] if WIN else ["kill", "-9", str(pid)]
        subprocess.run(cmd, capture_output=True)
    for _ in range(20):  # espera a porta liberar
        if not pids_na_porta(p):
            break
        time.sleep(0.25)
    print(f"parado ({len(pids)} processo(s))" if pids else "nada rodando na porta")


def build() -> None:
    print("gerando o build da tela…")
    r = subprocess.run("npx vite build", cwd=RAIZ, shell=True, capture_output=True, text=True, errors="ignore")
    if r.returncode != 0:
        print(r.stdout[-2000:], r.stderr[-2000:])
        sys.exit("build falhou; servidor não foi iniciado")


def subir() -> None:
    global LOG
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    try:
        log = open(LOG, "w", encoding="utf-8")
    except PermissionError:  # um processo antigo (npm/cmd) ainda segura o arquivo: usa outro
        LOG = os.path.join(RAIZ, "logs", f"servidor-{int(time.time())}.log")
        log = open(LOG, "w", encoding="utf-8")
    opcoes = {"cwd": RAIZ, "stdout": log, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL}
    if WIN:
        # sem janela e fora deste processo: o servidor continua depois que o script termina
        opcoes["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        opcoes["start_new_session"] = True
    subprocess.Popen("npm start", shell=True, **opcoes)


def esperar(p: int) -> bool:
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
    p = porta()
    parar(p)
    if "--parar" in sys.argv:
        return
    if "--sem-build" not in sys.argv:
        build()
    subir()
    t0 = time.time()
    if esperar(p):
        print(f"servidor no ar em http://localhost:{p} ({time.time() - t0:.0f} s) · log: {os.path.relpath(LOG, RAIZ)}")
        return
    print(f"o servidor não respondeu em {ESPERA_MAX_S} s. Fim do log:")
    if os.path.exists(LOG):
        with open(LOG, encoding="utf-8", errors="ignore") as f:
            print("".join(f.readlines()[-30:]))
    sys.exit(1)


if __name__ == "__main__":
    main()
