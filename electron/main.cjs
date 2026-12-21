// Keita Enterprise como aplicativo do PC (Electron).
// O servidor continua rodando em segundo plano (os funcionários trabalham mesmo com a janela fechada);
// este app só abre a janela, o ícone na bandeja e liga o servidor se ele estiver parado.
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, Notification, utilityProcess } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
// Instalado: o servidor vem junto (resources/server) e roda dentro do próprio Electron, sem Node instalado.
// Os dados de cada pessoa ficam em %APPDATA%\Keita Enterprise, separados do programa.
// KEITA_FORCE_PACKAGED/KEITA_RESOURCES servem para testar esse modo sem gerar o instalador.
if (process.env.KEITA_USER_DATA) app.setPath('userData', process.env.KEITA_USER_DATA); // testes: perfil separado
const PACKAGED = app.isPackaged || process.env.KEITA_FORCE_PACKAGED === '1';
const RESOURCES = process.env.KEITA_RESOURCES || process.resourcesPath;
const DATA_DIR = PACKAGED ? (process.env.KEITA_DATA_DIR || app.getPath('userData')) : path.join(ROOT, 'data');
const ENV_FILE = PACKAGED ? path.join(DATA_DIR, '.env') : path.join(ROOT, '.env');
const LOG_DIR = PACKAGED ? path.join(DATA_DIR, 'logs') : path.join(ROOT, 'logs');
const ICON = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');

function readPort() {
  try {
    const m = fs.readFileSync(ENV_FILE, 'utf8').match(/^PORT=(\d+)/m);
    if (m) return Number(m[1]);
  } catch {}
  return PACKAGED ? 5179 : 5173; // porta diferente para não brigar com quem roda pelo código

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

// Atualização automática pelas Releases do GitHub: baixa em segundo plano e pergunta se reinicia agora.
function checkUpdates() {
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => console.error('[atualização]', e?.message ?? e));
  autoUpdater.on('update-downloaded', async (info) => {
    const { dialog } = require('electron');
    const r = await dialog.showMessageBox({
      type: 'info', buttons: ['Reiniciar agora', 'Depois'], defaultId: 0, cancelId: 1,
      title: 'Atualização pronta', message: `A versão ${info.version} foi baixada.`,
      detail: 'Reinicie para usar a versão nova. Se escolher "Depois", ela é instalada quando você sair do app.',
    });
    if (r.response === 0) { saindo = true; autoUpdater.quitAndInstall(); }
  });
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 3600 * 1000);
}

let serverProc = null;
function startPackagedServer() {
  if (serverProc) return;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const log = fs.createWriteStream(path.join(LOG_DIR, 'servidor.log'), { flags: 'a' });
  serverProc = utilityProcess.fork(path.join(RESOURCES, 'server', 'server.mjs'), ['--prod'], {
    stdio: 'pipe', serviceName: 'Keita Enterprise (servidor)',
    env: { ...process.env, KEITA_DATA_DIR: DATA_DIR, KEITA_APP_DIR: RESOURCES, KEITA_VERSION: app.getVersion(), PORT: String(PORT) },
  });
  serverProc.stdout?.pipe(log);
  serverProc.stderr?.pipe(log);
  serverProc.on('exit', (code) => {
    serverProc = null;
    log.write(`\n[servidor saiu com código ${code}]\n`);
    // saiu sem o app estar fechando (reinício pedido ou queda): sobe de novo
    if (!saindo) setTimeout(() => { startPackagedServer(); waitForServer().then((ok) => ok && win?.loadURL(URL)); }, 1000);
  });
}

function startServer() {
  if (PACKAGED) return startPackagedServer();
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
  // o título da página é o nome da empresa: a bandeja acompanha
  win.on('page-title-updated', (_e, title) => tray?.setToolTip(title));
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

/** Modification time of the newest .ts file in server/ (development). */
function newestServerFile(dir = path.join(ROOT, 'server')) {
  let newest = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) newest = Math.max(newest, newestServerFile(p));
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) newest = Math.max(newest, fs.statSync(p).mtimeMs);
  }
  return newest;
}

/** When the running server started (null when it is too old to report it). */
function serverStartedAt() {
  return new Promise((ok) => {
    const req = http.get(`http://127.0.0.1:${PORT}/api/versao`, { headers: { 'X-Keita': '1' } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => { try { ok(Number(JSON.parse(body).iniciadoEm) || null); } catch { ok(null); } });
    });
    req.on('error', () => ok(null));
    req.setTimeout(1500, () => { req.destroy(); ok(null); });
  });
}

/** Development: the server outlives the app window; if the code changed after it started, restart it. */
async function restartIfStale() {
  if (PACKAGED) return false;
  const startedAt = await serverStartedAt();
  let newest = 0;
  try { newest = newestServerFile(); } catch (e) { console.error('[server] could not read server/:', e.message); return false; }
  if (startedAt && newest <= startedAt) return false;
  console.log(`[server] code is newer than the running server (${startedAt ? new Date(startedAt).toISOString() : 'old version'}): restarting`);
  restartServer();
  return true;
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
    { label: PACKAGED ? 'Pasta dos dados' : 'Pasta do projeto', click: () => shell.openPath(PACKAGED ? DATA_DIR : ROOT) },
    { type: 'separator' },
    { label: PACKAGED ? 'Sair' : 'Fechar o app (servidor continua)', click: () => { saindo = true; app.quit(); } },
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
    else if (await restartIfStale()) await new Promise((r) => setTimeout(r, 2500)); // restartServer reloads the window once the new one is up
    if (await waitForServer()) win.loadURL(URL);
    if (PACKAGED) checkUpdates();
    else win.webContents.executeJavaScript(`document.getElementById('m').textContent=${JSON.stringify(`Não consegui ligar o servidor. Veja o arquivo ${path.join(LOG_DIR, 'servidor.log')}`)}`);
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
  app.on('before-quit', () => { saindo = true; serverProc?.kill(); });
  app.on('window-all-closed', () => {});
}
