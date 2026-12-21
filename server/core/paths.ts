// Where the app stores and reads things.
// Installed (Electron): the main process passes KEITA_DATA_DIR (user folder in %APPDATA%) and
// KEITA_APP_DIR (where the compiled UI is). In development, everything lives in the project folder.
// This module also loads .env: it must be imported before anything that reads process.env.
import fs from 'node:fs';
import path from 'node:path';

export const PACKAGED = !!process.env.KEITA_DATA_DIR;
export const APP_DIR = path.resolve(process.env.KEITA_APP_DIR || '.');
export const DATA_DIR = path.resolve(process.env.KEITA_DATA_DIR || 'data');
export const ENV_FILE = PACKAGED ? path.join(DATA_DIR, '.env') : path.resolve('.env');
export const LOGS_DIR = PACKAGED ? path.join(DATA_DIR, 'logs') : path.resolve('logs');
export const DIST_DIR = path.join(APP_DIR, 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
// in development the npm script already loads .env (--env-file); when installed, load it here
if (PACKAGED && fs.existsSync(ENV_FILE)) {
  try { process.loadEnvFile(ENV_FILE); } catch (e) { console.error('[env] could not read .env:', e.message); }
}
