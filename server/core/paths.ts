// Onde o app guarda e lê as coisas.
// Instalado (Electron): o processo principal passa KEITA_DATA_DIR (pasta do usuário em %APPDATA%) e
// KEITA_APP_DIR (onde está a tela compilada). Em desenvolvimento, tudo fica na pasta do projeto.
// Este módulo também carrega o .env: precisa ser importado antes de quem lê process.env.
import fs from 'node:fs';
import path from 'node:path';

export const PACKAGED = !!process.env.KEITA_DATA_DIR;
export const APP_DIR = path.resolve(process.env.KEITA_APP_DIR || '.');
export const DATA_DIR = path.resolve(process.env.KEITA_DATA_DIR || 'data');
export const ENV_FILE = PACKAGED ? path.join(DATA_DIR, '.env') : path.resolve('.env');
export const LOGS_DIR = PACKAGED ? path.join(DATA_DIR, 'logs') : path.resolve('logs');
export const DIST_DIR = path.join(APP_DIR, 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
// em desenvolvimento o npm script já carrega o .env (--env-file); instalado, carrega daqui
if (PACKAGED && fs.existsSync(ENV_FILE)) {
  try { process.loadEnvFile(ENV_FILE); } catch (e) { console.error('[env] não deu para ler o .env:', e.message); }
}
