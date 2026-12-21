// Keita Enterprise as a desktop app (Electron).
// The server keeps running in the background (employees keep working even with the window closed);
// this app only opens the window and the tray icon, and starts the server if it is stopped.
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, Notification, utilityProcess } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
// Installed: the server ships with the app (resources/server) and runs inside Electron itself, no Node install needed.
// Each person's data lives in %APPDATA%\Keita Enterprise, separate from the program.
// KEITA_FORCE_PACKAGED/KEITA_RESOURCES let you test this mode without building the installer.
if (process.env.KEITA_USER_DATA) app.setPath('userData', process.env.KEITA_USER_DATA); // tests: separate profile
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
  return PACKAGED ? 5179 : 5173; // different port so it doesn't clash with a from-source run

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

// Auto-update from GitHub Releases: downloads in the background and asks whether to restart now.
function checkUpdates() {
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => console.error('[update]', e?.message ?? e));
  autoUpdater.on('update-downloaded', async (info) => {
    const { dialog } = require('electron');
    const r = await dialog.showMessageBox({
      type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1,
      title: 'Update ready', message: `Version ${info.version} has been downloaded.`,
      detail: 'Restart to use the new version. If you choose "Later", it will be installed when you quit the app.',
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
    stdio: 'pipe', serviceName: 'Keita Enterprise (server)',
    env: { ...process.env, KEITA_DATA_DIR: DATA_DIR, KEITA_APP_DIR: RESOURCES, KEITA_VERSION: app.getVersion(), PORT: String(PORT) },
  });
  serverProc.stdout?.pipe(log);
  serverProc.stderr?.pipe(log);
  serverProc.on('exit', (code) => {
    serverProc = null;
    log.write(`\n[server exited with code ${code}]\n`);
    // exited while the app was not quitting (requested restart or crash): start it again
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
<div style="text-align:center"><div style="font-size:64px">🏢</div><h2 style="margin:8px 0">Keita Enterprise</h2><p id="m" style="color:#475569">Starting the office…</p></div></body></html>`)}`;

let win = null, tray = null, saindo = false;
const hideOnClose = true; // the X hides to the tray; to quit, use the tray menu

function createWindow(hidden) {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Keita Enterprise', icon: ICON, backgroundColor: '#dbeafe', show: !hidden,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.removeMenu();
  // the page title is the company name: the tray tooltip follows it
  win.on('page-title-updated', (_e, title) => tray?.setToolTip(title));
  win.maximize();
  if (hidden) win.hide();
  win.loadURL(LOADING_HTML);
  // external links open in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(URL) && !url.startsWith('data:')) { e.preventDefault(); shell.openExternal(url); } });
  // F5 reloads, F11 toggles full screen, Ctrl+Shift+I opens dev tools
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F5') win.webContents.reload();
    else if (i.key === 'F11') win.setFullScreen(!win.isFullScreen());
    else if (i.control && i.shift && i.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
  // if the page fails to load (server restarting), try again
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
      new Notification({ title: 'Keita Enterprise is still working', body: 'The app is in the tray, near the clock. Click the icon to open it.', icon: ICON }).show();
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
  await restartServer();
  return true;
}

/** PIDs listening on the server port (Windows netstat; elsewhere lsof). */
function pidsOnPort() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
      return [...new Set(out.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
        .filter((p) => p.length >= 5 && p[1].endsWith(`:${PORT}`) && p[3] === 'LISTENING').map((p) => Number(p[4])).filter(Boolean))];
    }
    return execFileSync('lsof', ['-ti', `tcp:${PORT}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).split(/\s+/).map(Number).filter(Boolean);
  } catch { return []; }
}

let restarting = false;
/**
 * Restarts the server. Installed: the server is a child of the app. From source: stops whatever holds the port
 * (an old server may not know the restart route) and starts it again, then reloads the window.
 */
async function restartServer() {
  if (restarting) return;
  restarting = true;
  try {
    if (PACKAGED) { serverProc ? serverProc.kill() : startPackagedServer(); }
    else {
      for (const pid of pidsOnPort()) {
        try {
          if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          else process.kill(pid, 'SIGKILL');
        } catch { /* already gone */ }
      }
      for (let i = 0; i < 20 && pidsOnPort().length; i++) await new Promise((r) => setTimeout(r, 250));
      fs.mkdirSync(LOG_DIR, { recursive: true });
      fs.appendFileSync(path.join(LOG_DIR, 'reinicio.log'), `restart ${new Date().toISOString()} (app)\n`);
      startServer();
    }
    await new Promise((r) => setTimeout(r, 1500));
    if (await waitForServer()) win?.loadURL(URL);
  } finally { restarting = false; }
}

/**
 * Company identity in the tray and the window (V2 / M9): the logo saved in Settings (data folder, logo.png)
 * and the company name, read every 30 s; without a logo, the Keita icon.
 */
let brandStamp = '';
function applyBrand() {
  try {
    const logo = path.join(DATA_DIR, 'logo.png');
    let name = 'Keita Enterprise';
    try { name = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'empresa.json'), 'utf8'))?.settings?.companyName || name; } catch { /* first run */ }
    const hasLogo = fs.existsSync(logo);
    const stamp = `${name}|${hasLogo ? fs.statSync(logo).mtimeMs : 0}`;
    if (stamp === brandStamp) return;
    brandStamp = stamp;
    const image = nativeImage.createFromPath(hasLogo ? logo : ICON);
    if (image.isEmpty()) return;
    tray?.setImage(image.resize({ width: 16, height: 16 }));
    tray?.setToolTip(name);
    if (win && !win.isDestroyed()) win.setIcon(image.resize({ width: 256, height: 256 }));
  } catch (e) { console.error('[brand]', e.message); }
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Keita Enterprise');
  applyBrand();
  setInterval(applyBrand, 30000).unref?.();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open the office', click: showWindow },
    { label: 'Open in browser', click: () => shell.openExternal(URL) },
    { type: 'separator' },
    { label: 'Restart the server', click: restartServer },
    { label: PACKAGED ? 'Data folder' : 'Project folder', click: () => shell.openPath(PACKAGED ? DATA_DIR : ROOT) },
    { type: 'separator' },
    { label: PACKAGED ? 'Quit' : 'Close the app (server keeps running)', click: () => { saindo = true; app.quit(); } },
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
    else await restartIfStale(); // restartServer waits for the new one and reloads the window
    if (await waitForServer()) win.loadURL(URL);
    else win.webContents.executeJavaScript(`document.getElementById('m').textContent=${JSON.stringify(`Could not start the server. See the file ${path.join(LOG_DIR, 'servidor.log')}`)}`);
    if (PACKAGED) checkUpdates();
    // watchdog: if the server goes down (e.g. a failed restart), start it again automatically
    let failures = 0;
    setInterval(async () => {
      if (restarting) return;
      if (await isServerUp()) { failures = 0; return; }
      if (++failures < 2) return;
      failures = -3; // give it time to come up before trying again
      startServer();
      if (await waitForServer()) win?.loadURL(URL);
    }, 15000);
  });
  app.on('before-quit', () => { saindo = true; serverProc?.kill(); });
  app.on('window-all-closed', () => {});
}
