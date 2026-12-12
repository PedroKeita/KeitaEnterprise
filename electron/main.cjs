// Keita Enterprise como aplicativo do PC (Electron).
// O servidor continua rodando em segundo plano (os funcionários trabalham mesmo com a janela fechada);
// este app só abre a janela, o ícone na bandeja e liga o servidor se ele estiver parado.
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ICON = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');

function readPort() {
  try {
    const m = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^PORT=(\d+)/m);
    if (m) return Number(m[1]);
  } catch {}
  return 5173;
}
const PORT = readPort();
const URL = `http://localhost:${PORT}`;

function isServerUp() {
  return new Promise((ok) => {
    const req = http.get(`http://127.0.0.1:${PORT}/api/state`, (res) => { res.resume(); ok(res.statusCode === 200); });
    req.on('error', () => ok(false));
    req.setTimeout(1500, () => { req.destroy(); ok(false); });
  });
}

function startServer() {
  const vbs = path.join(ROOT, 'scripts', 'start-hidden.vbs');
  if (process.platform === 'win32' && fs.existsSync(vbs)) {
    spawn('wscript.exe', [vbs, '/semnavegador'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['start'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true, shell: true }).unref();
  }
}

async function waitForServer(ms = 60000) {
  const onEnd = Date.now() + ms;
  while (Date.now() < onEnd) {
    if (await isServerUp()) return true;
    await new Promise((r) => setTimeout(r, 700));
  }
  return false;
}

const LOADING_HTML = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#dbeafe;font-family:Segoe UI,system-ui,sans-serif;color:#1e293b">
<div style="text-align:center"><div style="font-size:64px">🏢</div><h2 style="margin:8px 0">Keita Enterprise</h2><p id="m" style="color:#475569">Ligando o escritório…</p></div></body></html>`)}`;

let win = null, tray = null, saindo = false;
const hideOnClose = true; // o X esconde na bandeja; para sair use o menu da bandeja

function createWindow(hidden) {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Keita Enterprise', icon: ICON, backgroundColor: '#dbeafe', show: !hidden,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.removeMenu();
  win.maximize();
  if (hidden) win.hide();
  win.loadURL(LOADING_HTML);
  // links externos abrem no navegador padrão
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(URL) && !url.startsWith('data:')) { e.preventDefault(); shell.openExternal(url); } });
  // F5 recarrega, F11 tela cheia, Ctrl+Shift+I ferramentas
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F5') win.webContents.reload();
    else if (i.key === 'F11') win.setFullScreen(!win.isFullScreen());
    else if (i.control && i.shift && i.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
  // se a página cair (servidor reiniciando), tenta de novo
  win.webContents.on('did-fail-load', (_e, code, _d, url) => {
    if (code === -3 || !url.startsWith(URL)) return;
    setTimeout(async () => { await waitForServer(); win?.loadURL(URL); }, 1500);
  });
  win.on('close', (e) => {
    if (saindo || !hideOnClose) return;
    e.preventDefault();
    win.hide();
    if (!app.avisouBandeja && Notification.isSupported()) {
      app.avisouBandeja = true;
      new Notification({ title: 'Keita Enterprise continua trabalhando', body: 'O app ficou na bandeja, perto do relógio. Clique no ícone para abrir.', icon: ICON }).show();
    }
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function restartServer() {
  const req = http.request(`http://127.0.0.1:${PORT}/api/admin/reiniciar`, { method: 'POST' }, (res) => res.resume());
  req.on('error', () => {});
  req.end();
  setTimeout(async () => { await waitForServer(); win?.loadURL(URL); }, 2500);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Keita Enterprise');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o escritório', click: showWindow },
    { label: 'Abrir no navegador', click: () => shell.openExternal(URL) },
    { type: 'separator' },
    { label: 'Reiniciar o servidor', click: restartServer },
    { label: 'Pasta do projeto', click: () => shell.openPath(ROOT) },
    { type: 'separator' },
    { label: 'Fechar o app (servidor continua)', click: () => { saindo = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.setAppUserModelId('com.keita.escritorioia');
  app.whenReady().then(async () => {
    const hidden = process.argv.includes('--bandeja');
    createWindow(hidden);
    createTray();
    if (!(await isServerUp())) startServer();
    if (await waitForServer()) win.loadURL(URL);
    else win.webContents.executeJavaScript(`document.getElementById('m').textContent='Não consegui ligar o servidor. Veja logs\\\\servidor.log na pasta do projeto.'`);
    // vigia: se o servidor cair (ex.: reinício que falhou), liga de novo sozinho
    let failures = 0;
    setInterval(async () => {
      if (await isServerUp()) { failures = 0; return; }
      if (++failures < 2) return;
      failures = -3; // dá tempo para ele subir antes de tentar outra vez
      startServer();
      if (await waitForServer()) win?.loadURL(URL);
    }, 15000);
  });
  app.on('before-quit', () => { saindo = true; });
  app.on('window-all-closed', () => {});
}
